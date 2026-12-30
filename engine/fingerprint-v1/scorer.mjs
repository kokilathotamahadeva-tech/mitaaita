import { decodeDetector } from './vendor/detector-codec.mjs';
import { analyzeSharedOutputs } from './vendor/shared-detector.mjs';
import { parseNumbers } from './vendor/fingerprint-core.mjs';
import { analyzeGlobalOutputs } from './vendor/modeltrace-core.mjs';
import { readReference } from './asset-loader.mjs';
import { prepareRerank, isRerankReady } from './rerank-runtime.mjs';

export const MAX_TEXT = 100000;
export const GROUP = 'gpt-6-astra';
export const canonical = model => model === 'gpt-6.1-sol' ? GROUP : model;
export const label = model => canonical(model) === GROUP ? 'gpt-6-astra / gpt-6.1-sol（合并参考组）' : model;
export const sha256 = async bytes => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(n => n.toString(16).padStart(2, '0')).join('');
// Shared detector selector: when WASM reranking is unavailable, omit `rerank` so base ranking,
// sequence-shape nearby gate (0.07 vs 0.08), and calibration tau stay aligned across every caller.
export const activeDetector = engine => engine.detector.rerank && !isRerankReady()
  ? { ...engine.detector, rerank: undefined }
  : engine.detector;

export async function loadEngine(read = name => readReference(new URL(name, import.meta.url))) {
  const decoder = new TextDecoder();
  const manifest = JSON.parse(decoder.decode(await read('asset-manifest.json')));
  async function checked(name) {
    const bytes = await read(name);
    if (await sha256(bytes) !== manifest.assets[name]?.sha256) throw new Error(`参考文件校验失败：${name}`);
    return bytes;
  }
  const [[raw, primary, secondary, rules], rerankReady] = await Promise.all([
    Promise.all(['data/detector.bin','data/primary.json','data/modeltrace.json','rules.json'].map(checked)),
    prepareRerank(),
  ]);
  const detector = decodeDetector(raw);
  return {
    detector, primary: JSON.parse(decoder.decode(primary)), secondary: JSON.parse(decoder.decode(secondary)),
    rules: JSON.parse(decoder.decode(rules)), rulesHash: manifest.assets['rules.json'].sha256,
    referenceHash: manifest.assets['data/detector.bin'].sha256, rerankReady,
  };
}

export function scoreOutputs(outputs, engine) {
  if (!Array.isArray(outputs) || outputs.length < 1 || outputs.length > 3 || outputs.some(o => !o || typeof o.text !== 'string' || o.text.length > MAX_TEXT || !Number.isSafeInteger(o.expected_count) || o.expected_count < 1 || o.expected_count > 1000)) {
    throw new Error('请输入一至三条有效回答，每条最多100,000字符。');
  }
  const diagnostics = outputs.map(o => {
    const count = parseNumbers(o.text).length;
    return { parsed: count, expected: o.expected_count, minimum: Math.max(80, Math.ceil(o.expected_count * .55)), primary_used: Math.min(count, o.expected_count), extra: Math.max(0, count - o.expected_count) };
  });
  // Same relaxed preparation as the frozen TypeScript SDK and Python baseline.
  const prepared = outputs.map((o, i) => ({ ...o, text: diagnostics[i].parsed < diagnostics[i].minimum ? '' : diagnostics[i].extra ? parseNumbers(o.text).slice(0, o.expected_count).join(', ') : o.text }));
  const first = analyzeSharedOutputs(prepared, engine.primary, activeDetector(engine), { allowPartial: true });
  const second = analyzeGlobalOutputs(outputs, engine.secondary);
  const primary = (first.results ?? []).slice(0, 3).map(r => r.model);
  const supplemental = (second.results ?? []).slice(0, 3).map(r => r.model);
  const candidates = primary.length ? [...new Set([...primary, ...supplemental].map(canonical))] : [];
  return {
    decision: candidates.length ? 'candidates' : 'insufficient', primaryDecision: first.decision ?? 'scored',
    primary, supplemental, candidates, disagreement: Boolean(primary.length && supplemental.length && canonical(primary[0]) !== canonical(supplemental[0])),
    diagnostics, sequence: first.sequence, usedOutputs: first.used_outputs,
    rulesVersion: engine.rules.version, rulesHash: engine.rulesHash, referenceHash: engine.referenceHash,
  };
}

export function scoreSample(sample, engine) {
  if (typeof sample.protocol !== 'string' || sample.protocol.startsWith('logitping')) return { decision: 'unsupported-protocol', candidates: [] };
  if (sample.response_status !== 'completed' || sample.client_aborted || sample.error) return { decision: 'incomplete-response', candidates: [] };
  return scoreOutputs([{ text: sample.text, expected_count: sample.expected_count }], engine);
}

export function makeReport(mode, texts, claimed, engine, usage = null) {
  if (!['quick','review'].includes(mode)) throw new Error('不支持的检测协议。');
  const questions = engine.rules[mode];
  if (!Array.isArray(texts) || texts.length !== questions.length || texts.some(t => typeof t !== 'string' || !t.trim() || t.length > MAX_TEXT)) throw new Error('请粘贴当前协议的全部回答。');
  if (typeof claimed !== 'string' || claimed.length > 200) throw new Error('模型备注最多200字符。');
  return {
    schema: 'modeldial-fingerprint-report-v1', createdAt: new Date().toISOString(), mode, claimed,
    outputs: texts.map((text, i) => ({text, expected_count: questions[i].expected_count})),
    usage: validUsage(usage), result: scoreOutputs(texts.map((text,i) => ({text,expected_count:questions[i].expected_count})), engine),
    limitation: '候选相似性参考；不证明精确型号、effort或渠道身份，库外模型可能被排入已有候选。',
  };
}

function validUsage(value) {
  if (!value || !['input_tokens','output_tokens','total_tokens'].every(k => Number.isSafeInteger(value[k]) && value[k] >= 0)) return null;
  return Object.fromEntries(['input_tokens','output_tokens','total_tokens'].map(k => [k,value[k]]));
}

export function importReport(raw, engine) {
  if (typeof raw !== 'string' || raw.length > 400000) throw new Error('文件过大，请导入小于400KB的单次检测JSON。');
  let data;
  try { data = JSON.parse(raw); } catch { throw new Error('无法读取JSON，请检查文件格式。'); }
  if (!data || data.schema !== 'modeldial-fingerprint-report-v1') throw new Error('请选择ModelDial指纹检测导出的JSON。');
  const questions = engine.rules[data.mode];
  if (!questions || !Array.isArray(data.outputs) || data.outputs.length !== questions.length || data.outputs.some((o,i) => !o || o.expected_count !== questions[i].expected_count)) throw new Error('回答与当前协议不匹配。');
  // Ignore imported rankings and usage: neither is authenticated. Recompute from the raw replies.
  return { report: makeReport(data.mode, data.outputs.map(o => o.text), data.claimed ?? '', engine), previousRulesHash: data.result?.rulesHash ?? null };
}
