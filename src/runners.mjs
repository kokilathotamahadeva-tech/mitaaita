import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { generateProbeSet } from './probes.mjs';
import {
  generateLogicScheduleTask,
  gradeLogicSchedule,
  generatePelicanTask,
  gradePelican
} from './ability.mjs';
import {
  analyzeFingerprint,
  buildSessionDowngradeReport,
  getEngine,
  resolveReferenceModel
} from './engine.mjs';
import { detectCodexCli } from './codex-sessions.mjs';

const activeRuns = new Map();

export function getActiveRun(runId) {
  return activeRuns.get(runId) || null;
}

export function cancelActiveRun(runId) {
  const run = activeRuns.get(runId);
  if (!run) return false;
  run.cancelled = true;
  if (run.abortController) {
    try { run.abortController.abort(); } catch {}
  }
  for (const child of run.children) {
    try { child.kill(); } catch {}
  }
  return true;
}

function normalizeBaseUrl(rawUrl) {
  let u = String(rawUrl || '').trim().replace(/\/+$/, '');
  if (!u) return '';
  if (!/^https?:\/\//i.test(u)) u = `https://${u}`;
  // If user pasted only domain (no path), append /v1
  try {
    const parsed = new URL(u);
    if (!parsed.pathname || parsed.pathname === '/') {
      u = `${u}/v1`;
    }
  } catch {}
  return u;
}

function detectProtocol(baseUrl, requestedProtocol = 'auto', model = '') {
  if (requestedProtocol && requestedProtocol !== 'auto') return requestedProtocol;
  const lowUrl = baseUrl.toLowerCase();
  const lowModel = String(model || '').toLowerCase();
  if (lowUrl.includes('anthropic') || lowUrl.endsWith('/anthropic')) return 'anthropic';
  if (lowModel.startsWith('claude') && lowUrl.includes('anthropic')) return 'anthropic';
  return 'openai-chat';
}

export async function fetchApiModels({ baseUrl, apiKey, protocol = 'auto' }) {
  const norm = normalizeBaseUrl(baseUrl);
  if (!norm) throw new Error('请填写 API 接口地址');
  if (!apiKey) throw new Error('请填写 API Key');
  const proto = detectProtocol(norm, protocol);
  const url = proto === 'anthropic'
    ? (norm.endsWith('/v1') ? `${norm}/models` : `${norm}/v1/models`)
    : `${norm}/models`;

  const headers = proto === 'anthropic'
    ? { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' }
    : { Authorization: `Bearer ${apiKey}` };

  const res = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`获取模型列表失败 (HTTP ${res.status}): ${text.slice(0, 200)}`);
  }
  const data = await res.json();
  const list = Array.isArray(data?.data) ? data.data : Array.isArray(data?.models) ? data.models : [];
  return list
    .map((item) => (typeof item === 'string' ? item : item?.id || item?.name))
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b));
}

/**
 * Execute one isolated dialog via local Codex CLI (`codex exec --json --ephemeral ...`).
 */
export async function runCodexDialog({
  prompt,
  model = '',
  effort = '',
  forkSessionId = '',
  codexCommand = null,
  signal = null,
  trackChild = null,
  timeoutMs = 180000
}) {
  const cli = codexCommand ? { installed: true, command: codexCommand } : await detectCodexCli();
  if (!cli.installed || !cli.command) {
    throw new Error('未检测到本机 Codex CLI，请先安装 @openai/codex 或改用 API/剪贴板模式。');
  }

  const args = forkSessionId
    ? [
        'exec',
        'fork',
        '--json',
        '--ephemeral',
        '--skip-git-repo-check',
        '--web-search', 'disabled'
      ]
    : [
        'exec',
        '--json',
        '--ephemeral',
        '--skip-git-repo-check',
        '--no-read-memories',
        '--no-subagents',
        '--web-search', 'disabled',
        '-s', 'read-only'
      ];
  if (model && model.trim()) {
    args.push('-m', model.trim());
  }
  if (effort && effort !== 'default' && effort !== 'auto') {
    args.push('--effort', effort);
  }
  if (forkSessionId) {
    args.push(forkSessionId);
  }
  args.push('-'); // Read prompt from stdin

  const startedAt = Date.now();
  let ttftMs = null;

  return new Promise((resolve, reject) => {
    let child;
    if (cli.scriptPath) {
      // Directly execute Codex JS entrypoint via bundled Node runtime (no shell wrapper)
      child = spawn(process.execPath, [cli.scriptPath, ...args], { windowsHide: true, shell: false });
    } else if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(cli.command)) {
      reject(new Error('未解析到 Codex 的 Node 脚本入口，请重新安装最新版 @openai/codex 或改用 API/网页检测'));
      return;
    } else {
      child = spawn(cli.command, args, { windowsHide: true, shell: false });
    }

    if (trackChild) trackChild(child);

    let stdoutBuf = '';
    let stderrBuf = '';
    let finalText = '';
    const streamedChunks = [];
    let reportedModel = null;
    let threadId = null;
    let usage = { input_tokens: 0, output_tokens: 0, reasoning_tokens: 0, total_tokens: 0 };
    const eventErrors = [];
    let settled = false;

    const finishErr = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { child.kill(); } catch {}
      reject(err);
    };

    const timer = setTimeout(() => {
      finishErr(new Error(`Codex 单轮对话超时（>${Math.round(timeoutMs / 1000)}s）`));
    }, timeoutMs);

    if (signal) {
      if (signal.aborted) {
        finishErr(new Error('检测已被用户取消'));
        return;
      }
      signal.addEventListener('abort', () => finishErr(new Error('检测已被用户取消')), { once: true });
    }

    const handleJsonLine = (line) => {
      const trimmed = line.trim();
      if (!trimmed || !trimmed.startsWith('{')) return;
      let ev;
      try {
        ev = JSON.parse(trimmed);
      } catch {
        return;
      }
      if (ev.thread_id && !threadId) threadId = ev.thread_id;
      if (ev.model && !reportedModel) reportedModel = ev.model;
      if (ev.turn?.model && !reportedModel) reportedModel = ev.turn.model;

      if (ev.type === 'error' || ev.type === 'turn.failed') {
        const msg = ev.message || ev.error?.message || JSON.stringify(ev);
        eventErrors.push(msg);
      }

      if (ev.type === 'item.delta' || ev.type === 'response.output_text.delta') {
        const delta = ev.delta?.text || ev.delta || '';
        if (delta) {
          if (ttftMs === null) ttftMs = Date.now() - startedAt;
          streamedChunks.push(delta);
        }
      }

      if (ev.type === 'item.completed' && ev.item) {
        const it = ev.item;
        if (it.type === 'agent_message' || it.type === 'message' || it.role === 'assistant') {
          const t = typeof it.text === 'string'
            ? it.text
            : Array.isArray(it.content)
              ? it.content.map((c) => c.text || '').join('\n')
              : '';
          if (t.trim()) {
            if (ttftMs === null) ttftMs = Date.now() - startedAt;
            finalText = t.trim();
          }
        }
      }

      if (ev.type === 'turn.completed' && ev.usage) {
        usage = {
          input_tokens: Number(ev.usage.input_tokens || 0),
          output_tokens: Number(ev.usage.output_tokens || 0),
          reasoning_tokens: Number(ev.usage.reasoning_tokens || ev.usage.reasoning_output_tokens || 0),
          total_tokens: Number(ev.usage.total_tokens || (ev.usage.input_tokens || 0) + (ev.usage.output_tokens || 0))
        };
      }
    };

    let lineRemainder = '';
    child.stdout?.on('data', (chunk) => {
      const str = chunk.toString('utf8');
      stdoutBuf += str;
      lineRemainder += str;
      const lines = lineRemainder.split(/\r?\n/);
      lineRemainder = lines.pop() || '';
      for (const l of lines) handleJsonLine(l);
    });

    child.stderr?.on('data', (chunk) => {
      stderrBuf += chunk.toString('utf8');
    });

    child.on('error', (err) => finishErr(new Error(`启动 Codex CLI 失败: ${err.message}`)));

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (lineRemainder.trim()) handleJsonLine(lineRemainder);

      const totalMs = Date.now() - startedAt;
      const text = (finalText || streamedChunks.join('')).trim();
      if (!text) {
        const errHint = eventErrors.join('; ') || stderrBuf.trim().slice(-400) || `退出码 ${code}`;
        reject(new Error(`Codex 未返回有效正文：${errHint}`));
        return;
      }

      const estOutTokens = usage.output_tokens || Math.max(1, Math.round(text.length / 3.2));
      const genSec = Math.max(0.1, ((totalMs - (ttftMs ?? totalMs * 0.25)) / 1000));
      const tps = Number((estOutTokens / genSec).toFixed(1));

      resolve({
        text,
        reportedModel: reportedModel || model || null,
        threadId,
        telemetry: {
          ttftMs: ttftMs ?? totalMs,
          totalMs,
          tps,
          usage,
          transport: 'codex-cli'
        }
      });
    });

    // Write prompt to stdin and close
    child.stdin?.write(prompt, 'utf8');
    child.stdin?.end();
  });
}

/**
 * Execute one isolated dialog via API (OpenAI Chat, OpenAI Responses, Anthropic Messages) with streaming telemetry.
 */
export async function runApiDialog({
  baseUrl,
  apiKey,
  model,
  prompt,
  protocol = 'auto',
  effort = 'auto',
  signal = null,
  timeoutMs = 150000
}) {
  const norm = normalizeBaseUrl(baseUrl);
  if (!norm) throw new Error('API 地址为空');
  if (!apiKey) throw new Error('API Key 为空');
  if (!model) throw new Error('模型 ID 为空');

  const proto = detectProtocol(norm, protocol, model);

  const attempt = async (tryProto, tryEffort) => {
    const startedAt = Date.now();
    let ttftMs = null;
    let url = '';
    let headers = { 'Content-Type': 'application/json' };
    let body = {};

    if (tryProto === 'anthropic') {
      url = norm.endsWith('/messages') ? norm : (norm.endsWith('/v1') ? `${norm}/messages` : `${norm}/v1/messages`);
      headers['x-api-key'] = apiKey;
      headers['anthropic-version'] = '2023-06-01';
      body = {
        model,
        max_tokens: 8192,
        stream: true,
        messages: [{ role: 'user', content: prompt }]
      };
      if (tryEffort && ['low', 'medium', 'high'].includes(tryEffort)) {
        const budgets = { low: 1024, medium: 4096, high: 8192 };
        body.thinking = { type: 'enabled', budget_tokens: budgets[tryEffort] };
        body.max_tokens = Math.max(8192, budgets[tryEffort] + 4096);
      }
    } else if (tryProto === 'openai-responses') {
      url = norm.endsWith('/responses') ? norm : `${norm}/responses`;
      headers.Authorization = `Bearer ${apiKey}`;
      body = {
        model,
        stream: true,
        store: false,
        input: [{ role: 'user', content: prompt }]
      };
      if (tryEffort && ['none', 'low', 'medium', 'high'].includes(tryEffort)) {
        body.reasoning = { effort: tryEffort };
      }
    } else {
      url = norm.endsWith('/chat/completions') ? norm : `${norm}/chat/completions`;
      headers.Authorization = `Bearer ${apiKey}`;
      body = {
        model,
        stream: true,
        stream_options: { include_usage: true },
        messages: [{ role: 'user', content: prompt }]
      };
      if (tryEffort && ['none', 'low', 'medium', 'high'].includes(tryEffort)) {
        body.reasoning_effort = tryEffort;
      }
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const onParentAbort = () => controller.abort();
    signal?.addEventListener('abort', onParentAbort, { once: true });

    try {
      const res = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: controller.signal
      });

      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        const err = new Error(`HTTP ${res.status}: ${errBody.slice(0, 260)}`);
        err.httpStatus = res.status;
        err.retryableReject = res.status === 400 || res.status === 404 || res.status === 422;
        throw err;
      }

      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      let text = '';
      let reportedModel = null;
      let usage = { input_tokens: 0, output_tokens: 0, reasoning_tokens: 0, total_tokens: 0 };

      if (!contentType.includes('text/event-stream') && contentType.includes('application/json')) {
        const obj = await res.json();
        ttftMs = Date.now() - startedAt;
        reportedModel = obj.model || obj.response?.model || null;
        if (typeof obj.choices?.[0]?.message?.content === 'string') {
          text = obj.choices[0].message.content;
        } else if (typeof obj.output_text === 'string') {
          text = obj.output_text;
        } else if (Array.isArray(obj.content)) {
          text = obj.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
        }
        if (obj.usage) {
          usage = normalizeUsage(obj.usage);
        }
      } else {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        const chunks = [];

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() || '';
          for (const line of lines) {
            if (!line.startsWith('data:')) continue;
            const payload = line.slice(5).trim();
            if (!payload || payload === '[DONE]') continue;
            let obj;
            try {
              obj = JSON.parse(payload);
            } catch {
              continue;
            }
            if (!reportedModel) {
              reportedModel = obj.model || obj.response?.model || obj.message?.model || null;
            }
            // OpenAI Chat delta
            const chatDelta = obj.choices?.[0]?.delta?.content;
            if (typeof chatDelta === 'string' && chatDelta) {
              if (ttftMs === null) ttftMs = Date.now() - startedAt;
              chunks.push(chatDelta);
            }
            // OpenAI Responses delta
            if (obj.type === 'response.output_text.delta' && typeof obj.delta === 'string') {
              if (ttftMs === null) ttftMs = Date.now() - startedAt;
              chunks.push(obj.delta);
            }
            // Anthropic Messages delta
            if (obj.type === 'content_block_delta' && obj.delta?.type === 'text_delta' && typeof obj.delta.text === 'string') {
              if (ttftMs === null) ttftMs = Date.now() - startedAt;
              chunks.push(obj.delta.text);
            }
            if (obj.usage) usage = mergeUsage(usage, normalizeUsage(obj.usage));
            if (obj.response?.usage) usage = mergeUsage(usage, normalizeUsage(obj.response.usage));
            if (obj.message?.usage) usage = mergeUsage(usage, normalizeUsage(obj.message.usage));
          }
        }
        text = chunks.join('').trim();
      }

      const totalMs = Date.now() - startedAt;
      const outTok = usage.output_tokens || Math.max(1, Math.round(text.length / 3.2));
      const genSec = Math.max(0.08, (totalMs - (ttftMs ?? totalMs * 0.2)) / 1000);
      const tps = Number((outTok / genSec).toFixed(1));

      return {
        text,
        reportedModel,
        telemetry: {
          ttftMs: ttftMs ?? totalMs,
          totalMs,
          tps,
          usage,
          protocol: tryProto,
          transport: 'direct-api'
        }
      };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onParentAbort);
    }
  };

  try {
    return await attempt(proto, effort === 'auto' ? 'none' : effort);
  } catch (err) {
    // Graceful single fallback when effort=none or protocol isn't supported by an endpoint
    if (err.retryableReject && effort === 'auto') {
      try {
        return await attempt(proto, 'default');
      } catch (err2) {
        if (protocol === 'auto' && proto === 'openai-chat' && err2.retryableReject) {
          return await attempt('openai-responses', 'default');
        }
        throw err2;
      }
    }
    throw err;
  }
}

function normalizeUsage(u) {
  const input = Number(u.prompt_tokens ?? u.input_tokens ?? 0);
  const output = Number(u.completion_tokens ?? u.output_tokens ?? 0);
  const reasoning = Number(
    u.completion_tokens_details?.reasoning_tokens ??
    u.output_tokens_details?.reasoning_tokens ??
    u.reasoning_tokens ??
    0
  );
  const total = Number(u.total_tokens ?? (input + output));
  return { input_tokens: input, output_tokens: output, reasoning_tokens: reasoning, total_tokens: total };
}

function mergeUsage(a, b) {
  return {
    input_tokens: Math.max(a.input_tokens || 0, b.input_tokens || 0),
    output_tokens: Math.max(a.output_tokens || 0, b.output_tokens || 0),
    reasoning_tokens: Math.max(a.reasoning_tokens || 0, b.reasoning_tokens || 0),
    total_tokens: Math.max(a.total_tokens || 0, b.total_tokens || 0)
  };
}

/**
 * Start a full multi-dialog automated detection run (Codex CLI or API) and stream progress events.
 */
export function startAutomatedRun(config, { onSaveRun }) {
  const runId = `run_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const abortController = new AbortController();
  const listeners = new Set();
  const events = [];

  const runState = {
    id: runId,
    status: 'running',
    cancelled: false,
    abortController,
    children: new Set(),
    events,
    listeners,
    result: null,
    error: null,
    subscribe(fn) {
      listeners.add(fn);
      // Replay buffered events so late SSE connections don't miss anything
      for (const ev of events) fn(ev);
      return () => listeners.delete(fn);
    }
  };

  const emit = (type, payload) => {
    const ev = { type, timestamp: new Date().toISOString(), ...payload };
    events.push(ev);
    for (const fn of listeners) {
      try { fn(ev); } catch {}
    }
  };

  activeRuns.set(runId, runState);

  (async () => {
    try {
      const engine = await getEngine();
      const source = config.source || 'codex'; // 'codex' | 'api'
      const mode = config.mode || 'standard'; // 'standard' | 'precision' | 'two_batch' | 'long_context' | 'short_vs_long'
      const includeAbility = Boolean(config.includeAbility);
      const claimedModel = (config.claimedModel || config.model || '').trim();
      const referenceModel = config.referenceModel
        ? config.referenceModel.trim()
        : (resolveReferenceModel(claimedModel, engine) || '');
      const preferLang = config.preferLang || 'auto';
      const effort = config.effort || 'default';
      const label = (config.label || '').trim() || (source === 'codex' ? `Codex 自动检测 (${claimedModel || '默认模型'})` : `${config.providerName || 'API'} 检测 (${claimedModel})`);

      // Build dialog execution plan
      const plan = [];
      if (mode === 'standard') {
        const probes = generateProbeSet({ count: 2, preferLang, longContext: false });
        probes.forEach((p, i) => plan.push({
          kind: 'fingerprint', batch: 'primary', title: `对话框 #${i + 1} · 指纹探针 (${p.langName})`, probe: p
        }));
      } else if (mode === 'precision') {
        const probes = generateProbeSet({ count: 3, preferLang, longContext: false });
        probes.forEach((p, i) => plan.push({
          kind: 'fingerprint', batch: 'primary', title: `对话框 #${i + 1} · 指纹探针 (${p.langName})`, probe: p
        }));
      } else if (mode === 'two_batch') {
        const b1 = generateProbeSet({ count: 3, preferLang, longContext: false });
        const b2 = generateProbeSet({ count: 3, preferLang, longContext: false });
        b1.forEach((p, i) => plan.push({
          kind: 'fingerprint', batch: 'batch1', title: `批次1 · 对话框 #${i + 1} (${p.langName})`, probe: p
        }));
        b2.forEach((p, i) => plan.push({
          kind: 'fingerprint', batch: 'batch2', title: `批次2 · 对话框 #${i + 1} (${p.langName})`, probe: p
        }));
      } else if (mode === 'long_context') {
        const probes = generateProbeSet({ count: 3, preferLang, longContext: true });
        probes.forEach((p, i) => plan.push({
          kind: 'fingerprint', batch: 'long', title: `长上下文对话框 #${i + 1} (${p.langName})`, probe: p
        }));
      } else if (mode === 'short_vs_long') {
        const sProbes = generateProbeSet({ count: 3, preferLang, longContext: false });
        const lProbes = generateProbeSet({ count: 3, preferLang, longContext: true });
        sProbes.forEach((p, i) => plan.push({
          kind: 'fingerprint', batch: 'short', title: `短输入对话框 #${i + 1} (${p.langName})`, probe: p
        }));
        lProbes.forEach((p, i) => plan.push({
          kind: 'fingerprint', batch: 'long', title: `长输入对话框 #${i + 1} (${p.langName})`, probe: p
        }));
      }

      if (includeAbility) {
        const cspTask = generateLogicScheduleTask('zh');
        const pelTask = generatePelicanTask('zh');
        plan.push({ kind: 'ability', batch: 'ability', title: `能力快检 #1 · ${cspTask.title}`, task: cspTask });
        plan.push({ kind: 'ability', batch: 'ability', title: `能力快检 #2 · ${pelTask.title}`, task: pelTask });
      }

      emit('run_start', {
        runId,
        source,
        mode,
        label,
        claimedModel,
        referenceModel,
        totalDialogs: plan.length,
        planSummary: plan.map((item, idx) => ({ index: idx + 1, title: item.title, kind: item.kind, batch: item.batch }))
      });

      const codexCli = source === 'codex' ? await detectCodexCli() : null;
      const dialogs = [];

      for (let i = 0; i < plan.length; i++) {
        if (runState.cancelled) throw new Error('检测已被用户取消');
        const step = plan[i];
        const dialogId = `${runId}_dlg_${i + 1}`;
        const dialogStart = new Date().toISOString();

        emit('dialog_start', {
          runId,
          dialogId,
          index: i + 1,
          total: plan.length,
          title: step.title,
          kind: step.kind,
          batch: step.batch
        });

        const promptText = step.kind === 'fingerprint' ? step.probe.prompt : step.task.prompt;
        let execRes = null;
        let execError = null;

        try {
          if (source === 'codex') {
            try {
              execRes = await runCodexDialog({
                prompt: promptText,
                model: config.model || '',
                effort,
                forkSessionId: config.forkSessionId || '',
                codexCommand: codexCli?.command,
                signal: abortController.signal,
                trackChild: (c) => {
                  runState.children.add(c);
                  c.on('close', () => runState.children.delete(c));
                }
              });
            } catch (forkErr) {
              // If fork fails (e.g. session archived or old schema), fall back cleanly to same-config ephemeral exec
              if (config.forkSessionId && !runState.cancelled) {
                execRes = await runCodexDialog({
                  prompt: promptText,
                  model: config.model || '',
                  effort,
                  codexCommand: codexCli?.command,
                  signal: abortController.signal,
                  trackChild: (c) => {
                    runState.children.add(c);
                    c.on('close', () => runState.children.delete(c));
                  }
                });
              } else {
                throw forkErr;
              }
            }
          } else {
            execRes = await runApiDialog({
              baseUrl: config.baseUrl,
              apiKey: config.apiKey,
              model: config.model,
              prompt: promptText,
              protocol: config.protocol || 'auto',
              effort,
              signal: abortController.signal
            });
          }
        } catch (err) {
          execError = err.message || String(err);
        }

        const dialogRecord = {
          id: dialogId,
          runId,
          index: i + 1,
          title: step.title,
          kind: step.kind,
          batch: step.batch,
          source,
          createdAt: dialogStart,
          completedAt: new Date().toISOString(),
          claimedModel: claimedModel || execRes?.reportedModel || '',
          reportedModel: execRes?.reportedModel || null,
          referenceModel,
          effort,
          prompt: promptText,
          expectedCount: step.kind === 'fingerprint' ? step.probe.expected_count : null,
          langName: step.kind === 'fingerprint' ? step.probe.langName : '中文',
          longContext: Boolean(step.probe?.longContext),
          responseText: execRes?.text || '',
          telemetry: execRes?.telemetry || null,
          error: execError,
          fingerprint: null,
          ability: null
        };

        // Immediately analyze this individual dialog so user sees per-dialog model category live!
        if (!execError && execRes?.text) {
          if (step.kind === 'fingerprint') {
            dialogRecord.fingerprint = await analyzeFingerprint({
              outputs: [{ text: execRes.text, expected_count: step.probe.expected_count }],
              claimedModel: dialogRecord.claimedModel,
              referenceModel,
              telemetry: execRes.telemetry,
              scopeLabel: step.title
            });
            // Flag server-returned model mismatch if API returned a different model string
            if (
              execRes.reportedModel &&
              claimedModel &&
              execRes.reportedModel.toLowerCase() !== claimedModel.toLowerCase() &&
              !execRes.reportedModel.toLowerCase().startsWith(claimedModel.toLowerCase())
            ) {
              dialogRecord.fingerprint.reasons.unshift(
                `⚠️ 服务端响应头/JSON 中返回的 model 字段为「${execRes.reportedModel}」，与请求标称的「${claimedModel}」字面不一致！`
              );
            }
          } else if (step.kind === 'ability') {
            dialogRecord.ability = step.task.type === 'csp_v4'
              ? gradeLogicSchedule(step.task, execRes.text)
              : gradePelican(step.task, execRes.text);
          }
        }

        dialogs.push(dialogRecord);
        emit('dialog_done', { runId, dialog: dialogRecord });
      }

      // Compute combined multi-dialog fingerprints (using up to 3 dialogs per group for calibrated WASM rerank)
      const fpDialogs = dialogs.filter((d) => d.kind === 'fingerprint' && !d.error && d.responseText);
      const abilityResults = dialogs.filter((d) => d.kind === 'ability' && d.ability).map((d) => d.ability);

      let combinedFingerprint = null;
      let shortFingerprint = null;
      let longFingerprint = null;

      if (mode === 'short_vs_long') {
        const shortGroup = fpDialogs.filter((d) => d.batch === 'short');
        const longGroup = fpDialogs.filter((d) => d.batch === 'long');
        if (shortGroup.length) {
          shortFingerprint = await analyzeFingerprint({
            outputs: shortGroup.slice(0, 3).map((d) => ({ text: d.responseText, expected_count: d.expectedCount })),
            claimedModel,
            referenceModel,
            scopeLabel: '短输入批次综合'
          });
        }
        if (longGroup.length) {
          longFingerprint = await analyzeFingerprint({
            outputs: longGroup.slice(0, 3).map((d) => ({ text: d.responseText, expected_count: d.expectedCount })),
            claimedModel,
            referenceModel,
            scopeLabel: '长输入批次综合'
          });
        }
        combinedFingerprint = longFingerprint || shortFingerprint;
      } else if (fpDialogs.length > 0) {
        combinedFingerprint = await analyzeFingerprint({
          outputs: fpDialogs.slice(0, 3).map((d) => ({ text: d.responseText, expected_count: d.expectedCount })),
          claimedModel,
          referenceModel,
          telemetry: fpDialogs[0]?.telemetry || null,
          scopeLabel: `${Math.min(fpDialogs.length, 3)} 轮对话综合指纹`
        });
      }

      const verdict = buildSessionDowngradeReport({
        dialogs,
        combinedFingerprint,
        shortFingerprint,
        longFingerprint,
        abilityResults,
        claimedModel: claimedModel || dialogs[0]?.reportedModel || '',
        referenceModel,
        mode
      });

      const finalRun = {
        id: runId,
        boundSessionId: config.boundSessionId || null,
        createdAt: dialogs[0]?.createdAt || new Date().toISOString(),
        completedAt: new Date().toISOString(),
        source,
        mode,
        label,
        claimedModel: verdict.claimedModel,
        referenceModel: verdict.referenceModel,
        effort,
        endpoint: source === 'api' ? normalizeBaseUrl(config.baseUrl) : (config.forkSessionId ? `local://codex-fork/${config.forkSessionId}` : 'local://codex-cli'),
        verdict,
        combinedFingerprint,
        shortFingerprint,
        longFingerprint,
        abilityResults,
        dialogs
      };

      runState.status = 'completed';
      runState.result = finalRun;
      if (onSaveRun) await onSaveRun(finalRun);
      emit('run_done', { runId, run: finalRun });
    } catch (err) {
      runState.status = runState.cancelled ? 'cancelled' : 'error';
      runState.error = err.message || String(err);
      emit('run_error', { runId, error: runState.error, cancelled: runState.cancelled });
    } finally {
      // Keep finished run in memory for 10 min for SSE replay, then prune
      setTimeout(() => activeRuns.delete(runId), 10 * 60 * 1000);
    }
  })();

  return runId;
}
