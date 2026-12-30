import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const USER_FRICTION_PATTERNS = [
  { label: '不对/错了', re: /(?:不对|错了|搞错了|不是这样|理解错了|答非所问)/i },
  { label: '还是报错', re: /(?:还是报错|依然报错|仍然失败|还是不行|没生效|没解决|还是有问题)/i },
  { label: '重新来', re: /(?:重新来|重做|重改|再仔细看|重新排查|重新检查)/i },
  { label: '遗漏要求', re: /(?:你漏了|漏掉了|没按要求|忘了改|没改完|少了一个)/i },
  { label: '不要乱改', re: /(?:不要乱改|别乱动|别删|别改这个)/i },
  { label: 'English fix', re: /\b(?:still broken|wrong again|not working|you missed|try again|still failing)\b/i }
];

const KEYWORD_STOPWORDS = new Set([
  '的', '了', '在', '是', '我', '有', '和', '就', '不', '人', '都', '一', '一个', '上', '也', '很', '到', '说', '要', '去',
  '你', '会', '着', '没有', '看', '好', '自己', '这', '那', '里', '为', '与', '对', '把', '让', '给', '请', '帮我', '一下',
  '可以', '这个', '那个', '怎么', '什么', '目前', '当前', '现在', '需要', '进行', '以及', '或者', '如果', '已经', '我们',
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'have', 'are', 'was', 'were', 'will', 'can', 'not', 'you', 'your',
  'please', 'help', 'make', 'need', 'want', 'into', 'about', 'just', 'then', 'than', 'also', 'when', 'what', 'how'
]);

export function resolveAntigravityHome(customDir) {
  if (customDir && String(customDir).trim()) return String(customDir).trim();
  if (process.env.ANTIGRAVITY_HOME) return process.env.ANTIGRAVITY_HOME;
  return path.join(os.homedir(), '.gemini', 'antigravity');
}

function parseAgyTimestamp(raw) {
  if (!raw) return null;
  let s = String(raw).trim();
  if (!s || s.startsWith('0001-01-01')) return null;
  // Convert "2026-12-29 13:54:50.2730672+00:00" -> ISO-friendly
  s = s.replace(' ', 'T').replace(/(\.\d{3})\d+/, '$1');
  const ms = Date.parse(s);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

function parseWorkspaceUris(rawUris) {
  if (!rawUris) return { cwd: '', workspaceName: 'Antigravity' };
  try {
    const arr = JSON.parse(rawUris);
    if (Array.isArray(arr) && arr.length) {
      let uri = String(arr[0] || '');
      if (uri.startsWith('file:///')) {
        uri = decodeURIComponent(uri.slice('file:///'.length)).replace(/\//g, '\\');
        if (/^[a-z]:\\/i.test(uri)) uri = uri[0].toUpperCase() + uri.slice(1);
      }
      const name = path.basename(uri.replace(/[\\/]+$/, '')) || 'Antigravity';
      return { cwd: uri, workspaceName: name };
    }
  } catch {}
  return { cwd: '', workspaceName: 'Antigravity' };
}

function splitAgyModelAndEffort(rawModel) {
  const s = String(rawModel || '').trim();
  if (!s) return { model: '未记录模型', effort: 'default' };
  const m = s.match(/^(.+?)-(xhigh|high|medium|low)$/i);
  if (m) {
    return { model: m[1], effort: m[2].toLowerCase() };
  }
  return { model: s, effort: 'default' };
}

function extractAgyUserPrompt(rawContent) {
  const text = String(rawContent || '').trim();
  if (!text) return '';
  const reqMatch = text.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i);
  let cleaned = reqMatch ? reqMatch[1].trim() : text;
  cleaned = cleaned
    .replace(/<CONTEXT_SUMMARY>[\s\S]*?<\/CONTEXT_SUMMARY>/gi, ' ')
    .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, ' ')
    .replace(/<SYSTEM_MESSAGE>[\s\S]*?<\/SYSTEM_MESSAGE>/gi, ' ')
    .replace(/```[\s\S]*?```/g, (m) => {
      const inner = m.replace(/^```[^\n]*\n?/, '').replace(/```$/, '').trim();
      return inner.length <= 160 ? ` ${inner} ` : ' ';
    })
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned;
}

function extractKeyPhrases(text, maxCount = 3) {
  const clean = String(text || '').trim();
  if (!clean) return [];
  const phrases = [];
  const seen = new Set();

  const backtickMatches = clean.match(/`([^`]{2,32})`/g) || [];
  for (const m of backtickMatches) {
    const token = m.slice(1, -1).trim();
    if (token && !seen.has(token.toLowerCase())) {
      seen.add(token.toLowerCase());
      phrases.push(token);
      if (phrases.length >= maxCount) return phrases;
    }
  }

  const tokens = clean.match(/[\u4e00-\u9fa5]{2,8}|[A-Za-z][A-Za-z0-9._-]{2,24}/g) || [];
  for (const tok of tokens) {
    const low = tok.toLowerCase();
    if (KEYWORD_STOPWORDS.has(low) || seen.has(low)) continue;
    if (/^\d+$/.test(tok)) continue;
    seen.add(low);
    phrases.push(tok);
    if (phrases.length >= maxCount) break;
  }
  return phrases;
}

function detectUserFriction(text) {
  const clean = String(text || '').trim();
  if (!clean || clean.length > 900) return [];
  const hits = [];
  for (const p of USER_FRICTION_PATTERNS) {
    if (p.re.test(clean)) hits.push(p.label);
  }
  return hits;
}

function extractExcerpt(text, maxLen = 120) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  if (s.length <= maxLen) return s;
  return `${s.slice(0, maxLen - 1)}…`;
}

async function queryAgySummariesDb(agyHome) {
  const dbPath = path.join(agyHome, 'conversation_summaries.db');
  try { await fs.access(dbPath); } catch { return { rows: [], ftsMap: new Map() }; }

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'md-agy-db-'));
  let db = null;
  try {
    for (const suffix of ['', '-wal', '-shm']) {
      try { await fs.copyFile(dbPath + suffix, path.join(tmpDir, 'db.sqlite' + suffix)); } catch {}
    }
    db = new DatabaseSync(path.join(tmpDir, 'db.sqlite'));
    const rows = db.prepare(`
      SELECT
        s.conversation_id,
        s.title,
        s.preview,
        s.step_count,
        s.last_modified_time,
        s.last_user_input_time,
        s.workspace_uris,
        s.project_id,
        s.status,
        s.parent_conversation_id,
        s.nesting_depth,
        COALESCE(s.killed, 0) AS killed,
        COALESCE((SELECT MAX(archived) FROM conversations_fts f WHERE f.conversation_id = s.conversation_id), 0) AS archived
      FROM conversation_summaries s
      WHERE COALESCE(s.nesting_depth, 0) = 0
        AND (s.parent_conversation_id IS NULL OR s.parent_conversation_id = '')
        AND COALESCE(s.step_count, 0) > 0
        AND COALESCE(s.killed, 0) = 0
      ORDER BY s.last_modified_time DESC
    `).all();

    const visibleRows = rows.filter((r) => Number(r.archived || 0) === 0);

    // Grab FTS fallback snippets for any conversation missing transcript.jsonl
    const ftsMap = new Map();
    try {
      const ftsRows = db.prepare(`
        SELECT conversation_id, chunk_index, user_body, agent_body
        FROM conversations_fts
        ORDER BY chunk_index ASC
      `).all();
      for (const fr of ftsRows) {
        if (!ftsMap.has(fr.conversation_id)) ftsMap.set(fr.conversation_id, []);
        ftsMap.get(fr.conversation_id).push(fr);
      }
    } catch {}

    return { rows: visibleRows, ftsMap };
  } catch {
    return { rows: [], ftsMap: new Map() };
  } finally {
    try { db?.close(); } catch {}
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

async function parseAgyTranscript(trPath, meta, ftsChunks = [], includeFullText = false) {
  let raw = '';
  try {
    raw = await fs.readFile(trPath, 'utf8');
  } catch {
    raw = '';
  }

  const turns = [];
  let currentTurn = null;
  let startedAt = null;
  let updatedAt = parseAgyTimestamp(meta.last_modified_time);
  let totalInput = 0;
  let totalOutput = 0;
  let totalReasoning = 0;
  let maxContextTokens = 0;
  let totalToolErrors = 0;

  if (raw) {
    const lines = raw.split(/\r?\n/);
    for (const line of lines) {
      if (!line || line[0] !== '{') continue;
      let obj;
      try { obj = JSON.parse(line); } catch { continue; }
      const ts = obj.created_at || null;
      if (ts && !startedAt) startedAt = ts;
      if (ts) updatedAt = ts;

      if (obj.type === 'USER_INPUT' && obj.source === 'USER_EXPLICIT') {
        const promptClean = extractAgyUserPrompt(obj.content);
        if (!promptClean) continue;
        currentTurn = {
          turnIndex: turns.length + 1,
          timestamp: ts || updatedAt || new Date().toISOString(),
          model: '未记录模型',
          effort: 'default',
          promptExcerpt: extractExcerpt(promptClean, 130),
          keyPhrases: extractKeyPhrases(promptClean, 3),
          promptFull: includeFullText ? promptClean.slice(0, 4000) : undefined,
          replyExcerpt: '',
          replyFull: includeFullText ? '' : undefined,
          tokensDelta: 0,
          outputTokensDelta: 0,
          reasoningTokensDelta: 0,
          contextTokens: 0,
          frictionHits: detectUserFriction(promptClean),
          toolErrors: 0,
          switchedBeforeTurn: null,
          _thinkingChars: 0,
          _replyChars: 0
        };
        turns.push(currentTurn);
      } else if (obj.type === 'PLANNER_RESPONSE') {
        const { model, effort } = splitAgyModelAndEffort(obj.model);
        const inp = Number(obj.input_tokens || 0);
        const cacheRead = Number(obj.cache_read_tokens || 0);
        const out = Number(obj.output_tokens || 0);
        const ctxNow = inp + cacheRead;
        const thinkingText = typeof obj.thinking === 'string' ? obj.thinking : '';
        const contentText = typeof obj.content === 'string' ? obj.content : '';

        totalInput += inp;
        totalOutput += out;
        if (ctxNow > maxContextTokens) maxContextTokens = ctxNow;

        if (!currentTurn) {
          // Conversation resumed after compaction without USER_INPUT at line 0
          currentTurn = {
            turnIndex: turns.length + 1,
            timestamp: ts || updatedAt || new Date().toISOString(),
            model,
            effort,
            promptExcerpt: meta.title || '继续对话',
            keyPhrases: extractKeyPhrases(meta.title || '', 3),
            replyExcerpt: '',
            tokensDelta: 0,
            outputTokensDelta: 0,
            reasoningTokensDelta: 0,
            contextTokens: 0,
            frictionHits: [],
            toolErrors: 0,
            switchedBeforeTurn: null,
            _thinkingChars: 0,
            _replyChars: 0
          };
          turns.push(currentTurn);
        }

        if (model !== '未记录模型') {
          currentTurn.model = model;
          currentTurn.effort = effort;
        }
        currentTurn.tokensDelta += inp + out;
        currentTurn.outputTokensDelta += out;
        if (ctxNow > currentTurn.contextTokens) currentTurn.contextTokens = ctxNow;
        currentTurn._thinkingChars += thinkingText.length;
        currentTurn._replyChars += contentText.length;

        if (contentText.trim()) {
          currentTurn.replyExcerpt = extractExcerpt(contentText, 160);
          if (includeFullText) currentTurn.replyFull = contentText.slice(0, 4000);
        }
      } else if (obj.type === 'GENERIC') {
        const hasErrCode = typeof obj.exit_code === 'number' && obj.exit_code !== 0;
        const contentStr = typeof obj.content === 'string' ? obj.content : '';
        const hasErrText = /Command failed|ENOENT|EACCES|SyntaxError|TypeError|ReferenceError|Traceback|Error:/i.test(contentStr.slice(0, 400));
        if (hasErrCode || hasErrText) {
          totalToolErrors += 1;
          if (currentTurn) currentTurn.toolErrors += 1;
        }
      }
    }
  } else if (ftsChunks.length) {
    // Fallback for older Antigravity conversations without transcript.jsonl
    const userText = ftsChunks.map((c) => c.user_body || '').join('\n').trim();
    const agentText = ftsChunks.map((c) => c.agent_body || '').join('\n').trim();
    if (userText) {
      turns.push({
        turnIndex: 1,
        timestamp: parseAgyTimestamp(meta.last_user_input_time) || updatedAt || new Date().toISOString(),
        model: 'gemini-4-neon',
        effort: 'default',
        promptExcerpt: extractExcerpt(userText, 130),
        keyPhrases: extractKeyPhrases(userText, 3),
        promptFull: includeFullText ? userText.slice(0, 4000) : undefined,
        replyExcerpt: extractExcerpt(agentText, 160),
        replyFull: includeFullText ? agentText.slice(0, 4000) : undefined,
        tokensDelta: 0,
        outputTokensDelta: 0,
        reasoningTokensDelta: 0,
        contextTokens: 0,
        frictionHits: detectUserFriction(userText),
        toolErrors: 0,
        switchedBeforeTurn: null,
        _thinkingChars: 0,
        _replyChars: 0
      });
    }
  }

  // Synthesize per-turn reasoningTokensDelta from thinking text ratio
  for (const t of turns) {
    const totalChars = (t._thinkingChars || 0) + (t._replyChars || 0);
    if (t.outputTokensDelta > 0 && totalChars > 0 && t._thinkingChars > 0) {
      const ratio = Math.min(0.85, t._thinkingChars / totalChars);
      t.reasoningTokensDelta = Math.round(t.outputTokensDelta * ratio);
      totalReasoning += t.reasoningTokensDelta;
    }
    delete t._thinkingChars;
    delete t._replyChars;
  }

  // Build segments whenever model changes mid-conversation
  const segments = [];
  const modelsUsed = [];
  const effortsUsed = [];
  let prevModel = null;

  for (const t of turns) {
    const m = t.model || '未记录模型';
    const e = t.effort || 'default';
    if (!modelsUsed.includes(m)) modelsUsed.push(m);
    if (e !== 'default' && !effortsUsed.includes(e)) effortsUsed.push(e);

    const lastSeg = segments[segments.length - 1];
    if (lastSeg && lastSeg.model === m) {
      lastSeg.endTime = t.timestamp;
      lastSeg.endTurn = t.turnIndex;
      lastSeg.userTurns += 1;
      lastSeg.tokens += t.tokensDelta || 0;
      lastSeg.outputTokens += t.outputTokensDelta || 0;
      lastSeg.reasoningTokens += t.reasoningTokensDelta || 0;
      if ((t.contextTokens || 0) > lastSeg.maxContextTokens) lastSeg.maxContextTokens = t.contextTokens || 0;
      if (t.frictionHits?.length) lastSeg.frictionTurns += 1;
      lastSeg.toolErrors += t.toolErrors || 0;
      t.segmentIndex = lastSeg.segmentIndex;
      for (const kw of t.keyPhrases || []) {
        if (lastSeg.keyPhrases.length < 5 && !lastSeg.keyPhrases.includes(kw)) lastSeg.keyPhrases.push(kw);
      }
    } else {
      if (prevModel && prevModel !== '未记录模型' && m !== '未记录模型' && prevModel !== m) {
        t.switchedBeforeTurn = { fromModel: prevModel, toModel: m, timestamp: t.timestamp };
      }
      const segIdx = segments.length + 1;
      t.segmentIndex = segIdx;
      segments.push({
        segmentIndex: segIdx,
        model: m,
        effort: e,
        startTime: t.timestamp,
        endTime: t.timestamp,
        startTurn: t.turnIndex,
        endTurn: t.turnIndex,
        userTurns: 1,
        tokens: t.tokensDelta || 0,
        outputTokens: t.outputTokensDelta || 0,
        reasoningTokens: t.reasoningTokensDelta || 0,
        maxContextTokens: t.contextTokens || 0,
        frictionTurns: t.frictionHits?.length ? 1 : 0,
        toolErrors: t.toolErrors || 0,
        keyPhrases: [...(t.keyPhrases || [])]
      });
    }
    if (m !== '未记录模型') prevModel = m;
  }

  const totalTurnCount = Math.max(1, turns.length);
  for (const seg of segments) {
    seg.sharePct = Math.round((seg.userTurns / totalTurnCount) * 1000) / 10;
    const t0 = Date.parse(seg.startTime || '');
    const t1 = Date.parse(seg.endTime || '');
    seg.durationMs = !Number.isNaN(t0) && !Number.isNaN(t1) && t1 >= t0 ? t1 - t0 : 0;
  }

  const ws = parseWorkspaceUris(meta.workspace_uris);
  const title = (meta.title || meta.preview || turns[0]?.promptExcerpt || `Antigravity ${meta.conversation_id.slice(0, 8)}`).trim();
  const primaryModel = segments.length ? segments[segments.length - 1].model : '未记录模型';
  const finalUpdatedAt = parseAgyTimestamp(meta.last_modified_time) || updatedAt || new Date().toISOString();

  return {
    id: meta.conversation_id,
    sessionId: meta.conversation_id,
    vendor: 'antigravity',
    title,
    titleSource: meta.title ? 'conversation_summaries' : 'first_prompt',
    workspaceName: ws.workspaceName,
    cwd: ws.cwd,
    startedAt: startedAt || finalUpdatedAt,
    updatedAt: finalUpdatedAt,
    recencyAtMs: Date.parse(finalUpdatedAt) || 0,
    isPinned: false,
    primaryModel,
    modelsUsed,
    effortsUsed,
    segments,
    turns,
    userTurns: turns.length,
    totalToolErrors,
    maxContextTokens,
    usage: { inputTokens: totalInput, outputTokens: totalOutput, reasoningTokens: totalReasoning },
    hasFingerprintSequence: false
  };
}

export async function listAntigravityDescriptors({ customDir = '', limit = 150 } = {}) {
  const agyHome = resolveAntigravityHome(customDir);
  const { rows, ftsMap } = await queryAgySummariesDb(agyHome);
  if (!rows.length) {
    return { available: false, detectedPath: agyHome, descriptors: [] };
  }
  const descriptors = [];
  for (const r of rows.slice(0, limit)) {
    const trPath = path.join(agyHome, 'brain', r.conversation_id, '.system_generated', 'logs', 'transcript.jsonl');
    const recIso = parseAgyTimestamp(r.last_modified_time);
    let mtimeMs = recIso ? Date.parse(recIso) : 0;
    let size = Number(r.step_count || 0);
    try {
      const st = await fs.stat(trPath);
      mtimeMs = Math.round(st.mtimeMs);
      size = st.size;
    } catch {}
    descriptors.push({
      convId: r.conversation_id,
      title: (r.title || r.preview || '').trim(),
      recencyAtMs: recIso ? Date.parse(recIso) : mtimeMs,
      sourcePath: trPath,
      sourceMtimeMs: Math.round(mtimeMs),
      sourceSize: size,
      meta: { row: r, ftsChunks: ftsMap.get(r.conversation_id) || [] }
    });
  }
  return { available: true, detectedPath: agyHome, descriptors };
}

export async function parseAntigravityDescriptor(desc, includeFullText = false) {
  const { row, ftsChunks } = desc.meta || {};
  return parseAgyTranscript(desc.sourcePath, row || { conversation_id: desc.convId }, ftsChunks || [], includeFullText);
}

export async function listAntigravitySessions({ customDir = '', limit = 120 } = {}) {
  const agyHome = resolveAntigravityHome(customDir);
  const { rows, ftsMap } = await queryAgySummariesDb(agyHome);
  const sliced = rows.slice(0, limit);
  const sessions = [];
  for (const r of sliced) {
    const trPath = path.join(agyHome, 'brain', r.conversation_id, '.system_generated', 'logs', 'transcript.jsonl');
    const item = await parseAgyTranscript(trPath, r, ftsMap.get(r.conversation_id) || [], false);
    sessions.push(item);
  }
  return {
    antigravityHome: agyHome,
    totalFiles: rows.length,
    sessions
  };
}

export async function getAntigravitySessionDetail(conversationId, { customDir = '' } = {}) {
  const agyHome = resolveAntigravityHome(customDir);
  const { rows, ftsMap } = await queryAgySummariesDb(agyHome);
  const meta = rows.find((r) => r.conversation_id === conversationId) || {
    conversation_id: conversationId,
    title: '',
    preview: '',
    last_modified_time: '',
    workspace_uris: ''
  };
  const trPath = path.join(agyHome, 'brain', conversationId, '.system_generated', 'logs', 'transcript.jsonl');
  return parseAgyTranscript(trPath, meta, ftsMap.get(conversationId) || [], true);
}
