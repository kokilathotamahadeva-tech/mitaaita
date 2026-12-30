import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getDataDir } from './paths.mjs';
import {
  getEngine,
  getCatalog,
  loadBaselines,
  analyzeFingerprint,
  buildSessionDowngradeReport,
  resolveReferenceModel
} from './engine.mjs';
import { generateProbeSet } from './probes.mjs';
import {
  generateLogicScheduleTask,
  gradeLogicSchedule,
  generatePelicanTask,
  gradePelican
} from './ability.mjs';
import {
  detectCodexCli,
  readCodexConfig,
  listCodexSessions,
  getCodexSessionDetail
} from './codex-sessions.mjs';
import {
  fetchApiModels,
  startAutomatedRun,
  getActiveRun,
  cancelActiveRun
} from './runners.mjs';
import {
  listRuns,
  getRunById,
  saveRun,
  deleteRun,
  listAllDialogs,
  listProfiles,
  saveProfile,
  deleteProfile,
  saveProjectAudit
} from './store.mjs';
import {
  getUnifiedProjectsFromDb,
  getFullProjectDetailFromDb,
  ensureInitialSync,
  syncAllVendors,
  syncVendor,
  getVendorsOverview,
  getLiveSyncProgress,
  updateVendorCustomDir
} from './sync-manager.mjs';
import {
  exportConversationsCsv,
  exportTurnsCsv,
  checkpointAndReadDbBuffer,
  importSqliteBuffer,
  upsertAuditRecord,
  closeDb
} from './db.mjs';
import {
  getAppVersion,
  getUpdateState,
  checkForUpdates,
  saveUpdateSettings,
  applyHotUpdate,
  scheduleBackgroundUpdateCheck
} from './updater.mjs';
import { syncFingerprintBank } from '../scripts/sync-bank.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8'
};

function sendJson(res, status, data, req = null) {
  const body = JSON.stringify(data);
  const acceptEnc = String(req?.headers?.['accept-encoding'] || '');
  if (body.length > 4096 && /\bgzip\b/i.test(acceptEnc)) {
    const gz = zlib.gzipSync(body, { level: 5 });
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Encoding': 'gzip',
      'Cache-Control': 'no-store'
    });
    res.end(gz);
    return;
  }
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

async function readRawBody(req, maxBytes = 64 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) throw new Error('上传文件过大（上限 64MB）');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 2 * 1024 * 1024) throw new Error('请求体过大（超过 2MB）');
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  return raw ? JSON.parse(raw) : {};
}

function execClipboardTool(cmd, args) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { windowsHide: true, timeout: 4000, maxBuffer: 2 * 1024 * 1024 }, (err, stdout) => {
      if (err) reject(err);
      else resolve(stdout || '');
    });
  });
}

async function readSystemClipboard() {
  if (process.platform === 'win32') {
    try {
      return await execClipboardTool('powershell.exe', [
        '-NoProfile',
        '-Command',
        '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; Get-Clipboard -Raw'
      ]);
    } catch {
      throw new Error('无法读取剪贴板，请直接 Ctrl+V 粘贴');
    }
  }
  if (process.platform === 'darwin') {
    try {
      return await execClipboardTool('pbpaste', []);
    } catch {
      throw new Error('无法读取 macOS 剪贴板，请直接 Cmd+V 粘贴');
    }
  }
  // Linux: try Wayland (wl-paste), then X11 (xclip / xsel)
  const linuxTools = [
    ['wl-paste', ['--no-newline']],
    ['xclip', ['-o', '-selection', 'clipboard']],
    ['xsel', ['--clipboard', '--output']]
  ];
  for (const [cmd, args] of linuxTools) {
    try {
      return await execClipboardTool(cmd, args);
    } catch {}
  }
  throw new Error('无法读取 Linux 剪贴板（可安装 wl-clipboard / xclip），或直接 Ctrl+V 粘贴');
}

async function fetchLiveStatusSummary() {
  try {
    const res = await fetch('https://modeldial.com/api/status/summary', {
      headers: { 'User-Agent': 'ModelDial-Detector-Desktop/1.0' },
      signal: AbortSignal.timeout(7000)
    });
    if (res.ok) {
      const json = await res.json();
      return { live: true, fetchedAt: new Date().toISOString(), data: json };
    }
  } catch {
    // Fall back to cached local status summary
  }
  const baselines = await loadBaselines();
  return {
    live: false,
    fetchedAt: baselines.syncMeta?.syncedAt || null,
    data: baselines.statusSummary || null
  };
}

function summarizeRuns(runs) {
  return runs.map((r) => ({
    id: r.id,
    createdAt: r.createdAt,
    completedAt: r.completedAt,
    source: r.source,
    mode: r.mode,
    label: r.label,
    claimedModel: r.claimedModel,
    referenceModel: r.referenceModel,
    effort: r.effort,
    endpoint: r.endpoint,
    verdict: r.verdict,
    dialogCount: (r.dialogs || []).length,
    dialogsPreview: (r.dialogs || []).map((d) => ({
      id: d.id,
      index: d.index,
      title: d.title,
      kind: d.kind,
      claimedModel: d.claimedModel,
      reportedModel: d.reportedModel,
      detectedModel: d.fingerprint?.detectedModel || null,
      detectedFamily: d.fingerprint?.detectedInfo?.family_name || null,
      status: d.fingerprint?.status || (d.ability ? (d.ability.passed ? 'ability_pass' : 'ability_fail') : (d.error ? 'error' : 'unknown')),
      statusLabel: d.fingerprint?.statusLabel || (d.ability ? (d.ability.passed ? '能力通过' : '能力未全过') : (d.error ? '执行失败' : '-')),
      ttftMs: d.telemetry?.ttftMs ?? null,
      tps: d.telemetry?.tps ?? null
    }))
  }));
}

async function handleApi(req, res, urlObj) {
  const pathname = urlObj.pathname;
  const method = req.method || 'GET';

  try {
    if (method === 'GET' && pathname === '/api/startup-status') {
      return sendJson(res, 200, buildStartupStatus(), req);
    }

    if (method === 'POST' && pathname === '/api/shutdown') {
      sendJson(res, 200, { ok: true, pid: process.pid });
      setTimeout(() => process.exit(0), 120);
      return;
    }

    if (method === 'GET' && pathname === '/api/bootstrap') {
      const [catalog, codexCli, codexConfig, profiles, runs, baselines, updateState] = await Promise.all([
        getCatalog(),
        detectCodexCli(),
        readCodexConfig(),
        listProfiles(),
        listRuns(),
        loadBaselines(),
        getUpdateState()
      ]);
      const allDialogs = await listAllDialogs();
      const overview = getVendorsOverview();
      const stats = {
        totalRuns: runs.length,
        totalDialogs: allDialogs.length,
        consistentDialogs: allDialogs.filter((d) => d.fingerprint?.status === 'consistent').length,
        similarDialogs: allDialogs.filter((d) => d.fingerprint?.status === 'similar').length,
        downgradedDialogs: allDialogs.filter((d) => d.fingerprint?.status === 'inconsistent' || d.fingerprint?.status === 'not_model').length,
        totalProjects: overview.totalConversations
      };
      return sendJson(res, 200, {
        appVersion: getAppVersion(),
        update: updateState,
        catalog,
        codex: { cli: codexCli, config: codexConfig },
        profiles,
        stats,
        runs: summarizeRuns(runs),
        statusSummary: baselines.statusSummary || null
      }, req);
    }

    if (method === 'GET' && pathname === '/api/update/status') {
      return sendJson(res, 200, await getUpdateState(), req);
    }

    if (method === 'POST' && pathname === '/api/update/check') {
      const body = await readBody(req);
      const result = await checkForUpdates({
        manual: true,
        overrideManifestUrl: body.manifestUrl || '',
        overrideGithubRepo: body.githubRepo || ''
      });
      return sendJson(res, 200, result, req);
    }

    if (method === 'POST' && pathname === '/api/update/settings') {
      const body = await readBody(req);
      const saved = await saveUpdateSettings(body);
      const checked = body.checkNow ? await checkForUpdates({ manual: true }) : await getUpdateState();
      return sendJson(res, 200, { ok: true, settings: saved, state: checked }, req);
    }

    if (method === 'POST' && pathname === '/api/update/skip') {
      const body = await readBody(req);
      await saveUpdateSettings({ skippedVersion: String(body.version || '').trim() });
      return sendJson(res, 200, { ok: true, state: await getUpdateState() }, req);
    }

    if (method === 'POST' && pathname === '/api/update/apply') {
      const body = await readBody(req);
      const job = await applyHotUpdate({
        downloadUrl: body.downloadUrl || '',
        sha256: body.sha256 || '',
        targetVersion: body.targetVersion || ''
      });
      return sendJson(res, 200, { ok: true, job }, req);
    }

    if (method === 'GET' && pathname === '/api/projects') {
      const data = await getUnifiedProjectsFromDb({
        vendor: urlObj.searchParams.get('vendor') || 'codex',
        scope: urlObj.searchParams.get('scope') || 'all',
        splitOnly: urlObj.searchParams.get('split') === '1',
        downgradedOnly: urlObj.searchParams.get('downgraded') === '1',
        query: urlObj.searchParams.get('q') || '',
        customDir: urlObj.searchParams.get('dir') || urlObj.searchParams.get('codexDir') || '',
        forceSync: urlObj.searchParams.get('force') === '1',
        refresh: urlObj.searchParams.get('refresh') === '1'
      });
      return sendJson(res, 200, data, req);
    }

    if (method === 'GET' && pathname === '/api/vendors') {
      await ensureInitialSync();
      return sendJson(res, 200, getVendorsOverview());
    }

    if (method === 'POST' && pathname === '/api/sync/all') {
      const body = await readBody(req);
      const force = Boolean(body.force);
      const summary = body.vendor && body.vendor !== 'all'
        ? await syncVendor(body.vendor, { force })
        : await syncAllVendors({ force });
      return sendJson(res, 200, { ok: true, summary, overview: getVendorsOverview() });
    }

    if (method === 'POST' && pathname.startsWith('/api/vendors/') && pathname.endsWith('/path')) {
      const vendorId = decodeURIComponent(pathname.slice('/api/vendors/'.length, -'/path'.length));
      const body = await readBody(req);
      const result = await updateVendorCustomDir(vendorId, body.customPath || '');
      return sendJson(res, 200, { ok: true, result, overview: getVendorsOverview() });
    }

    if (method === 'GET' && pathname === '/api/export/csv') {
      await ensureInitialSync();
      const type = urlObj.searchParams.get('type') === 'turns' ? 'turns' : 'conversations';
      const vendor = urlObj.searchParams.get('vendor') || 'all';
      const csv = type === 'turns' ? exportTurnsCsv({ vendor }) : exportConversationsCsv({ vendor });
      const stamp = new Date().toISOString().slice(0, 10);
      const fname = type === 'turns'
        ? `modeldial-turns-${vendor}-${stamp}.csv`
        : `modeldial-projects-${vendor}-${stamp}.csv`;
      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${fname}"`,
        'Cache-Control': 'no-store'
      });
      res.end(csv);
      return;
    }

    if (method === 'GET' && pathname === '/api/export/sqlite') {
      await ensureInitialSync();
      const buf = await checkpointAndReadDbBuffer();
      const stamp = new Date().toISOString().slice(0, 10);
      res.writeHead(200, {
        'Content-Type': 'application/x-sqlite3',
        'Content-Disposition': `attachment; filename="modeldial-cache-${stamp}.sqlite"`,
        'Cache-Control': 'no-store'
      });
      res.end(buf);
      return;
    }

    if (method === 'POST' && pathname === '/api/import/sqlite') {
      const rawBuf = await readRawBody(req);
      let sqliteBuf = rawBuf;
      const ctype = String(req.headers['content-type'] || '');
      if (ctype.includes('application/json')) {
        const parsed = JSON.parse(rawBuf.toString('utf8'));
        sqliteBuf = Buffer.from(parsed.base64 || '', 'base64');
      }
      const resInfo = await importSqliteBuffer(sqliteBuf);
      return sendJson(res, 200, { ok: true, ...resInfo, overview: getVendorsOverview() });
    }

    if (method === 'POST' && pathname.startsWith('/api/projects/') && pathname.endsWith('/audit')) {
      const projId = decodeURIComponent(pathname.slice('/api/projects/'.length, -'/audit'.length));
      const body = await readBody(req);
      const proj = await getFullProjectDetailFromDb(projId);
      if (!proj || proj.kind !== 'codex_session') {
        return sendJson(res, 404, { error: '仅支持对本地 Codex 项目发起上下文绑定指纹实测' });
      }
      const useFork = body.useFork !== false;
      const runId = startAutomatedRun(
        {
          source: 'codex',
          mode: body.mode || 'standard',
          label: `项目实测：${proj.title.slice(0, 32)}`,
          model: proj.primaryModel && proj.primaryModel !== '未记录' ? proj.primaryModel : '',
          claimedModel: proj.primaryModel && proj.primaryModel !== '未记录' ? proj.primaryModel : '',
          effort: proj.effort || 'default',
          forkSessionId: useFork ? proj.codexSessionId : '',
          boundSessionId: proj.codexSessionId,
          includeAbility: Boolean(body.includeAbility)
        },
        {
          onSaveRun: async (finalRun) => {
            await saveRun(finalRun);
            const raceFrames = (finalRun.dialogs || [])
              .filter((d) => d.kind === 'fingerprint' && d.fingerprint?.topCandidates?.length)
              .map((d, idx) => ({
                step: idx + 1,
                label: `实测第 ${idx + 1} 轮`,
                subtitle: useFork ? '带入本项目上下文 Fork' : '同配置纯净对话',
                items: d.fingerprint.topCandidates.slice(0, 6).map((c) => ({
                  id: c.canonicalId || c.model,
                  name: c.display_name || c.model,
                  family: c.family_name || '',
                  value: c.percent,
                  isRef: Boolean(d.fingerprint.referenceCanonical && c.canonicalId === d.fingerprint.referenceCanonical),
                  color: '#3b82f6'
                }))
              }));
            const auditPayload = {
              runId: finalRun.id,
              mode: useFork ? 'fork' : 'clean',
              verdict: finalRun.verdict,
              combinedFingerprint: finalRun.combinedFingerprint,
              raceFrames,
              updatedAt: new Date().toISOString()
            };
            await saveProjectAudit(proj.codexSessionId, auditPayload);
            upsertAuditRecord('codex', proj.codexSessionId, auditPayload);
            await syncVendor('codex', { force: false }).catch(() => {});
          }
        }
      );
      return sendJson(res, 200, { runId, sessionId: proj.codexSessionId });
    }

    if (method === 'GET' && pathname.startsWith('/api/projects/')) {
      const projId = decodeURIComponent(pathname.slice('/api/projects/'.length));
      const detail = await getFullProjectDetailFromDb(projId);
      if (!detail) return sendJson(res, 404, { error: '未找到该项目对话记录' });
      return sendJson(res, 200, { project: detail });
    }

    if (method === 'GET' && pathname === '/api/status-live') {
      const live = await fetchLiveStatusSummary();
      return sendJson(res, 200, live);
    }

    if (method === 'POST' && pathname === '/api/sync-bank') {
      const logs = [];
      const meta = await syncFingerprintBank({ log: (m) => logs.push(m) });
      await getEngine(true);
      const catalog = await getCatalog();
      return sendJson(res, 200, { ok: true, meta, catalog, logs });
    }

    if (method === 'GET' && pathname === '/api/codex/sessions') {
      const customDir = urlObj.searchParams.get('dir') || '';
      const limit = Number(urlObj.searchParams.get('limit') || 60);
      const data = await listCodexSessions({ customDir, limit });
      return sendJson(res, 200, data);
    }

    if (method === 'GET' && pathname.startsWith('/api/codex/sessions/') && !pathname.endsWith('/fingerprint')) {
      const id = decodeURIComponent(pathname.slice('/api/codex/sessions/'.length));
      const detail = await getCodexSessionDetail(id);
      return sendJson(res, 200, detail);
    }

    if (method === 'POST' && pathname.startsWith('/api/codex/sessions/') && pathname.endsWith('/fingerprint')) {
      const id = decodeURIComponent(pathname.slice('/api/codex/sessions/'.length, -'/fingerprint'.length));
      const body = await readBody(req);
      const detail = await getCodexSessionDetail(id);
      if (!detail.bestProbeText) {
        return sendJson(res, 400, { error: '该历史对话中未检测到足够的 1~355 整数指纹序列，请点击「同配置一键复测」进行实时指纹检测。' });
      }
      const fp = await analyzeFingerprint({
        outputs: [{ text: detail.bestProbeText, expected_count: detail.probeParsedCount || 300 }],
        claimedModel: body.claimedModel || detail.primaryModel || '',
        referenceModel: body.referenceModel || '',
        scopeLabel: `历史对话「${detail.title.slice(0, 24)}」`
      });
      return sendJson(res, 200, { session: detail, fingerprint: fp });
    }

    if (method === 'POST' && pathname === '/api/api-models') {
      const body = await readBody(req);
      const models = await fetchApiModels(body);
      return sendJson(res, 200, { models });
    }

    if (method === 'POST' && pathname === '/api/probes/generate') {
      const body = await readBody(req);
      const probes = generateProbeSet({
        count: Number(body.count || 3),
        preferLang: body.preferLang || 'auto',
        longContext: Boolean(body.longContext)
      });
      const ability = body.includeAbility
        ? [generateLogicScheduleTask(body.abilityLang || 'zh'), generatePelicanTask(body.abilityLang || 'zh')]
        : [];
      return sendJson(res, 200, { probes, ability });
    }

    if (method === 'GET' && pathname === '/api/clipboard') {
      const text = await readSystemClipboard();
      return sendJson(res, 200, { text });
    }

    if (method === 'POST' && pathname === '/api/manual/analyze') {
      const body = await readBody(req);
      const engine = await getEngine();
      const claimedModel = String(body.claimedModel || '').trim();
      const referenceModel = body.referenceModel
        ? String(body.referenceModel).trim()
        : (resolveReferenceModel(claimedModel, engine) || '');
      const label = String(body.label || '').trim() || `手动/剪贴板检测 (${claimedModel || referenceModel || '未指定模型'})`;

      const rawDialogs = Array.isArray(body.dialogs) ? body.dialogs : [];
      const nonEmptyProbes = rawDialogs.filter((d) => d && typeof d.responseText === 'string' && d.responseText.trim());
      if (!nonEmptyProbes.length) {
        return sendJson(res, 400, { error: '请至少粘贴一个对话框的完整回答后再分析。' });
      }

      const runId = `run_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
      const now = new Date().toISOString();
      const dialogs = [];

      for (let i = 0; i < nonEmptyProbes.length; i++) {
        const item = nonEmptyProbes[i];
        const expected = Number(item.expectedCount || 300);
        const title = item.title || `手动对话框 #${i + 1}`;
        const fp = await analyzeFingerprint({
          outputs: [{ text: item.responseText, expected_count: expected }],
          claimedModel,
          referenceModel,
          scopeLabel: title
        });
        dialogs.push({
          id: `${runId}_dlg_${i + 1}`,
          runId,
          index: i + 1,
          title,
          kind: 'fingerprint',
          batch: 'manual',
          source: 'manual',
          createdAt: now,
          completedAt: now,
          claimedModel,
          reportedModel: fp.diagnostics?.[0]?.unwrappedFrom !== 'plain' ? null : null,
          referenceModel,
          effort: body.effort || 'default',
          prompt: item.prompt || '',
          expectedCount: expected,
          langName: item.langName || '多语言',
          longContext: Boolean(item.longContext),
          responseText: item.responseText,
          telemetry: null,
          error: null,
          fingerprint: fp,
          ability: null
        });
      }

      const abilityResults = [];
      if (Array.isArray(body.abilityItems)) {
        for (const a of body.abilityItems) {
          if (!a?.task || !a?.responseText?.trim()) continue;
          const graded = a.task.type === 'csp_v4'
            ? gradeLogicSchedule(a.task, a.responseText)
            : gradePelican(a.task, a.responseText);
          abilityResults.push(graded);
          dialogs.push({
            id: `${runId}_dlg_${dialogs.length + 1}`,
            runId,
            index: dialogs.length + 1,
            title: `能力快检 · ${a.task.title}`,
            kind: 'ability',
            batch: 'ability',
            source: 'manual',
            createdAt: now,
            completedAt: now,
            claimedModel,
            reportedModel: null,
            referenceModel,
            effort: body.effort || 'default',
            prompt: a.task.prompt,
            expectedCount: null,
            langName: a.task.lang === 'en' ? 'English' : '中文',
            longContext: false,
            responseText: a.responseText,
            telemetry: null,
            error: null,
            fingerprint: null,
            ability: graded
          });
        }
      }

      const combinedFingerprint = await analyzeFingerprint({
        outputs: nonEmptyProbes.slice(0, 3).map((d) => ({
          text: d.responseText,
          expected_count: Number(d.expectedCount || 300)
        })),
        claimedModel,
        referenceModel,
        scopeLabel: `${Math.min(nonEmptyProbes.length, 3)} 轮手动对话综合指纹`
      });

      const verdict = buildSessionDowngradeReport({
        dialogs,
        combinedFingerprint,
        abilityResults,
        claimedModel,
        referenceModel,
        mode: 'manual'
      });

      const run = {
        id: runId,
        createdAt: now,
        completedAt: now,
        source: 'manual',
        mode: 'manual',
        label,
        claimedModel,
        referenceModel: verdict.referenceModel,
        effort: body.effort || 'default',
        endpoint: 'manual://clipboard',
        verdict,
        combinedFingerprint,
        shortFingerprint: null,
        longFingerprint: null,
        abilityResults,
        dialogs
      };
      await saveRun(run);
      return sendJson(res, 200, { run });
    }

    if (method === 'POST' && pathname === '/api/runs/start') {
      const body = await readBody(req);
      const runId = startAutomatedRun(body, { onSaveRun: saveRun });
      return sendJson(res, 200, { runId });
    }

    if (method === 'GET' && pathname.startsWith('/api/runs/') && pathname.endsWith('/stream')) {
      const runId = pathname.slice('/api/runs/'.length, -'/stream'.length);
      const active = getActiveRun(runId);
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive'
      });

      if (!active) {
        const saved = await getRunById(runId);
        if (saved) {
          res.write(`data: ${JSON.stringify({ type: 'run_done', runId, run: saved })}\n\n`);
        } else {
          res.write(`data: ${JSON.stringify({ type: 'run_error', runId, error: '未找到该检测任务' })}\n\n`);
        }
        res.end();
        return;
      }

      const send = (ev) => {
        res.write(`data: ${JSON.stringify(ev)}\n\n`);
        if (ev.type === 'run_done' || ev.type === 'run_error') {
          try { res.end(); } catch {}
        }
      };
      const unsubscribe = active.subscribe(send);
      req.on('close', () => unsubscribe());
      return;
    }

    if (method === 'POST' && pathname.startsWith('/api/runs/') && pathname.endsWith('/cancel')) {
      const runId = pathname.slice('/api/runs/'.length, -'/cancel'.length);
      const ok = cancelActiveRun(runId);
      return sendJson(res, 200, { ok });
    }

    if (method === 'GET' && pathname === '/api/history') {
      const runs = await listRuns();
      return sendJson(res, 200, { runs: summarizeRuns(runs) });
    }

    if (method === 'GET' && pathname === '/api/dialogs') {
      const dialogs = await listAllDialogs({
        status: urlObj.searchParams.get('status') || 'all',
        source: urlObj.searchParams.get('source') || 'all',
        query: urlObj.searchParams.get('q') || ''
      });
      return sendJson(res, 200, { dialogs });
    }

    if (method === 'GET' && pathname.startsWith('/api/runs/') && pathname.endsWith('/export')) {
      const runId = pathname.slice('/api/runs/'.length, -'/export'.length);
      const run = await getRunById(runId);
      if (!run) return sendJson(res, 404, { error: '未找到检测记录' });
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="modeldial-${run.id}.json"`
      });
      res.end(JSON.stringify(run, null, 2));
      return;
    }

    if (method === 'GET' && pathname.startsWith('/api/runs/')) {
      const runId = pathname.slice('/api/runs/'.length);
      const run = await getRunById(runId);
      if (!run) return sendJson(res, 404, { error: '未找到检测记录' });
      return sendJson(res, 200, { run });
    }

    if (method === 'DELETE' && pathname.startsWith('/api/runs/')) {
      const runId = pathname.slice('/api/runs/'.length);
      const deleted = await deleteRun(runId);
      return sendJson(res, 200, { deleted });
    }

    if (method === 'POST' && pathname === '/api/history/import') {
      const body = await readBody(req);
      const parsed = typeof body.raw === 'string' ? JSON.parse(body.raw) : body;
      if (parsed?.dialogs && parsed?.verdict && parsed?.id) {
        await saveRun(parsed);
        return sendJson(res, 200, { ok: true, run: parsed });
      }
      // Also support importing native ModelDial web JSON (`modeldial-fingerprint-report-v1`)
      if (parsed?.schema === 'modeldial-fingerprint-report-v1' && Array.isArray(parsed.outputs)) {
        const runId = `imp_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
        const now = parsed.createdAt || new Date().toISOString();
        const claimed = parsed.claimed || '';
        const engine = await getEngine();
        const ref = resolveReferenceModel(claimed, engine) || '';
        const dialogs = [];
        for (let i = 0; i < parsed.outputs.length; i++) {
          const o = parsed.outputs[i];
          const fp = await analyzeFingerprint({
            outputs: [{ text: o.text, expected_count: o.expected_count }],
            claimedModel: claimed,
            referenceModel: ref,
            scopeLabel: `导入对话框 #${i + 1}`
          });
          dialogs.push({
            id: `${runId}_dlg_${i + 1}`,
            runId,
            index: i + 1,
            title: `导入对话框 #${i + 1}`,
            kind: 'fingerprint',
            batch: 'import',
            source: 'import',
            createdAt: now,
            completedAt: now,
            claimedModel: claimed,
            reportedModel: null,
            referenceModel: ref,
            effort: 'default',
            prompt: '',
            expectedCount: o.expected_count,
            langName: '导入',
            longContext: false,
            responseText: o.text,
            telemetry: null,
            error: null,
            fingerprint: fp,
            ability: null
          });
        }
        const combinedFingerprint = await analyzeFingerprint({
          outputs: parsed.outputs.slice(0, 3),
          claimedModel: claimed,
          referenceModel: ref,
          scopeLabel: '导入记录综合指纹'
        });
        const verdict = buildSessionDowngradeReport({
          dialogs,
          combinedFingerprint,
          claimedModel: claimed,
          referenceModel: ref,
          mode: parsed.mode || 'import'
        });
        const run = {
          id: runId,
          createdAt: now,
          completedAt: now,
          source: 'import',
          mode: parsed.mode || 'import',
          label: `导入 ModelDial 记录 (${claimed || '未标称'})`,
          claimedModel: claimed,
          referenceModel: ref,
          effort: 'default',
          endpoint: 'import://modeldial-json',
          verdict,
          combinedFingerprint,
          shortFingerprint: null,
          longFingerprint: null,
          abilityResults: [],
          dialogs
        };
        await saveRun(run);
        return sendJson(res, 200, { ok: true, run });
      }
      return sendJson(res, 400, { error: '不支持的 JSON 格式，请导入本软件或 ModelDial 网页端导出的检测 JSON。' });
    }

    if (method === 'GET' && pathname === '/api/profiles') {
      return sendJson(res, 200, { profiles: await listProfiles() });
    }

    if (method === 'POST' && pathname === '/api/profiles') {
      const body = await readBody(req);
      const saved = await saveProfile(body);
      return sendJson(res, 200, { profile: saved });
    }

    if (method === 'DELETE' && pathname.startsWith('/api/profiles/')) {
      const id = pathname.slice('/api/profiles/'.length);
      const deleted = await deleteProfile(id);
      return sendJson(res, 200, { deleted });
    }

    return sendJson(res, 404, { error: `Unknown API route: ${method} ${pathname}` });
  } catch (err) {
    return sendJson(res, 500, { error: err.message || String(err) });
  }
}

async function handleStatic(req, res, urlObj) {
  let reqPath = decodeURIComponent(urlObj.pathname);
  if (reqPath === '/') reqPath = '/index.html';
  const safePath = path.normalize(reqPath).replace(/^(\.\.[/\\])+/, '');
  const absPath = path.join(PUBLIC_DIR, safePath);

  if (!absPath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  try {
    const data = await fs.readFile(absPath);
    const ext = path.extname(absPath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache'
    });
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end('Not Found');
  }
}

const DEFAULT_PORT = Number(process.env.PORT || 18920);

const _startupState = {
  startedAt: Date.now(),
  port: DEFAULT_PORT,
  serverReady: false,
  engineState: 'loading', // loading | ready | error
  engineMs: 0,
  engineModelCount: 0,
  engineRerankReady: false,
  engineError: null,
  syncDone: false,
  syncError: null
};

function buildStartupStatus() {
  const sync = getLiveSyncProgress();
  const engineReady = _startupState.engineState === 'ready';
  const engineErr = _startupState.engineState === 'error';
  const ready = (engineReady || engineErr) && (_startupState.syncDone || sync.finished);

  let phase = 'booting';
  let progressPct = 15;
  let statusText = '正在启动本地检测服务...';

  if (engineErr) {
    phase = 'error';
    progressPct = 100;
    statusText = `离线指纹引擎加载失败：${_startupState.engineError || '未知错误'}`;
  } else if (!engineReady) {
    phase = 'loading_engine';
    progressPct = 35;
    statusText = '正在加载 ModelDial 90 模型离线 WASM 指纹引擎...';
  } else if (!ready) {
    phase = 'scanning_vendors';
    const ratio = sync.totalCount > 0 ? sync.completedCount / sync.totalCount : 0;
    progressPct = Math.min(95, 48 + Math.round(ratio * 47));
    const cur = sync.currentVendor ? `（正在读取 ${sync.currentVendor}）` : '';
    statusText = `正在扫描本机 AI 客户端对话记录并建立 SQLite 索引 ${sync.completedCount}/${sync.totalCount}${cur}...`;
  } else {
    phase = 'ready';
    progressPct = 100;
    statusText = sync.totalConversations > 0
      ? `初始化完成！已发现 ${sync.totalConversations} 个本地项目（覆盖 ${sync.detectedVendorCount} 个客户端）`
      : '初始化完成！已就绪，正在进入米塔检测主界面';
  }

  return {
    appVersion: getAppVersion(),
    ready,
    phase,
    progressPct,
    elapsedMs: Date.now() - _startupState.startedAt,
    port: _startupState.port,
    statusText,
    engine: {
      state: _startupState.engineState,
      ms: _startupState.engineMs,
      modelCount: _startupState.engineModelCount,
      rerankReady: _startupState.engineRerankReady,
      error: _startupState.engineError
    },
    sync,
    steps: [
      {
        id: 'server',
        title: '启动本地离线服务',
        state: _startupState.serverReady ? 'done' : 'active',
        detail: _startupState.serverReady ? `已就绪（127.0.0.1:${_startupState.port}）` : '正在绑定本地端口...'
      },
      {
        id: 'engine',
        title: '加载 90 模型 WASM 离线指纹引擎',
        state: engineReady ? 'done' : (engineErr ? 'error' : 'active'),
        detail: engineReady
          ? `已加载 ${_startupState.engineModelCount} 模型${_startupState.engineRerankReady ? ' · WASM' : ''}（${(_startupState.engineMs / 1000).toFixed(1)}s）`
          : (engineErr ? (_startupState.engineError || '加载失败') : '首次打开需载入 13.3MB 离线指纹库...')
      },
      {
        id: 'sync',
        title: '自动探测本机 AI 客户端并建立 SQLite 对话表',
        state: ready ? 'done' : (engineReady ? 'active' : 'pending'),
        detail: ready
          ? (sync.totalConversations > 0
              ? `已索引 ${sync.totalConversations} 个对话项目（${sync.detectedVendorCount} 个客户端）`
              : '扫描完成（暂未发现本地对话，可随时手动指定路径或使用自动/网页检测）')
          : (engineReady
              ? `已完成 ${sync.completedCount}/${sync.totalCount} 个客户端，已发现 ${sync.totalConversations} 个项目...`
              : '等待指纹引擎加载完成后自动开始')
      }
    ]
  };
}

function startListening(server, port, maxAttempts = 15) {
  return new Promise((resolve, reject) => {
    let current = port;
    const onError = (err) => {
      if (err.code === 'EADDRINUSE' && current < port + maxAttempts) {
        current += 1;
        server.listen(current, '127.0.0.1');
      } else {
        reject(err);
      }
    };
    server.on('error', onError);
    server.once('listening', () => {
      server.off('error', onError);
      resolve(current);
    });
    server.listen(current, '127.0.0.1');
  });
}

async function main() {
  const t0 = Date.now();
  _startupState.startedAt = t0;

  const server = http.createServer(async (req, res) => {
    const urlObj = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
    if (urlObj.pathname.startsWith('/api/')) {
      return handleApi(req, res, urlObj);
    }
    return handleStatic(req, res, urlObj);
  });

  // Bind HTTP port IMMEDIATELY (<150ms) so native launcher & frontend Startup Guide open right away!
  const port = await startListening(server, DEFAULT_PORT);
  _startupState.port = port;
  _startupState.serverReady = true;

  // Write active port file immediately so launcher opens the desktop window without silent wait
  const portFile = path.join(getDataDir(), 'active-port.txt');
  await fs.mkdir(path.dirname(portFile), { recursive: true });
  await fs.writeFile(portFile, String(port), 'utf8');

  const appUrl = `http://127.0.0.1:${port}`;
  console.log(`[Mita Detector] Running at ${appUrl} (listening in ${Date.now() - t0}ms)`);

  // Load 90-model WASM fingerprint engine & initial multi-vendor SQLite scan in background
  // while frontend displays real-time Startup Guide progress via /api/startup-status!
  (async () => {
    try {
      const engStart = Date.now();
      const eng = await getEngine();
      _startupState.engineState = 'ready';
      _startupState.engineMs = Date.now() - engStart;
      _startupState.engineModelCount = eng?.models?.length || 90;
      _startupState.engineRerankReady = Boolean(eng?.rerankReady);
      console.log(`[Mita Detector] 90-model WASM fingerprint engine ready in ${_startupState.engineMs}ms`);
    } catch (err) {
      _startupState.engineState = 'error';
      _startupState.engineError = err.message;
      console.error('[Mita Detector] Engine load error:', err);
    }

    try {
      const s = await ensureInitialSync();
      _startupState.syncDone = true;
      console.log(`[Mita Detector] SQLite index ready in ${s.totalDurationMs}ms: ${s.totalConversations} conversations across ${s.detectedVendorCount} clients (added=${s.totalAdded}, updated=${s.totalUpdated}, skipped=${s.totalSkipped})`);
    } catch (err) {
      _startupState.syncDone = true;
      _startupState.syncError = err.message;
      console.warn('[Mita Detector] Background sync warning:', err.message);
    }
  })();

  // Kick off silent background update check (offline-safe, non-blocking)
  scheduleBackgroundUpdateCheck();

  process.on('exit', () => closeDb());
}

main().catch((err) => {
  console.error('[ModelDial Desktop] Fatal startup error:', err);
  process.exit(1);
});
