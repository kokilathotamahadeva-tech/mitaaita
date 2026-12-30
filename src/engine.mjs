import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  loadEngine,
  activeDetector,
  canonical,
  label as canonicalLabel
} from '../engine/fingerprint-v1/scorer.mjs';
import {
  analyzeSharedOutputs,
  nearestModels
} from '../engine/fingerprint-v1/vendor/shared-detector.mjs';
import { parseNumbers } from '../engine/fingerprint-v1/vendor/fingerprint-core.mjs';
import { analyzeGlobalOutputs } from '../engine/fingerprint-v1/vendor/modeltrace-core.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
export const ENGINE_DIR = path.join(ROOT, 'engine', 'fingerprint-v1');
export const BASELINES_DIR = path.join(ROOT, 'engine', 'baselines');

let cachedEngine = null;
let cachedNeighbors = null;
let cachedBaselines = null;

/**
 * Extract pure text from raw reply, JSON response, or SSE stream (compatible with curl / API / manual paste).
 */
export function unwrapModelResponse(rawText) {
  if (typeof rawText !== 'string') return { text: '', unwrappedFrom: 'empty', metadata: {} };
  const trimmed = rawText.trim();
  if (!trimmed) return { text: '', unwrappedFrom: 'empty', metadata: {} };

  // Strip trailing curl timing comment if present
  let timing = {};
  const timingMatch = trimmed.match(/#\s*MODELDIAL_CURL_TIMING\s+([^\r\n]+)/);
  if (timingMatch) {
    for (const pair of timingMatch[1].trim().split(/\s+/)) {
      const [k, v] = pair.split('=');
      if (k && v && Number.isFinite(Number(v))) timing[k] = Number(v);
    }
  }
  const cleaned = trimmed.replace(/#\s*MODELDIAL_CURL_TIMING[^\r\n]*/g, '').trim();

  // Case 1: SSE stream (OpenAI Chat / Responses / Anthropic Messages)
  if (/^data:\s*/m.test(cleaned)) {
    const pieces = [];
    let responseModel = null;
    for (const line of cleaned.split(/\r?\n/)) {
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;
      try {
        const obj = JSON.parse(payload);
        if (obj.model && !responseModel) responseModel = obj.model;
        if (obj.response?.model && !responseModel) responseModel = obj.response.model;
        if (obj.message?.model && !responseModel) responseModel = obj.message.model;

        // OpenAI Chat Completions delta
        const chatDelta = obj.choices?.[0]?.delta?.content;
        if (typeof chatDelta === 'string') pieces.push(chatDelta);
        // OpenAI Responses API delta
        if (obj.type === 'response.output_text.delta' && typeof obj.delta === 'string') {
          pieces.push(obj.delta);
        }
        // Anthropic Messages delta
        if (obj.type === 'content_block_delta' && obj.delta?.type === 'text_delta' && typeof obj.delta.text === 'string') {
          pieces.push(obj.delta.text);
        }
      } catch {
        // ignore non-JSON SSE lines
      }
    }
    if (pieces.length) {
      return { text: pieces.join(''), unwrappedFrom: 'sse', metadata: { responseModel, timing } };
    }
  }

  // Case 2: Raw JSON response
  if (cleaned.startsWith('{') && cleaned.endsWith('}')) {
    try {
      const obj = JSON.parse(cleaned);
      const responseModel = obj.model || obj.response?.model || null;
      // OpenAI Chat
      if (typeof obj.choices?.[0]?.message?.content === 'string') {
        return { text: obj.choices[0].message.content, unwrappedFrom: 'openai-chat-json', metadata: { responseModel, usage: obj.usage, timing } };
      }
      // OpenAI Responses
      if (typeof obj.output_text === 'string') {
        return { text: obj.output_text, unwrappedFrom: 'openai-responses-json', metadata: { responseModel, usage: obj.usage, timing } };
      }
      if (Array.isArray(obj.output)) {
        const chunks = [];
        for (const item of obj.output) {
          for (const part of item.content || []) {
            if (typeof part.text === 'string') chunks.push(part.text);
          }
        }
        if (chunks.length) {
          return { text: chunks.join('\n'), unwrappedFrom: 'openai-responses-json', metadata: { responseModel, usage: obj.usage, timing } };
        }
      }
      // Anthropic Messages
      if (Array.isArray(obj.content)) {
        const chunks = obj.content.filter(c => c.type === 'text' && typeof c.text === 'string').map(c => c.text);
        if (chunks.length) {
          return { text: chunks.join('\n'), unwrappedFrom: 'anthropic-json', metadata: { responseModel, usage: obj.usage, timing } };
        }
      }
    } catch {
      // Not valid JSON, treat as plain text
    }
  }

  return { text: cleaned, unwrappedFrom: 'plain', metadata: { timing } };
}

export async function getEngine(forceReload = false) {
  if (cachedEngine && !forceReload) return cachedEngine;
  const engine = await loadEngine(async (relPath) => {
    const abs = path.join(ENGINE_DIR, relPath);
    const buf = await fs.readFile(abs);
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  });
  cachedEngine = engine;
  cachedNeighbors = null;

  await loadBaselines(true);
  // Warm up nearest-neighbor table asynchronously so startup stays <300ms
  setTimeout(() => {
    if (!cachedNeighbors && cachedEngine === engine) {
      try {
        const neighborLists = nearestModels(engine.detector, 5);
        const map = new Map();
        engine.detector.model_ids.forEach((id, idx) => {
          map.set(canonical(id), neighborLists[idx]);
        });
        cachedNeighbors = map;
      } catch {
        // non-fatal
      }
    }
  }, 50);
  return engine;
}

export async function loadBaselines(forceReload = false) {
  if (cachedBaselines && !forceReload) return cachedBaselines;
  const readJsonSafe = async (file) => {
    try {
      return JSON.parse(await fs.readFile(path.join(BASELINES_DIR, file), 'utf8'));
    } catch {
      return null;
    }
  };
  let syncMeta = null;
  try {
    syncMeta = JSON.parse(await fs.readFile(path.join(ENGINE_DIR, 'sync-meta.json'), 'utf8'));
  } catch {
    syncMeta = null;
  }
  cachedBaselines = {
    fulfillment: await readJsonSafe('fulfillment-baselines.json'),
    ability: await readJsonSafe('ability-baselines.json'),
    statusSummary: await readJsonSafe('status-summary.json'),
    syncMeta
  };
  return cachedBaselines;
}

export async function getCatalog() {
  const engine = await getEngine();
  const baselines = await loadBaselines();
  const familiesMap = new Map();
  for (const m of engine.primary.models) {
    if (!familiesMap.has(m.family)) {
      familiesMap.set(m.family, { family: m.family, family_name: m.family_name, models: [] });
    }
    familiesMap.get(m.family).models.push({
      id: m.id,
      canonicalId: canonical(m.id),
      display_name: m.display_name,
      family: m.family,
      family_name: m.family_name,
      response_count: m.response_count
    });
  }
  return {
    builtAt: engine.primary.built_at,
    rerankReady: engine.rerankReady,
    rulesVersion: engine.rules.version,
    referenceHash: engine.referenceHash,
    modelCount: engine.primary.models.length,
    familyCount: familiesMap.size,
    families: [...familiesMap.values()],
    models: engine.primary.models.map((m) => ({
      id: m.id,
      canonicalId: canonical(m.id),
      display_name: m.display_name,
      family: m.family,
      family_name: m.family_name
    })),
    syncMeta: baselines.syncMeta,
    fulfillmentModels: Object.keys(baselines.fulfillment?.models || {})
  };
}

/**
 * Best-effort map from an arbitrary user/API/Codex model string (e.g. "openai/gpt-5.4-codex", "claude-opus-4-6-2026...")
 * to a ModelDial reference model ID in the 90-model bank.
 */
export function resolveReferenceModel(claimedModel, engine) {
  if (!claimedModel || typeof claimedModel !== 'string') return null;
  const raw = claimedModel.trim().toLowerCase();
  if (!raw) return null;

  const models = engine.primary.models;
  // 1. Exact ID or display_name match
  const exact = models.find(
    (m) => m.id.toLowerCase() === raw || m.display_name.toLowerCase() === raw
  );
  if (exact) return exact.id;

  // Strip provider prefix (e.g., "openai/gpt-5.4" -> "gpt-5.4") and common suffixes
  const stripped = raw
    .replace(/^[a-z0-9_-]+\//, '')
    .replace(/-(codex|chat|latest|preview|high|medium|low|xhigh|thinking|reasoning)$/g, '')
    .replace(/-\d{8}$/, '')
    .replace(/_/g, '-');

  const exactStripped = models.find((m) => m.id.toLowerCase() === stripped);
  if (exactStripped) return exactStripped.id;

  // Normalize version dots vs hyphens (e.g. claude-opus-4-6 -> claude-opus-4.6)
  const dotNorm = stripped.replace(/(\d)-(\d)/g, '$1.$2');
  const exactDot = models.find((m) => m.id.toLowerCase() === dotNorm);
  if (exactDot) return exactDot.id;

  // Longest prefix/substring match
  const sorted = [...models].sort((a, b) => b.id.length - a.id.length);
  for (const m of sorted) {
    const idLow = m.id.toLowerCase();
    if (dotNorm.includes(idLow) || stripped.includes(idLow)) {
      return m.id;
    }
  }
  return null;
}

function getModelInfo(modelId, engine) {
  if (!modelId) return null;
  const m = engine.primary.models.find((x) => x.id === modelId || canonical(x.id) === canonical(modelId));
  if (!m) return { id: modelId, canonicalId: canonical(modelId), display_name: modelId, family: 'unknown', family_name: '未知家族' };
  return {
    id: m.id,
    canonicalId: canonical(m.id),
    display_name: canonical(m.id) === 'gpt-6-astra' ? 'gpt-6-astra / gpt-6.1-sol' : m.display_name,
    family: m.family,
    family_name: m.family_name
  };
}

function scoreToRelativeWeights(results, topN = 6) {
  const slice = results.slice(0, topN);
  if (!slice.length) return [];
  const hasCalibrated = slice.every((r) => typeof r.probability === 'number' && Number.isFinite(r.probability));
  if (hasCalibrated) {
    return slice.map((r, idx) => ({
      rank: idx + 1,
      model: r.model,
      canonicalId: canonical(r.model),
      display_name: r.display_name,
      family: r.family,
      family_name: r.family_name,
      score: Number(r.score.toFixed(4)),
      probability: Number(r.probability.toFixed(4)),
      percent: Math.round(r.probability * 1000) / 10
    }));
  }
  // Softmax over top-12 scores with tau=2.0 for intuitive visual display on partial (1-2 dialog) runs
  const pool = results.slice(0, 12);
  const maxS = Math.max(...pool.map((r) => r.score));
  const exps = pool.map((r) => Math.exp((r.score - maxS) * 2.0));
  const sum = exps.reduce((a, b) => a + b, 0) || 1;
  return slice.map((r, idx) => {
    const rel = exps[idx] / sum;
    return {
      rank: idx + 1,
      model: r.model,
      canonicalId: canonical(r.model),
      display_name: r.display_name,
      family: r.family,
      family_name: r.family_name,
      score: Number(r.score.toFixed(4)),
      probability: null,
      relativeWeight: Number(rel.toFixed(4)),
      percent: Math.round(rel * 1000) / 10
    };
  });
}

function evaluateTelemetryVsBaseline(referenceId, telemetry, baselines) {
  if (!referenceId || !telemetry || !baselines?.fulfillment?.models) return null;
  const refBase = baselines.fulfillment.models[referenceId] || baselines.fulfillment.models[canonical(referenceId)];
  if (!refBase) return null;

  const notes = [];
  let speedStatus = 'normal';

  if (typeof telemetry.tps === 'number' && telemetry.tps > 0 && refBase.tps) {
    if (telemetry.tps > refBase.tps.p75 * 1.45) {
      speedStatus = 'suspicious_fast';
      notes.push(`吐字速度 ${telemetry.tps.toFixed(1)} tok/s 明显快于 ${referenceId} 的全站常规区间（P25–P75: ${refBase.tps.p25}–${refBase.tps.p75} tok/s），高速异常常提示后端路由到了更轻量的模型。`);
    } else if (telemetry.tps < refBase.tps.p25 * 0.6) {
      speedStatus = 'slow';
      notes.push(`吐字速度 ${telemetry.tps.toFixed(1)} tok/s 明显慢于常规区间（${refBase.tps.p25}–${refBase.tps.p75} tok/s），可能存在通道拥堵、限速或额外思考开销。`);
    } else {
      notes.push(`吐字速度 ${telemetry.tps.toFixed(1)} tok/s 落在 ${referenceId} 常规参考区间（P25–P75: ${refBase.tps.p25}–${refBase.tps.p75} tok/s）附近。`);
    }
  }

  if (typeof telemetry.ttftMs === 'number' && telemetry.ttftMs > 0 && refBase.ttft) {
    if (telemetry.ttftMs < refBase.ttft.p25 * 0.35) {
      notes.push(`首字等待 ${(telemetry.ttftMs / 1000).toFixed(2)}s 极短（参考 P25=${(refBase.ttft.p25 / 1000).toFixed(2)}s），可能未触发完整推理/思考或命中低思考档位。`);
    } else if (telemetry.ttftMs > refBase.ttft.p75 * 1.6) {
      notes.push(`首字等待 ${(telemetry.ttftMs / 1000).toFixed(2)}s 较长（参考 P75=${(refBase.ttft.p75 / 1000).toFixed(2)}s）。`);
    }
  }

  return {
    referenceId,
    baselineTps: refBase.tps || null,
    baselineTtft: refBase.ttft || null,
    speedStatus,
    notes
  };
}

/**
 * Core downgrade judgment & detailed Chinese explanation generator for either:
 * - A SINGLE dialog (1 probe reply), or
 * - A COMBINED multi-dialog set (2 or 3 probe replies).
 */
export async function analyzeFingerprint({
  outputs,
  claimedModel = '',
  referenceModel = '',
  telemetry = null,
  scopeLabel = '单对话框'
}) {
  const engine = await getEngine();
  const baselines = await loadBaselines();

  const normalizedOutputs = outputs.map((o) => {
    const unwrapped = unwrapModelResponse(o.text || '');
    const nums = parseNumbers(unwrapped.text);
    const expected = Number(o.expected_count || 300);
    const minimum = Math.max(80, Math.ceil(expected * 0.55));
    const preparedText = nums.length < minimum
      ? ''
      : nums.length > expected
        ? nums.slice(0, expected).join(', ')
        : unwrapped.text;
    return {
      rawText: o.text || '',
      text: unwrapped.text,
      preparedText,
      unwrappedFrom: unwrapped.unwrappedFrom,
      unwrappedMeta: unwrapped.metadata,
      expected_count: expected,
      parsedCount: nums.length,
      minimumCount: minimum,
      accepted: nums.length >= minimum,
      samplePreview: nums.slice(0, 20)
    };
  });

  const resolvedRef = referenceModel
    ? (resolveReferenceModel(referenceModel, engine) || referenceModel)
    : resolveReferenceModel(claimedModel, engine);
  const refInfo = resolvedRef ? getModelInfo(resolvedRef, engine) : null;

  const validCount = normalizedOutputs.filter((o) => o.accepted).length;
  if (validCount === 0) {
    return {
      status: 'insufficient',
      statusLabel: '样本不足（无法判定）',
      downgradeRisk: 'unknown',
      claimedModel: claimedModel || '',
      referenceModel: resolvedRef || '',
      referenceInfo: refInfo,
      detectedModel: null,
      detectedInfo: null,
      topCandidates: [],
      supplementalTop: [],
      familyProbabilities: [],
      diagnostics: normalizedOutputs.map((o, idx) => ({
        index: idx,
        parsed: o.parsedCount,
        expected: o.expected_count,
        minimum: o.minimumCount,
        accepted: o.accepted,
        unwrappedFrom: o.unwrappedFrom
      })),
      sequence: null,
      summary: `${scopeLabel}提取到的有效整数不足（最低要求 ${normalizedOutputs[0]?.minimumCount || 80} 个 1~355 整数，实际提取 ${normalizedOutputs[0]?.parsedCount || 0} 个），可能模型拒答、输出被截断或开启了工具/代码块导致格式异常。`,
      reasons: [
        '请检查模型是否拒绝回答或回复过短。',
        '若模型在回复中夹杂了大量解释文字，也可能导致连续数字段长度不足。'
      ]
    };
  }

  // Primary engine: lm-detector WASM shared detector
  const primaryInput = normalizedOutputs.slice(0, 3).map((o) => ({
    text: o.preparedText,
    expected_count: o.expected_count
  }));
  const first = analyzeSharedOutputs(primaryInput, engine.primary, activeDetector(engine), { allowPartial: true });

  // Supplemental engine: ModelTrace global robust fingerprint
  let second = null;
  try {
    second = analyzeGlobalOutputs(
      normalizedOutputs.slice(0, 3).map((o) => ({ text: o.text, expected_count: o.expected_count })),
      engine.secondary
    );
  } catch {
    second = null;
  }

  if (first.decision === 'not_model') {
    return {
      status: 'not_model',
      statusLabel: '非自然语言模型序列（疑似程序/工具生成）',
      downgradeRisk: 'anomaly',
      claimedModel: claimedModel || '',
      referenceModel: resolvedRef || '',
      referenceInfo: refInfo,
      detectedModel: null,
      detectedInfo: null,
      topCandidates: [],
      supplementalTop: second ? second.results.slice(0, 5) : [],
      familyProbabilities: second ? second.family_probabilities.slice(0, 6) : [],
      sequence: first.sequence,
      diagnostics: normalizedOutputs.map((o, idx) => ({
        index: idx,
        parsed: o.parsedCount,
        expected: o.expected_count,
        minimum: o.minimumCount,
        accepted: o.accepted,
        unwrappedFrom: o.unwrappedFrom
      })),
      summary: `${scopeLabel}输出的数字序列特征不像大语言模型直接“第一直觉”生成的序列（自相关系数 ${first.sequence?.autocorrelation?.toFixed(3)}，小步长占比 ${(first.sequence?.small_step_share * 100).toFixed(1)}%）。这通常说明模型暗中调用了 Python/代码执行器/外部随机数生成器，或输出了排序/规律数字。`,
      reasons: [
        '提示词已明确禁止调用 Python、代码解释器或随机数工具，但该对话框疑似绕过约束使用了程序生成数字。',
        '在 Codex CLI 中若启用了代码执行工具，模型有时会偷偷跑脚本；本工具默认限制在只读沙箱，但仍建议查看原始回复确认。'
      ]
    };
  }

  const allPrimary = first.results || [];
  const top1 = allPrimary[0] || null;
  const top2 = allPrimary[1] || null;
  const topCandidates = scoreToRelativeWeights(allPrimary, 6);
  const detectedInfo = top1 ? getModelInfo(top1.model, engine) : null;
  const margin = top1 && top2 ? Number((top1.score - top2.score).toFixed(4)) : null;

  const supplementalTop = (second?.results || []).slice(0, 5).map((r, idx) => ({
    rank: idx + 1,
    model: r.model,
    canonicalId: canonical(r.model),
    display_name: r.display_name,
    family: r.family,
    family_name: r.family_name,
    probability: Number(r.probability.toFixed(4)),
    percent: Math.round(r.probability * 1000) / 10,
    jsSimilarity: Number(r.profile_similarity.toFixed(4))
  }));

  const familyProbabilities = (second?.family_probabilities || [])
    .slice()
    .sort((a, b) => b.probability - a.probability)
    .slice(0, 6)
    .map((f) => ({
      family: f.family,
      display_name: f.display_name,
      probability: Number(f.probability.toFixed(4)),
      percent: Math.round(f.probability * 1000) / 10
    }));

  const primaryTopCanonical = top1 ? canonical(top1.model) : null;
  const suppTopCanonical = supplementalTop[0]?.canonicalId || null;
  const enginesAgree = Boolean(primaryTopCanonical && suppTopCanonical && primaryTopCanonical === suppTopCanonical);

  // Locate reference model in full 90-model ranking
  let refRank = null;
  let refScore = null;
  let refProb = null;
  let scoreGapFromTop1 = null;
  let isCloseNeighbor = false;
  let sameFamily = false;

  if (resolvedRef && allPrimary.length) {
    const refCanon = canonical(resolvedRef);
    const idx = allPrimary.findIndex((r) => canonical(r.model) === refCanon);
    if (idx !== -1) {
      refRank = idx + 1;
      refScore = Number(allPrimary[idx].score.toFixed(4));
      refProb = allPrimary[idx].probability !== null ? Number(allPrimary[idx].probability.toFixed(4)) : null;
      scoreGapFromTop1 = Number((top1.score - allPrimary[idx].score).toFixed(4));
    }
    sameFamily = Boolean(refInfo && detectedInfo && refInfo.family === detectedInfo.family);
    const refNeighbors = cachedNeighbors?.get(refCanon) || [];
    const topNeighbors = cachedNeighbors?.get(primaryTopCanonical) || [];
    isCloseNeighbor =
      refNeighbors.some((n) => canonical(n.model) === primaryTopCanonical && n.distance <= 1.25) ||
      topNeighbors.some((n) => canonical(n.model) === refCanon && n.distance <= 1.25);
  }

  // Determine alignment status: consistent / similar / inconsistent / unreferenced
  let status = 'unreferenced';
  let statusLabel = '仅识别模型（未指定对照参考）';
  let downgradeRisk = 'none';

  if (resolvedRef && top1) {
    const refCanon = canonical(resolvedRef);
    const suppHasRefTop2 = supplementalTop.slice(0, 2).some((r) => r.canonicalId === refCanon);
    if (primaryTopCanonical === refCanon) {
      status = 'consistent';
      statusLabel = '一致 · 未发现降智';
      downgradeRisk = 'low';
    } else if (
      (refRank !== null && refRank <= 3 && scoreGapFromTop1 !== null && scoreGapFromTop1 <= 0.45) ||
      (isCloseNeighbor && refRank !== null && refRank <= 5) ||
      (sameFamily && refRank !== null && refRank <= 3 && suppHasRefTop2)
    ) {
      status = 'similar';
      statusLabel = '相近 · 疑似同系波动或轻度偏移';
      downgradeRisk = 'medium';
    } else {
      status = 'inconsistent';
      statusLabel = '不一致 · 高度疑似降智 / 偷换模型';
      downgradeRisk = 'high';
    }
  } else if (top1) {
    status = 'unreferenced';
    statusLabel = `识别为 ${detectedInfo.display_name}`;
    downgradeRisk = 'none';
  }

  const telemetryCheck = evaluateTelemetryVsBaseline(resolvedRef, telemetry, baselines);

  // Build detailed, plain-Chinese diagnostic narrative
  const reasons = [];
  let summary = '';

  const probText = top1?.probability != null
    ? `闭集校准概率 ${(top1.probability * 100).toFixed(1)}%`
    : `主引擎综合评分 ${top1?.score?.toFixed(2)}（相对领先第 2 名 +${margin?.toFixed(2) ?? '0'}）`;

  if (status === 'consistent') {
    summary = `${scopeLabel}指纹特征与标称模型「${refInfo.display_name}」（${refInfo.family_name} 家族）高度一致，未发现降智或偷换模型迹象。主引擎（lm-detector${engine.rerankReady ? ' + WASM 二次重排' : ''}）将其排在第 1 位（${probText}）。`;
    reasons.push(`主指纹匹配命中第 1 名：${detectedInfo.display_name}（${detectedInfo.family_name}），与对照参考「${refInfo.display_name}」完全吻合。`);
  } else if (status === 'similar') {
    summary = `${scopeLabel}最接近的模型为「${detectedInfo.display_name}」（${detectedInfo.family_name}），而标称参考模型「${refInfo.display_name}」排在第 ${refRank} 位（分差 ${scoreGapFromTop1?.toFixed(2)}）。两者在指纹空间距离较近${sameFamily ? '且同属 ' + refInfo.family_name + ' 家族' : ''}，可能是同系相近版本、思考强度差异、单轮采样波动，也可能是轻微降档，建议增加至 3 轮对话交叉复核。`;
    reasons.push(`主指纹第 1 名为「${detectedInfo.display_name}」（${probText}），对照模型「${refInfo.display_name}」位列第 ${refRank} 名（分差 ${scoreGapFromTop1?.toFixed(2)}）。`);
    if (isCloseNeighbor) {
      reasons.push(`参考库几何距离分析显示，「${detectedInfo.display_name}」与「${refInfo.display_name}」本身属于近邻模型，单次对话可能出现轻微重叠。`);
    }
  } else if (status === 'inconsistent') {
    const crossFamilyNote = !sameFamily
      ? `更严重的是，识别结果跨家族落入了「${detectedInfo.family_name}」家族（而非标称的「${refInfo.family_name}」家族），高度疑似后端渠道/中转站偷换了底层模型！`
      : `虽然同属「${refInfo.family_name}」家族，但指纹显著偏向「${detectedInfo.display_name}」，与标称的「${refInfo.display_name}」存在明显偏差（排名第 ${refRank ?? '库外'}，分差 ${scoreGapFromTop1?.toFixed(2) ?? '较大'}），高度疑似被静默降级到同系旧版或轻量档位！`;
    summary = `${scopeLabel}判定为【不一致 / 高度疑似降智】：标称调用「${claimedModel || refInfo.display_name}」，但数字指纹特征最匹配「${detectedInfo.display_name}」（${detectedInfo.family_name}，${probText}）。${crossFamilyNote}`;
    reasons.push(`标称模型「${refInfo.display_name}」在 90 模型指纹库中仅排第 ${refRank ?? '未知'} 位，落后第 1 名「${detectedInfo.display_name}」达 ${scoreGapFromTop1?.toFixed(2) ?? '-'} 分。`);
    reasons.push(crossFamilyNote);
  } else {
    summary = `${scopeLabel}指纹特征最接近「${detectedInfo.display_name}」（${detectedInfo.family_name} 家族，${probText}）。${claimedModel ? `（注：标称模型 "${claimedModel}" 暂不在当前 90 模型参考库中，结果仅供参考比对。）` : '未指定对照模型，仅展示最匹配型号。'}`;
    reasons.push(`未在 90 模型指纹库中找到与「${claimedModel || '未填'}」完全对应的对照项，当前直接展示最相近的已知指纹类别。`);
  }

  if (supplementalTop.length) {
    const s1 = supplementalTop[0];
    if (enginesAgree) {
      reasons.push(`补充引擎（ModelTrace）独立验证同样指向「${s1.display_name}」（概率 ${s1.percent}%，JS 分布相似度 ${(s1.jsSimilarity * 100).toFixed(1)}%），双引擎结论一致，可信度更高。`);
    } else {
      reasons.push(`补充引擎（ModelTrace）独立首选为「${s1.display_name}」（概率 ${s1.percent}%，家族归属：${second?.family_prediction_name} ${(second?.family_probability * 100).toFixed(1)}%），与主引擎存在一定分歧，建议结合多轮对话框综合判断。`);
    }
  }

  if (validCount < 3) {
    reasons.push(`当前基于 ${validCount} 个有效对话框计算（部分样本模式）；补齐至 3 个独立新对话框时将自动启用 WASM 二次重排与参考库闭集校准概率，准确度更高。`);
  } else {
    reasons.push(`已集齐 3 个有效对话框，已启用完整的 WASM Shortlist Rerank v2 与闭集温度校准（tau=${first.calibration?.tau?.toFixed(2) ?? '-'}）。`);
  }

  if (telemetryCheck?.notes?.length) {
    reasons.push(...telemetryCheck.notes);
  }

  return {
    status,
    statusLabel,
    downgradeRisk,
    claimedModel: claimedModel || '',
    referenceModel: resolvedRef || '',
    referenceCanonical: resolvedRef ? canonical(resolvedRef) : '',
    referenceLabel: resolvedRef ? canonicalLabel(resolvedRef) : '',
    referenceInfo: refInfo,
    detectedModel: top1?.model || null,
    detectedCanonical: primaryTopCanonical,
    detectedInfo,
    referenceRank: refRank,
    referenceScore: refScore,
    referenceProbability: refProb,
    scoreGapFromTop1,
    top1Margin: margin,
    sameFamily,
    isCloseNeighbor,
    enginesAgree,
    calibrated: Boolean(first.probability != null),
    rerankReady: engine.rerankReady,
    usedOutputs: first.used_outputs,
    topCandidates,
    supplementalTop,
    familyProbabilities,
    sequence: first.sequence,
    telemetryCheck,
    diagnostics: normalizedOutputs.map((o, idx) => ({
      index: idx,
      parsed: o.parsedCount,
      expected: o.expected_count,
      minimum: o.minimumCount,
      accepted: o.accepted,
      unwrappedFrom: o.unwrappedFrom,
      samplePreview: o.samplePreview
    })),
    summary,
    reasons,
    disclaimer: '指纹结果反映模型输出分布的统计相似性，单次偏离不构成绝对证明；库外新模型会被排入最相近的已有型号。'
  };
}

/**
 * Aggregate multiple per-dialog fingerprint results + combined fingerprint + ability checks
 * into a comprehensive session-level downgrade verdict (catching intermittent substitution & length drift!).
 */
export function buildSessionDowngradeReport({
  dialogs,
  combinedFingerprint,
  shortFingerprint = null,
  longFingerprint = null,
  abilityResults = [],
  claimedModel = '',
  referenceModel = '',
  mode = 'standard'
}) {
  const probeDialogs = dialogs.filter((d) => d.kind === 'fingerprint' && d.fingerprint);
  const counts = { consistent: 0, similar: 0, inconsistent: 0, insufficient: 0, not_model: 0, unreferenced: 0 };
  const detectedSet = new Set();

  for (const d of probeDialogs) {
    const st = d.fingerprint.status || 'insufficient';
    counts[st] = (counts[st] || 0) + 1;
    if (d.fingerprint.detectedCanonical) detectedSet.add(d.fingerprint.detectedCanonical);
  }

  const findings = [];
  let overallStatus = combinedFingerprint?.status || 'insufficient';
  let overallTitle = combinedFingerprint?.statusLabel || '待判定';
  let downgradeLevel = combinedFingerprint?.downgradeRisk || 'unknown';

  // 1. Check intermittent substitution ("随机掺假") across individual dialogs
  if (counts.consistent > 0 && counts.inconsistent > 0) {
    overallStatus = 'mixed_downgrade';
    overallTitle = '存在随机掺假 / 间歇性降智风险';
    downgradeLevel = 'high';
    findings.push(`逐对话框核查发现明显不一致：共 ${probeDialogs.length} 个指纹对话框中，${counts.consistent} 个与标称模型一致，但有 ${counts.inconsistent} 个偏离为其他模型（识别出的不同模型类别：${[...detectedSet].join('、')}）。这是典型的“按比例混入低价/轻量模型（随机掺假）”或后端路由不稳定特征！`);
  } else if (detectedSet.size >= 2 && probeDialogs.length >= 2 && counts.inconsistent > 0) {
    findings.push(`不同对话框落入了 ${detectedSet.size} 种不同的模型指纹（${[...detectedSet].join('、')}），建议在“逐对话框记录”中逐条检查具体哪一轮发生偏移。`);
  }

  // 2. Check Short vs Long context switching ("聊长了才偷换")
  if (shortFingerprint && longFingerprint) {
    if (shortFingerprint.status === 'consistent' && longFingerprint.status === 'inconsistent') {
      overallStatus = 'length_downgrade';
      overallTitle = '疑似长上下文偷换模型 / 降智';
      downgradeLevel = 'high';
      findings.push(`【短 vs 长对比异常】短输入对话框与标称模型「${shortFingerprint.referenceInfo?.display_name || claimedModel}」一致，但长输入（~2000字上下文）对话框指纹偏离为「${longFingerprint.detectedInfo?.display_name}」，高度疑似长对话触发静默切换/降智！`);
    } else if (shortFingerprint.status === 'consistent' && longFingerprint.status === 'consistent') {
      findings.push(`【短 vs 长对比正常】短输入与长输入两批对话框均与标称模型保持一致，未发现随上下文变长而偷换模型的情况。`);
    }
  }

  // 3. Ability quick-check findings
  if (abilityResults.length > 0) {
    const passed = abilityResults.filter((a) => a.passed).length;
    const total = abilityResults.length;
    const pct = Math.round((passed / total) * 100);
    if (passed === total) {
      findings.push(`【能力快检通过 ${passed}/${total} (${pct}%)】逻辑排程与几何约束题全部满足要求，推理与指令遵循能力表现正常。`);
    } else {
      findings.push(`【能力快检未全过 ${passed}/${total} (${pct}%)】存在约束违反项，若指纹同时显示偏移，则进一步印证实际推理能力出现下降。`);
      if (downgradeLevel === 'low') {
        downgradeLevel = 'medium';
      }
    }
  }

  if (combinedFingerprint?.summary) {
    findings.unshift(combinedFingerprint.summary);
  }

  return {
    overallStatus,
    overallTitle,
    downgradeLevel,
    mode,
    claimedModel,
    referenceModel: combinedFingerprint?.referenceModel || referenceModel,
    detectedModel: combinedFingerprint?.detectedModel || null,
    detectedFamily: combinedFingerprint?.detectedInfo?.family_name || null,
    dialogCounts: {
      total: dialogs.length,
      fingerprint: probeDialogs.length,
      ability: abilityResults.length,
      ...counts
    },
    distinctDetectedModels: [...detectedSet],
    findings
  };
}
