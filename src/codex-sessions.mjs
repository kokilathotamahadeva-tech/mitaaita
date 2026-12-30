import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { parseNumbers } from '../engine/fingerprint-v1/vendor/fingerprint-core.mjs';

export function getCodexHome() {
  return process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
}

/**
 * Resolve an npm .cmd wrapper to its underlying .js script path so Codex can be invoked
 * directly with the bundled Node runtime (without spawning any command shell).
 */
async function resolveNpmCmdTargetJs(cmdPath) {
  try {
    const content = await fs.readFile(cmdPath, 'utf8');
    const m = content.match(/"%dp0%\\([^"]+\.js)"/i) || content.match(/%dp0%\\([^\s"]+\.js)/i);
    if (m && m[1]) {
      const target = path.resolve(path.dirname(cmdPath), m[1]);
      await fs.access(target);
      return target;
    }
  } catch {}
  return null;
}

async function readCodexPackageVersion(scriptPath) {
  try {
    let dir = path.dirname(scriptPath);
    for (let i = 0; i < 4; i++) {
      const pkgFile = path.join(dir, 'package.json');
      try {
        const pkg = JSON.parse(await fs.readFile(pkgFile, 'utf8'));
        if (pkg?.version) return `codex-cli ${pkg.version}`;
      } catch {}
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  } catch {}
  return 'codex-cli';
}

/**
 * Passive, zero-child-process Codex CLI detection on Windows / macOS / Linux.
 * Never spawns external command shells on startup (avoids AV behavioral heuristics).
 */
export async function detectCodexCli() {
  const home = os.homedir();
  const pathDirs = (process.env.PATH || '').split(path.delimiter).map((d) => d.trim().replace(/^"|"$/g, '')).filter(Boolean);

  if (process.platform === 'win32') {
    const winCandidates = [
      path.join(process.env.APPDATA || '', 'npm', 'node_modules', '@openai', 'codex', 'bin', 'codex.js'),
      path.join(process.env.USERPROFILE || home, 'AppData', 'Roaming', 'npm', 'node_modules', '@openai', 'codex', 'bin', 'codex.js'),
      path.join(process.env.APPDATA || '', 'npm', 'codex.cmd'),
      path.join(process.env.USERPROFILE || home, 'AppData', 'Roaming', 'npm', 'codex.cmd'),
      ...pathDirs.map((d) => path.join(d, 'codex.cmd')),
      ...pathDirs.map((d) => path.join(d, 'codex.exe'))
    ];
    const seen = new Set();
    for (const candidate of winCandidates) {
      if (!candidate || seen.has(candidate.toLowerCase())) continue;
      seen.add(candidate.toLowerCase());
      try { await fs.access(candidate); } catch { continue; }
      if (/\.js$/i.test(candidate)) {
        const version = await readCodexPackageVersion(candidate);
        return { installed: true, command: candidate, scriptPath: candidate, version };
      }
      if (/\.cmd$/i.test(candidate)) {
        const jsPath = await resolveNpmCmdTargetJs(candidate);
        if (jsPath) {
          const version = await readCodexPackageVersion(jsPath);
          return { installed: true, command: candidate, scriptPath: jsPath, version };
        }
        return { installed: true, command: candidate, scriptPath: null, version: 'codex-cli' };
      }
      if (/\.exe$/i.test(candidate)) {
        return { installed: true, command: candidate, scriptPath: null, version: 'codex-cli' };
      }
    }
    return { installed: false, command: null, scriptPath: null, version: null };
  }

  const unixCandidates = [
    ...pathDirs.map((d) => path.join(d, 'codex')),
    '/opt/homebrew/bin/codex',
    '/usr/local/bin/codex',
    path.join(home, '.local', 'bin', 'codex'),
    path.join(home, '.npm-global', 'bin', 'codex'),
    path.join(home, '.volta', 'bin', 'codex')
  ];
  const seen = new Set();
  for (const candidate of unixCandidates) {
    if (!candidate || seen.has(candidate)) continue;
    seen.add(candidate);
    try {
      await fs.access(candidate);
      let realTarget = candidate;
      try { realTarget = await fs.realpath(candidate); } catch {}
      const version = await readCodexPackageVersion(realTarget);
      return {
        installed: true,
        command: candidate,
        scriptPath: /\.m?js$/i.test(realTarget) ? realTarget : null,
        version
      };
    } catch {}
  }
  return { installed: false, command: null, scriptPath: null, version: null };
}

/**
 * Safely parse non-secret model & effort settings from ~/.codex/config.toml
 */
export async function readCodexConfig() {
  const codexHome = getCodexHome();
  const configPath = path.join(codexHome, 'config.toml');
  try {
    const raw = await fs.readFile(configPath, 'utf8');
    const topSection = raw.split(/^\s*\[/m)[0] || raw;
    const grab = (key) => {
      const m = topSection.match(new RegExp(`^\\s*${key}\\s*=\\s*["']([^"']+)["']`, 'm'));
      return m ? m[1].trim() : null;
    };
    return {
      exists: true,
      codexHome,
      configPath,
      model: grab('model'),
      reasoningEffort: grab('model_reasoning_effort') || grab('reasoning_effort') || grab('effort'),
      modelProvider: grab('model_provider'),
      serviceTier: grab('service_tier')
    };
  } catch {
    return {
      exists: false,
      codexHome,
      configPath,
      model: null,
      reasoningEffort: null,
      modelProvider: null,
      serviceTier: null
    };
  }
}

/**
 * Safely read Codex's live WAL-mode state_*.sqlite by copying the .sqlite + -wal + -shm files
 * to an isolated temporary snapshot directory first (never locks or touches Codex's active DB!).
 */
async function readCodexSqliteSnapshot(codexHome = getCodexHome()) {
  let entries;
  try {
    entries = await fs.readdir(codexHome);
  } catch {
    return null;
  }
  const sqliteFiles = entries
    .filter((f) => /^state(_\d+)?\.sqlite$/i.test(f))
    .sort()
    .reverse();
  if (!sqliteFiles.length) return null;

  const targetFile = sqliteFiles[0];
  const snapDir = path.join(os.tmpdir(), `md_codex_snap_${process.pid}_${crypto.randomBytes(4).toString('hex')}`);
  await fs.mkdir(snapDir, { recursive: true });

  let db = null;
  try {
    for (const ext of ['', '-wal', '-shm']) {
      const src = path.join(codexHome, targetFile + ext);
      const dst = path.join(snapDir, targetFile + ext);
      try {
        await fs.copyFile(src, dst);
      } catch {
        // -wal / -shm may not exist
      }
    }

    db = new DatabaseSync(path.join(snapDir, targetFile));
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name);
    if (!tables.includes('threads')) return null;

    const projectMap = new Map();
    if (tables.includes('projects')) {
      try {
        for (const p of db.prepare('SELECT id, name FROM projects').all()) {
          if (p.id && p.name) projectMap.set(p.id, String(p.name).trim());
        }
      } catch {}
    }

    const cols = db.prepare('PRAGMA table_info(threads)').all().map((c) => c.name);
    const has = (c) => cols.includes(c);

    const whereParts = [];
    if (has('archived')) whereParts.push('COALESCE(archived, 0) = 0');
    if (has('source')) whereParts.push(`(source IS NULL OR source NOT LIKE '{"subagent":%')`);
    if (has('attached_thread_parent_id')) whereParts.push('attached_thread_parent_id IS NULL');
    const whereClause = whereParts.length ? `WHERE ${whereParts.join(' AND ')}` : '';

    const orderExpr = has('recency_at_ms') && has('updated_at_ms')
      ? 'COALESCE(recency_at_ms, updated_at_ms, updated_at * 1000)'
      : has('updated_at_ms')
        ? 'COALESCE(updated_at_ms, updated_at * 1000)'
        : has('updated_at')
          ? 'updated_at'
          : 'rowid';

    const wantCols = [
      'id', 'name', 'title', 'preview', 'cwd', 'project_id', 'source', 'is_pinned',
      'created_at', 'updated_at', 'created_at_ms', 'updated_at_ms', 'recency_at_ms',
      'model', 'reasoning_effort', 'tokens_used', 'rollout_path', 'cli_version', 'model_provider'
    ].filter(has);

    const rows = db.prepare(`SELECT ${wantCols.join(', ')} FROM threads ${whereClause} ORDER BY ${orderExpr} DESC`).all();
    return { rows, projectMap, sqliteFile: targetFile };
  } catch {
    return null;
  } finally {
    try { db?.close(); } catch {}
    await fs.rm(snapDir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Load native Codex locally-generated thread titles from:
 * 1. WAL-safe snapshot of ~/.codex/state_*.sqlite  (authoritative `name`, `title`, `recency_at_ms`, `project_id`)
 * 2. ~/.codex/session_index.jsonl                  (user `/rename` titles)
 */
export async function loadCodexTitleIndex(codexHome = getCodexHome()) {
  const index = new Map();

  const snap = await readCodexSqliteSnapshot(codexHome);
  if (snap) {
    for (const r of snap.rows) {
      if (!r.id) continue;
      const cleanName = String(r.name || '').trim();
      const cleanTitle = String(r.title || '').trim();
      const cleanPreview = String(r.preview || '').trim();
      const recencyMs = Number(r.recency_at_ms || r.updated_at_ms || (r.updated_at ? r.updated_at * 1000 : 0)) || null;
      index.set(r.id, {
        title: cleanName || cleanTitle || cleanPreview || '',
        rawName: cleanName,
        rawTitle: cleanTitle,
        cwd: r.cwd || null,
        projectName: r.project_id ? (snap.projectMap.get(r.project_id) || null) : null,
        isPinned: Boolean(r.is_pinned),
        recencyAtMs: recencyMs,
        model: r.model || null,
        effort: r.reasoning_effort || null,
        rolloutPath: r.rollout_path || null,
        source: cleanName ? 'sqlite_name' : 'sqlite_title'
      });
    }
  }

  try {
    const raw = await fs.readFile(path.join(codexHome, 'session_index.jsonl'), 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        const obj = JSON.parse(line);
        const id = obj.id || obj.session_id || obj.thread_id;
        const name = (obj.thread_name || obj.title || obj.name || '').trim();
        if (id && name && name !== 'Guardian review') {
          const prev = index.get(id) || {};
          // SQLite `name` is updated live by Codex Desktop; fill from session_index if SQLite name is empty
          index.set(id, {
            ...prev,
            title: prev.rawName || name,
            updatedAt: obj.updated_at || prev.updatedAt || null,
            source: prev.rawName ? prev.source : 'session_index'
          });
        }
      } catch {}
    }
  } catch {
    // session_index.jsonl optional
  }

  return index;
}

/**
 * Clean noisy system wrappers & Codex file attachment headers (`# Files mentioned by the user: ... ## My request:`)
 * to extract crisp human prompt key excerpt + keyword tags.
 */
export function extractPromptKeyExcerpt(rawText) {
  if (!rawText || typeof rawText !== 'string') {
    return { headline: '', keyPhrases: [], cleaned: '' };
  }

  let working = rawText.replace(/\r\n/g, '\n');

  // Strip Codex Desktop attached-files preamble and keep the actual user request after "## My request:"
  if (/^\s*#\s*Files mentioned by the user:/i.test(working)) {
    const reqMatch = working.match(/^##\s*My request(?:\s+for\s+Codex)?:\s*\n([\s\S]*)$/im);
    if (reqMatch && reqMatch[1].trim()) {
      working = reqMatch[1].trim();
    }
  }

  // Remove injected XML context / system wrappers
  let cleaned = working
    .replace(/<(environment_context|permissions|INSTRUCTIONS|AGENTS|system-reminder|user_instructions|collaboration_mode|turn_aborted|subagent_notification)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/^#\s*AGENTS\.md[\s\S]*?(?=\n\n|$)/gim, ' ')
    .replace(/```[\s\S]*?```/g, ' [代码块] ')
    .trim();

  // If the entire user prompt was wrapped inside triple backticks, unwrap it instead of dropping the turn!
  if (!cleaned || /^\[代码块\]$/.test(cleaned)) {
    cleaned = working
      .replace(/<(environment_context|permissions|INSTRUCTIONS|AGENTS|system-reminder|user_instructions|collaboration_mode|turn_aborted|subagent_notification)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/```[a-zA-Z0-9_-]*\n?/g, ' ')
      .replace(/```/g, ' ')
      .trim();
  }

  // Pick meaningful non-empty lines
  const lines = cleaned
    .split('\n')
    .map((l) => l.replace(/^[\s>#*\-•]+/, '').trim())
    .filter((l) => l.length > 0 && !/^\[代码块\]$/.test(l));

  const joined = lines.join(' ').replace(/\s+/g, ' ').trim();

  // Build crisp headline (first 1-2 core sentences, max ~110 chars)
  let headline = joined;
  if (headline.length > 110) {
    const sentences = joined.split(/(?<=[。！？!?；;\n])\s*/).filter(Boolean);
    if (sentences.length > 1 && sentences[0].length >= 12) {
      headline = sentences[0];
      if (headline.length < 48 && sentences[1]) {
        headline = `${headline} ${sentences[1]}`;
      }
    }
    if (headline.length > 115) {
      headline = `${headline.slice(0, 112)}…`;
    }
  }

  // Extract up to 5 high-signal key phrases (URLs/paths, inline code, quoted phrases, tech terms, Chinese action clauses)
  const phrases = [];
  const pushPhrase = (p) => {
    const s = String(p || '').trim().replace(/^["'「『`【]+|["'」』`】]+$/g, '');
    if (s.length < 2 || s.length > 36) return;
    if (phrases.some((x) => x.toLowerCase() === s.toLowerCase())) return;
    phrases.push(s);
  };

  // 1. Inline code tokens (`...`)
  for (const m of cleaned.matchAll(/`([^`\n]{2,32})`/g)) {
    pushPhrase(m[1]);
    if (phrases.length >= 3) break;
  }
  // 2. Quoted Chinese/English phrases
  for (const m of joined.matchAll(/[「『“"【]([^」』”"】]{2,26})[」』”"】]/g)) {
    pushPhrase(m[1]);
    if (phrases.length >= 4) break;
  }
  // 3. URLs / file paths / project names
  for (const m of joined.matchAll(/(?:https?:\/\/[^\s/]+(?:\/[^\s?#]{1,22})?|[A-Za-z]:\\[^\s"'<>]{2,28}|[a-zA-Z0-9_-]+\.(?:mjs|js|ts|py|json|jsonl|tsx|vue|cs|exe|md|sql|css|html))/g)) {
    pushPhrase(m[0].replace(/^https?:\/\//, ''));
    if (phrases.length >= 4) break;
  }
  // 4. Short Chinese clause fragments split by punctuation
  if (phrases.length < 4) {
    const chunks = joined
      .split(/[，,。！？!?；;、\n]+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 4 && s.length <= 22);
    for (const c of chunks) {
      pushPhrase(c);
      if (phrases.length >= 4) break;
    }
  }

  return {
    headline: headline || '(无文本提示词)',
    keyPhrases: phrases.slice(0, 4),
    cleaned: joined
  };
}

async function collectJsonlFiles(dir, maxDepth = 5, depth = 0, out = []) {
  if (depth > maxDepth) return out;
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      await collectJsonlFiles(full, maxDepth, depth + 1, out);
    } else if (e.isFile() && e.name.endsWith('.jsonl')) {
      try {
        const st = await fs.stat(full);
        out.push({ path: full, name: e.name, mtimeMs: st.mtimeMs, size: st.size });
      } catch {}
    }
  }
  return out;
}

function extractTextFromContent(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (typeof part?.text === 'string') return part.text;
        if (typeof part?.input_text === 'string') return part.input_text;
        if (typeof part?.output_text === 'string') return part.output_text;
        return '';
      })
      .filter(Boolean)
      .join('\n');
  }
  return '';
}

function toMs(iso) {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : null;
}

const FRICTION_REGEX = /(不对|错了|还是报错|没修复|没有修复|没生效|还是不行|重新来|重来|理解错了|你漏了|降智|别偷懒|胡说|乱改|怎么又|依然报错|still failing|still broken|doesn't work|not working|wrong again|you missed|try again)/i;

function detectPromptFriction(text) {
  if (!text) return [];
  const hits = [];
  const re = new RegExp(FRICTION_REGEX.source, 'gi');
  for (const m of text.matchAll(re)) {
    const w = m[0].trim();
    if (w && !hits.includes(w)) hits.push(w);
    if (hits.length >= 3) break;
  }
  return hits;
}

/**
 * Parse a single Codex session JSONL file into a native-title project conversation record
 * with BOTH:
 * - Contiguous model sub-segments (auto-split ONLY when model switches mid-conversation)
 * - Turn-by-turn call timeline with timestamps, models, reasoning/context tokens, friction signals, and prompt key excerpts!
 */
export async function parseCodexSessionFile(filePath, { includeFullTurns = false, titleIndex = null } = {}) {
  const raw = await fs.readFile(filePath, 'utf8');
  const lines = raw.split(/\r?\n/).filter((l) => l.trim());
  const st = await fs.stat(filePath);

  let sessionId = path.basename(filePath, '.jsonl');
  const uuidMatch = sessionId.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i);
  if (uuidMatch) sessionId = uuidMatch[1];

  let startedAt = null;
  let updatedAt = st.mtime.toISOString();
  let cwd = null;
  let cliVersion = null;
  let provider = null;
  let sessionSource = null;
  let firstPromptTitle = '';
  let inlineThreadName = '';

  const modelsUsed = [];
  const effortsUsed = [];
  const modelTimeline = [];
  const rawSegments = [];
  const turns = [];
  const messages = [];

  let currentModel = null;
  let currentEffort = null;
  let userTurns = 0;
  let assistantTurns = 0;
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalReasoningTokens = 0;
  let prevInputTokens = 0;
  let prevOutputTokens = 0;
  let prevReasoningTokens = 0;
  let maxContextTokens = 0;
  let totalToolErrors = 0;
  let bestProbeCandidate = null;
  let pendingSwitchNote = null;

  const ensureSegment = (model, effort, ts, source) => {
    const m = model || currentModel || '未记录模型';
    const eff = effort || currentEffort || null;
    const prev = rawSegments[rawSegments.length - 1];

    if (!prev) {
      rawSegments.push({
        model: m,
        effort: eff,
        source,
        startTime: ts || startedAt,
        endTime: ts || startedAt,
        startTurn: Math.max(1, userTurns),
        endTurn: Math.max(1, userTurns),
        userTurns: 0,
        assistantTurns: 0,
        tokensDelta: 0,
        outputTokensDelta: 0,
        reasoningTokensDelta: 0,
        maxContextTokens: 0,
        frictionTurns: 0,
        toolErrors: 0,
        preview: '',
        keyPhrases: []
      });
    } else if (model && prev.model !== model) {
      if (prev.model === '未记录模型' && prev.userTurns === 0 && prev.assistantTurns === 0) {
        prev.model = model;
        prev.effort = eff;
      } else {
        pendingSwitchNote = { fromModel: prev.model, fromEffort: prev.effort, toModel: model, toEffort: eff, timestamp: ts };
        rawSegments.push({
          model,
          effort: eff,
          source,
          startTime: ts || prev.endTime || startedAt,
          endTime: ts || prev.endTime || startedAt,
          startTurn: Math.max(1, userTurns + (prev.userTurns > 0 ? 1 : 0)),
          endTurn: Math.max(1, userTurns + (prev.userTurns > 0 ? 1 : 0)),
          userTurns: 0,
          assistantTurns: 0,
          tokensDelta: 0,
          outputTokensDelta: 0,
          reasoningTokensDelta: 0,
          maxContextTokens: 0,
          frictionTurns: 0,
          toolErrors: 0,
          preview: '',
          keyPhrases: []
        });
      }
    } else if (eff && !prev.effort) {
      prev.effort = eff;
    }

    const active = rawSegments[rawSegments.length - 1];
    if (ts) {
      if (!active.startTime) active.startTime = ts;
      active.endTime = ts;
    }
    return active;
  };

  const recordModel = (m, effort, ts, source) => {
    if (!m || typeof m !== 'string') return;
    currentModel = m;
    if (effort) currentEffort = effort;
    if (!modelsUsed.includes(m)) modelsUsed.push(m);
    if (effort && !effortsUsed.includes(effort)) effortsUsed.push(effort);
    const prev = modelTimeline[modelTimeline.length - 1];
    if (!prev || prev.model !== m || prev.effort !== (effort || null)) {
      modelTimeline.push({
        model: m,
        effort: effort || null,
        timestamp: ts || null,
        turn: Math.max(1, userTurns),
        source
      });
    }
    ensureSegment(m, effort, ts, source);
  };

  const pushUserTurn = (text, ts) => {
    const excerpt = extractPromptKeyExcerpt(text);
    if (!excerpt.cleaned) return;

    const seg = ensureSegment(currentModel, currentEffort, ts, 'message');
    userTurns += 1;
    seg.userTurns += 1;
    if (seg.userTurns === 1) seg.startTurn = userTurns;
    seg.endTurn = userTurns;
    if (!seg.preview) seg.preview = excerpt.headline;
    for (const kp of excerpt.keyPhrases) {
      if (seg.keyPhrases.length < 6 && !seg.keyPhrases.includes(kp)) seg.keyPhrases.push(kp);
    }
    if (!firstPromptTitle) firstPromptTitle = excerpt.headline;

    const frictionHits = userTurns > 1 ? detectPromptFriction(excerpt.cleaned) : [];
    if (frictionHits.length) seg.frictionTurns += 1;

    turns.push({
      turnIndex: userTurns,
      segmentIndex: rawSegments.length,
      timestamp: ts || startedAt || updatedAt,
      model: seg.model,
      effort: seg.effort || currentEffort || null,
      promptExcerpt: excerpt.headline,
      keyPhrases: excerpt.keyPhrases,
      promptFull: includeFullTurns ? text.slice(0, 8000) : excerpt.headline,
      replyExcerpt: '',
      replyFull: '',
      tokensDelta: 0,
      outputTokensDelta: 0,
      reasoningTokensDelta: 0,
      contextTokens: maxContextTokens,
      frictionHits,
      toolErrors: 0,
      switchedBeforeTurn: pendingSwitchNote
    });
    pendingSwitchNote = null;
  };

  const attachAssistantReply = (text, ts) => {
    const seg = ensureSegment(currentModel, currentEffort, ts, 'message');
    assistantTurns += 1;
    seg.assistantTurns += 1;
    seg.endTurn = Math.max(seg.endTurn, userTurns || 1);

    const nums = parseNumbers(text);
    if (nums.length >= 80 && (!bestProbeCandidate || nums.length > bestProbeCandidate.parsedCount)) {
      bestProbeCandidate = { parsedCount: nums.length, text, timestamp: ts };
    }

    const lastTurn = turns[turns.length - 1];
    if (lastTurn) {
      const compact = text.replace(/```[\s\S]*?```/g, ' [代码块] ').replace(/\s+/g, ' ').trim();
      lastTurn.replyExcerpt = compact.length > 150 ? `${compact.slice(0, 148)}…` : compact;
      if (includeFullTurns) lastTurn.replyFull = text.slice(0, 8000);
      lastTurn.replyTimestamp = ts || lastTurn.timestamp;
    }
  };

  let sawResponseUserMessage = false;

  for (const line of lines) {
    let obj;
    try { obj = JSON.parse(line); } catch { continue; }
    const ts = obj.timestamp || obj.created_at || null;
    if (ts && !startedAt) startedAt = ts;
    if (ts) updatedAt = ts;

    const payload = obj.payload && typeof obj.payload === 'object' ? obj.payload : obj;

    if (obj.type === 'session_meta') {
      if (payload.id) sessionId = payload.id;
      if (payload.cwd) cwd = payload.cwd;
      if (payload.cli_version) cliVersion = payload.cli_version;
      if (payload.model_provider) provider = payload.model_provider;
      if (payload.source) sessionSource = payload.source;
      if (payload.thread_name || payload.title) inlineThreadName = String(payload.thread_name || payload.title).trim();
      if (payload.model) recordModel(payload.model, payload.effort || payload.reasoning_effort, ts, 'session_meta');
    } else if (obj.type === 'turn_context') {
      if (payload.cwd && !cwd) cwd = payload.cwd;
      const m = payload.model || payload.collaboration_mode?.settings?.model;
      const eff = payload.effort || payload.reasoning_effort || payload.collaboration_mode?.settings?.reasoning_effort;
      if (m) recordModel(m, eff, ts, 'turn_context');
    } else if (obj.type === 'response_item') {
      if (payload.model) recordModel(payload.model, null, ts, 'response_item');
      if (payload.type === 'function_call_output' || payload.type === 'custom_tool_call_output') {
        const outStr = typeof payload.output === 'string' ? payload.output : JSON.stringify(payload.output || '');
        if (/exit code:\s*[1-9]|"exit_code":\s*[1-9]|traceback|error:/i.test(outStr)) {
          totalToolErrors += 1;
          const seg = rawSegments[rawSegments.length - 1];
          if (seg) seg.toolErrors += 1;
          if (turns.length) turns[turns.length - 1].toolErrors += 1;
        }
      }
      if (payload.type === 'message' && (payload.role === 'user' || payload.role === 'assistant')) {
        const text = extractTextFromContent(payload.content).trim();
        if (!text) continue;
        if (payload.role === 'user') {
          const exCheck = extractPromptKeyExcerpt(text);
          if (!exCheck.cleaned) continue;
          sawResponseUserMessage = true;
          pushUserTurn(text, ts);
        } else {
          attachAssistantReply(text, ts);
        }
        if (includeFullTurns) {
          messages.push({
            role: payload.role,
            timestamp: ts,
            model: currentModel,
            effort: currentEffort,
            text: text.slice(0, 10000),
            length: text.length
          });
        }
      }
    } else if (obj.type === 'event_msg') {
      const evType = payload.type;
      if (evType === 'thread_name' && typeof payload.name === 'string') {
        inlineThreadName = payload.name.trim();
      }
      if (evType === 'user_message' && typeof payload.message === 'string' && !sawResponseUserMessage) {
        const t = payload.message.trim();
        if (t) pushUserTurn(t, ts);
      }
      if (evType === 'agent_message' && typeof payload.message === 'string' && !sawResponseUserMessage) {
        const t = payload.message.trim();
        if (t) attachAssistantReply(t, ts);
      }
      if (evType === 'token_count' && payload.info?.total_token_usage) {
        const u = payload.info.total_token_usage;
        const lastU = payload.info?.last_token_usage || {};
        const curIn = Math.max(totalInputTokens, Number(u.input_tokens || 0));
        const curOut = Math.max(totalOutputTokens, Number(u.output_tokens || 0));
        const curReas = Math.max(totalReasoningTokens, Number(u.reasoning_output_tokens || u.reasoning_tokens || 0));
        const ctxNow = Number(lastU.input_tokens || u.input_tokens || 0);
        maxContextTokens = Math.max(maxContextTokens, ctxNow);

        const dIn = Math.max(0, curIn - prevInputTokens);
        const dOut = Math.max(0, curOut - prevOutputTokens);
        const dReas = Math.max(0, curReas - prevReasoningTokens);
        const delta = dIn + dOut;

        totalInputTokens = curIn; totalOutputTokens = curOut; totalReasoningTokens = curReas;
        prevInputTokens = curIn; prevOutputTokens = curOut; prevReasoningTokens = curReas;

        if (delta > 0 || dReas > 0) {
          const seg = ensureSegment(currentModel, currentEffort, ts, 'token_count');
          seg.tokensDelta += delta;
          seg.outputTokensDelta += dOut;
          seg.reasoningTokensDelta += dReas;
          seg.maxContextTokens = Math.max(seg.maxContextTokens || 0, ctxNow);
          if (turns.length) {
            const lt = turns[turns.length - 1];
            lt.tokensDelta += delta;
            lt.outputTokensDelta += dOut;
            lt.reasoningTokensDelta += dReas;
            lt.contextTokens = Math.max(lt.contextTokens || 0, ctxNow);
          }
        }
      }
      if (payload.model) recordModel(payload.model, payload.effort || payload.reasoning_effort, ts, 'event_msg');
    } else if (obj.model) {
      recordModel(obj.model, obj.effort || obj.reasoning_effort, ts, obj.type || 'event');
    }
  }

  // Resolve exact native Codex display title & recency!
  const indexed = titleIndex?.get(sessionId);
  const nativeTitle =
    indexed?.title ||
    inlineThreadName ||
    firstPromptTitle ||
    path.basename(filePath, '.jsonl');
  if (!cwd && indexed?.cwd) cwd = indexed.cwd;
  const isSubagent = Boolean(
    sessionSource &&
    ((typeof sessionSource === 'object' && sessionSource.subagent) ||
      (typeof sessionSource === 'string' && sessionSource.includes('"subagent"')))
  );
  const recencyAtMs = indexed?.recencyAtMs || Date.parse(updatedAt) || st.mtimeMs;
  if (indexed?.recencyAtMs) {
    updatedAt = new Date(indexed.recencyAtMs).toISOString();
  }

  const fallbackStart = startedAt || st.birthtime.toISOString();
  const nonEmptySegs = rawSegments.filter((s) => s.userTurns > 0 || s.assistantTurns > 0 || rawSegments.length === 1);
  const finalRaw = nonEmptySegs.length ? nonEmptySegs : [{
    model: modelsUsed[0] || '未记录模型',
    effort: effortsUsed[0] || null,
    source: 'session',
    startTime: fallbackStart,
    endTime: updatedAt,
    startTurn: 1,
    endTurn: Math.max(1, userTurns),
    userTurns: Math.max(1, userTurns),
    assistantTurns,
    tokensDelta: totalInputTokens + totalOutputTokens,
    preview: nativeTitle,
    keyPhrases: []
  }];

  // Remap segmentIndex on turns after pruning any empty segments
  const rawToFinalIdx = new Map();
  finalRaw.forEach((s, idx) => rawToFinalIdx.set(s, idx + 1));
  const rawIdxToFinal = new Map();
  rawSegments.forEach((s, idx) => {
    if (rawToFinalIdx.has(s)) rawIdxToFinal.set(idx + 1, rawToFinalIdx.get(s));
  });
  for (const t of turns) {
    t.segmentIndex = rawIdxToFinal.get(t.segmentIndex) || Math.min(t.segmentIndex, finalRaw.length);
  }

  const totalWeight = finalRaw.reduce((sum, s) => sum + Math.max(1, s.userTurns), 0) || 1;
  const segments = finalRaw.map((s, idx) => {
    const w = Math.max(1, s.userTurns);
    const sMs = toMs(s.startTime);
    const eMs = toMs(s.endTime);
    return {
      segmentIndex: idx + 1,
      model: s.model,
      effort: s.effort || null,
      startTime: s.startTime || fallbackStart,
      endTime: s.endTime || updatedAt,
      durationMs: sMs && eMs && eMs >= sMs ? eMs - sMs : 0,
      startTurn: s.startTurn || 1,
      endTurn: Math.max(s.startTurn || 1, s.endTurn || 1),
      userTurns: s.userTurns,
      assistantTurns: s.assistantTurns,
      tokens: s.tokensDelta,
      outputTokens: s.outputTokensDelta || 0,
      reasoningTokens: s.reasoningTokensDelta || 0,
      maxContextTokens: s.maxContextTokens || 0,
      frictionTurns: s.frictionTurns || 0,
      toolErrors: s.toolErrors || 0,
      sharePct: Math.round((w / totalWeight) * 1000) / 10,
      preview: s.preview || '',
      keyPhrases: s.keyPhrases || []
    };
  });

  const switchedMidSession = segments.length > 1 || modelsUsed.length > 1;
  const workspaceName = indexed?.projectName || (cwd ? path.basename(cwd.replace(/[\\/]+$/, '')) || cwd : '默认工作区');

  return {
    id: Buffer.from(filePath, 'utf8').toString('base64url'),
    sessionId,
    fileName: path.basename(filePath),
    filePath,
    startedAt: fallbackStart,
    updatedAt,
    recencyAtMs,
    isPinned: Boolean(indexed?.isPinned),
    isSubagent,
    sizeBytes: st.size,
    cwd,
    workspaceName,
    projectName: workspaceName,
    cliVersion,
    provider,
    title: nativeTitle,
    titleSource: indexed?.title ? indexed.source : inlineThreadName ? 'inline' : 'first_prompt',
    primaryModel: modelsUsed[modelsUsed.length - 1] || modelsUsed[0] || indexed?.model || null,
    modelsUsed,
    effortsUsed,
    modelTimeline,
    segments,
    turns: includeFullTurns ? turns : turns.map((t) => ({
      turnIndex: t.turnIndex,
      segmentIndex: t.segmentIndex,
      timestamp: t.timestamp,
      model: t.model,
      effort: t.effort,
      promptExcerpt: t.promptExcerpt,
      keyPhrases: t.keyPhrases,
      replyExcerpt: t.replyExcerpt,
      tokensDelta: t.tokensDelta,
      outputTokensDelta: t.outputTokensDelta,
      reasoningTokensDelta: t.reasoningTokensDelta,
      contextTokens: t.contextTokens,
      frictionHits: t.frictionHits,
      toolErrors: t.toolErrors,
      switchedBeforeTurn: t.switchedBeforeTurn
    })),
    switchedMidSession,
    userTurns,
    assistantTurns,
    maxContextTokens,
    totalToolErrors,
    usage: {
      inputTokens: totalInputTokens,
      outputTokens: totalOutputTokens,
      reasoningTokens: totalReasoningTokens
    },
    hasFingerprintSequence: Boolean(bestProbeCandidate),
    probeParsedCount: bestProbeCandidate?.parsedCount || 0,
    ...(includeFullTurns ? { messages, bestProbeText: bestProbeCandidate?.text || null } : {})
  };
}

/**
 * List local Codex threads in 100% EXACT parity with Codex Desktop's sidebar:
 * - When reading the standard Codex home and state_*.sqlite exists:
 *   Reads the EXACT non-archived, non-subagent, non-attached threads ordered by recency_at_ms DESC!
 * - Falls back cleanly to scanning sessions/*.jsonl (filtering out subagent/guardian files)
 *   when using a custom directory or when state_*.sqlite is absent.
 */
export async function listCodexSessions({ customDir = '', limit = 120 } = {}) {
  const codexHome = getCodexHome();
  const baseDir = customDir ? path.resolve(customDir) : path.join(codexHome, 'sessions');
  const titleIndex = await loadCodexTitleIndex(customDir ? path.dirname(baseDir) : codexHome);

  // Authoritative path: exact visible thread list from Codex's state_*.sqlite!
  if (!customDir) {
    const snap = await readCodexSqliteSnapshot(codexHome);
    if (snap && snap.rows.length > 0) {
      const sessions = [];
      const selected = snap.rows.slice(0, Math.min(limit, 180));
      for (const r of selected) {
        const rollout = r.rollout_path;
        if (rollout) {
          try {
            await fs.access(rollout);
            const parsed = await parseCodexSessionFile(rollout, { includeFullTurns: false, titleIndex });
            // Guarantee exact Codex display name & recency order from SQLite
            const idxInfo = titleIndex.get(r.id);
            if (idxInfo?.title) parsed.title = idxInfo.title;
            if (idxInfo?.recencyAtMs) {
              parsed.recencyAtMs = idxInfo.recencyAtMs;
              parsed.updatedAt = new Date(idxInfo.recencyAtMs).toISOString();
            }
            if (idxInfo?.projectName) {
              parsed.workspaceName = idxInfo.projectName;
              parsed.projectName = idxInfo.projectName;
            }
            if (!parsed.primaryModel && r.model) parsed.primaryModel = r.model;
            sessions.push(parsed);
            continue;
          } catch {
            // Fall through to metadata-only record if rollout file was moved/pruned
          }
        }
        const recMs = Number(r.recency_at_ms || r.updated_at_ms || (r.updated_at ? r.updated_at * 1000 : Date.now()));
        const createdMs = Number(r.created_at_ms || (r.created_at ? r.created_at * 1000 : recMs));
        const cleanName = String(r.name || '').trim() || String(r.title || '').trim() || String(r.preview || '').trim() || r.id;
        const wsName = (r.project_id && snap.projectMap.get(r.project_id)) || (r.cwd ? path.basename(r.cwd.replace(/[\\/]+$/, '')) : '默认工作区');
        sessions.push({
          id: Buffer.from(rollout || r.id, 'utf8').toString('base64url'),
          sessionId: r.id,
          fileName: rollout ? path.basename(rollout) : `${r.id}.jsonl`,
          filePath: rollout || '',
          startedAt: new Date(createdMs).toISOString(),
          updatedAt: new Date(recMs).toISOString(),
          recencyAtMs: recMs,
          isPinned: Boolean(r.is_pinned),
          isSubagent: false,
          sizeBytes: 0,
          cwd: r.cwd || null,
          workspaceName: wsName,
          projectName: wsName,
          cliVersion: r.cli_version || null,
          provider: r.model_provider || null,
          title: cleanName,
          titleSource: r.name ? 'sqlite_name' : 'sqlite_title',
          primaryModel: r.model || null,
          modelsUsed: r.model ? [r.model] : [],
          effortsUsed: r.reasoning_effort ? [r.reasoning_effort] : [],
          modelTimeline: [],
          segments: [{
            segmentIndex: 1,
            model: r.model || '未记录模型',
            effort: r.reasoning_effort || null,
            startTime: new Date(createdMs).toISOString(),
            endTime: new Date(recMs).toISOString(),
            durationMs: Math.max(0, recMs - createdMs),
            startTurn: 1,
            endTurn: 1,
            userTurns: 1,
            assistantTurns: 0,
            tokens: Number(r.tokens_used || 0),
            outputTokens: 0,
            reasoningTokens: 0,
            maxContextTokens: 0,
            frictionTurns: 0,
            toolErrors: 0,
            sharePct: 100,
            preview: cleanName,
            keyPhrases: []
          }],
          turns: [],
          switchedMidSession: false,
          userTurns: 1,
          assistantTurns: 0,
          maxContextTokens: 0,
          totalToolErrors: 0,
          usage: { inputTokens: Number(r.tokens_used || 0), outputTokens: 0, reasoningTokens: 0 },
          hasFingerprintSequence: false,
          probeParsedCount: 0
        });
      }
      return {
        sessionsDir: baseDir,
        syncSource: snap.sqliteFile,
        totalFiles: snap.rows.length,
        titleIndexCount: titleIndex.size,
        sessions
      };
    }
  }

  // Fallback path: scan JSONL directory directly, skipping internal subagent & Guardian review threads
  const files = await collectJsonlFiles(baseDir);
  files.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const selected = files.slice(0, Math.min(limit, 180));
  const sessions = [];
  for (const f of selected) {
    try {
      const parsed = await parseCodexSessionFile(f.path, { includeFullTurns: false, titleIndex });
      if (parsed.isSubagent || parsed.title === 'Guardian review') continue;
      sessions.push(parsed);
    } catch {
      // skip unreadable files
    }
  }
  return {
    sessionsDir: baseDir,
    syncSource: 'sessions-scan',
    totalFiles: files.length,
    titleIndexCount: titleIndex.size,
    sessions
  };
}

export async function listCodexDescriptors({ customDir = '', limit = 150 } = {}) {
  const codexHome = getCodexHome();
  const baseDir = customDir ? path.resolve(customDir) : path.join(codexHome, 'sessions');
  const titleIndex = await loadCodexTitleIndex(customDir ? path.dirname(baseDir) : codexHome);

  if (!customDir) {
    const snap = await readCodexSqliteSnapshot(codexHome);
    if (snap && snap.rows.length > 0) {
      const descriptors = [];
      for (const r of snap.rows.slice(0, Math.min(limit, 180))) {
        const rollout = r.rollout_path || '';
        const idxInfo = titleIndex.get(r.id);
        const recMs = Number(idxInfo?.recencyAtMs || r.recency_at_ms || r.updated_at_ms || (r.updated_at ? r.updated_at * 1000 : Date.now()));
        const cleanTitle = idxInfo?.title || String(r.name || '').trim() || String(r.title || '').trim() || String(r.preview || '').trim() || r.id;
        let mtimeMs = recMs;
        let size = Number(r.tokens_used || 0);
        let hasFile = false;
        if (rollout) {
          try {
            const st = await fs.stat(rollout);
            mtimeMs = Math.round(st.mtimeMs);
            size = st.size;
            hasFile = true;
          } catch {}
        }
        const convId = Buffer.from(rollout || r.id, 'utf8').toString('base64url');
        descriptors.push({
          convId,
          sessionId: r.id,
          title: cleanTitle,
          recencyAtMs: recMs,
          sourcePath: rollout,
          sourceMtimeMs: Math.round(mtimeMs),
          sourceSize: size,
          meta: { hasFile, row: r, snap, titleIndex }
        });
      }
      return { available: true, detectedPath: codexHome, descriptors };
    }
  }

  // Fallback path: scan JSONL directory directly
  try { await fs.access(baseDir); } catch {
    return { available: false, detectedPath: baseDir, descriptors: [] };
  }
  const files = await collectJsonlFiles(baseDir);
  files.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const descriptors = files.slice(0, Math.min(limit, 180)).map((f) => ({
    convId: Buffer.from(f.path, 'utf8').toString('base64url'),
    sessionId: path.basename(f.path, '.jsonl'),
    title: '',
    recencyAtMs: 0,
    sourcePath: f.path,
    sourceMtimeMs: Math.round(f.mtimeMs),
    sourceSize: f.size || 0,
    meta: { hasFile: true, row: null, snap: null, titleIndex }
  }));
  return { available: descriptors.length > 0, detectedPath: baseDir, descriptors };
}

export async function parseCodexDescriptor(desc, includeFullTurns = false) {
  const { hasFile, row: r, snap, titleIndex } = desc.meta || {};
  if (hasFile && desc.sourcePath) {
    try {
      const parsed = await parseCodexSessionFile(desc.sourcePath, { includeFullTurns, titleIndex });
      if (!r && (parsed.isSubagent || parsed.title === 'Guardian review')) return null;
      if (r) {
        const idxInfo = titleIndex?.get(r.id);
        if (idxInfo?.title) parsed.title = idxInfo.title;
        if (idxInfo?.recencyAtMs) {
          parsed.recencyAtMs = idxInfo.recencyAtMs;
          parsed.updatedAt = new Date(idxInfo.recencyAtMs).toISOString();
        }
        if (idxInfo?.projectName) {
          parsed.workspaceName = idxInfo.projectName;
          parsed.projectName = idxInfo.projectName;
        }
        if (!parsed.primaryModel && r.model) parsed.primaryModel = r.model;
      }
      return parsed;
    } catch {
      if (!r) return null;
    }
  }
  if (!r) return null;
  const recMs = Number(r.recency_at_ms || r.updated_at_ms || (r.updated_at ? r.updated_at * 1000 : Date.now()));
  const createdMs = Number(r.created_at_ms || (r.created_at ? r.created_at * 1000 : recMs));
  const cleanName = String(r.name || '').trim() || String(r.title || '').trim() || String(r.preview || '').trim() || r.id;
  const wsName = (r.project_id && snap?.projectMap?.get(r.project_id)) || (r.cwd ? path.basename(r.cwd.replace(/[\\/]+$/, '')) : '默认工作区');
  return {
    id: desc.convId,
    sessionId: r.id,
    fileName: desc.sourcePath ? path.basename(desc.sourcePath) : `${r.id}.jsonl`,
    filePath: desc.sourcePath || '',
    startedAt: new Date(createdMs).toISOString(),
    updatedAt: new Date(recMs).toISOString(),
    recencyAtMs: recMs,
    isPinned: Boolean(r.is_pinned),
    isSubagent: false,
    sizeBytes: 0,
    cwd: r.cwd || null,
    workspaceName: wsName,
    projectName: wsName,
    cliVersion: r.cli_version || null,
    provider: r.model_provider || null,
    title: cleanName,
    titleSource: r.name ? 'sqlite_name' : 'sqlite_title',
    primaryModel: r.model || null,
    modelsUsed: r.model ? [r.model] : [],
    effortsUsed: r.reasoning_effort ? [r.reasoning_effort] : [],
    modelTimeline: [],
    segments: [{
      segmentIndex: 1,
      model: r.model || '未记录模型',
      effort: r.reasoning_effort || null,
      startTime: new Date(createdMs).toISOString(),
      endTime: new Date(recMs).toISOString(),
      durationMs: Math.max(0, recMs - createdMs),
      startTurn: 1,
      endTurn: 1,
      userTurns: 1,
      assistantTurns: 0,
      tokens: Number(r.tokens_used || 0),
      outputTokens: 0,
      reasoningTokens: 0,
      maxContextTokens: 0,
      frictionTurns: 0,
      toolErrors: 0,
      sharePct: 100,
      preview: cleanName,
      keyPhrases: []
    }],
    turns: [],
    switchedMidSession: false,
    userTurns: 1,
    assistantTurns: 0,
    maxContextTokens: 0,
    totalToolErrors: 0,
    usage: { inputTokens: Number(r.tokens_used || 0), outputTokens: 0, reasoningTokens: 0 },
    hasFingerprintSequence: false,
    probeParsedCount: 0
  };
}

export async function getCodexSessionDetail(encodedId) {
  const filePath = Buffer.from(encodedId, 'base64url').toString('utf8');
  const titleIndex = await loadCodexTitleIndex(getCodexHome());
  return parseCodexSessionFile(filePath, { includeFullTurns: true, titleIndex });
}
