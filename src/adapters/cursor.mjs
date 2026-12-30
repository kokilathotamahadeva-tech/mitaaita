import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  cleanPromptText,
  extractExcerpt,
  extractKeyPhrases,
  detectUserFriction,
  finalizeNormalizedSession
} from './common.mjs';

export function resolveCursorUserDir(customDir) {
  if (customDir && String(customDir).trim()) return String(customDir).trim();
  if (process.env.CURSOR_USER_DIR) return process.env.CURSOR_USER_DIR;
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'Cursor', 'User');
  }
  if (process.platform === 'linux') {
    return path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'Cursor', 'User');
  }
  return path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'Cursor', 'User');
}

async function openVscdbSnapshot(dbFile, fn) {
  try { await fs.access(dbFile); } catch { return null; }
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'md-cursor-db-'));
  let db = null;
  try {
    for (const suffix of ['', '-wal', '-shm']) {
      try { await fs.copyFile(dbFile + suffix, path.join(tmpDir, 'state.vscdb' + suffix)); } catch {}
    }
    db = new DatabaseSync(path.join(tmpDir, 'state.vscdb'));
    return await fn(db);
  } catch {
    return null;
  } finally {
    try { db?.close(); } catch {}
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

function parseModernComposer(composerObj, bubblesMap, includeFullText = false) {
  const composerId = composerObj.composerId;
  if (!composerId || composerId === 'empty-state-draft') return null;

  const headers = Array.isArray(composerObj.fullConversationHeadersOnly)
    ? composerObj.fullConversationHeadersOnly
    : [];
  const inlineConvo = Array.isArray(composerObj.conversation) ? composerObj.conversation : [];

  const bubbles = headers.length
    ? headers.map((h) => bubblesMap.get(`bubbleId:${composerId}:${h.bubbleId}`)).filter(Boolean)
    : inlineConvo;

  if (!bubbles.length) return null;

  const defaultModel = composerObj.modelConfig?.modelName || composerObj.modelName || '未记录模型';
  const turns = [];
  let currentTurn = null;
  let totalInput = 0;
  let totalOutput = 0;
  let totalReasoning = 0;
  let maxContextTokens = 0;
  let totalToolErrors = 0;

  for (const b of bubbles) {
    const ts = b.createdAt ? new Date(b.createdAt).toISOString() : (composerObj.lastUpdatedAt ? new Date(composerObj.lastUpdatedAt).toISOString() : new Date().toISOString());
    if (b.type === 1) {
      const promptClean = cleanPromptText(b.text || b.richText || '');
      if (!promptClean) continue;
      currentTurn = {
        turnIndex: turns.length + 1,
        timestamp: ts,
        model: b.modelInfo?.modelName || defaultModel,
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
    } else if (b.type === 2) {
      const m = b.modelInfo?.modelName || b.modelName || defaultModel;
      const inp = Number(b.tokenCount?.inputTokens || 0);
      const out = Number(b.tokenCount?.outputTokens || 0);
      const thinkingStr = typeof b.thinking === 'string' ? b.thinking : (b.thinking?.text || '');
      const replyStr = String(b.text || '');

      totalInput += inp;
      totalOutput += out;
      if (inp > maxContextTokens) maxContextTokens = inp;

      if (b.toolFormerData?.status === 'error' || b.errorDetails) {
        totalToolErrors += 1;
        if (currentTurn) currentTurn.toolErrors += 1;
      }

      if (!currentTurn) {
        currentTurn = {
          turnIndex: turns.length + 1,
          timestamp: ts,
          model: m,
          effort: 'default',
          promptExcerpt: composerObj.name || 'Cursor 对话',
          keyPhrases: extractKeyPhrases(composerObj.name || '', 3),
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
      if (m && m !== '未记录模型') currentTurn.model = m;
      currentTurn.tokensDelta += inp + out;
      currentTurn.outputTokensDelta += out;
      if (inp > currentTurn.contextTokens) currentTurn.contextTokens = inp;
      currentTurn._thinkingChars += thinkingStr.length;
      currentTurn._replyChars += replyStr.length;
      if (replyStr.trim()) {
        currentTurn.replyExcerpt = extractExcerpt(replyStr, 160);
        if (includeFullText) currentTurn.replyFull = replyStr.slice(0, 4000);
      }
    }
  }

  if (!turns.length) return null;

  for (const t of turns) {
    const totalChars = (t._thinkingChars || 0) + (t._replyChars || 0);
    if (t.outputTokensDelta > 0 && totalChars > 0 && t._thinkingChars > 0) {
      t.reasoningTokensDelta = Math.round(t.outputTokensDelta * Math.min(0.85, t._thinkingChars / totalChars));
      totalReasoning += t.reasoningTokensDelta;
    }
    delete t._thinkingChars;
    delete t._replyChars;
  }

  const startedAt = composerObj.createdAt ? new Date(composerObj.createdAt).toISOString() : turns[0].timestamp;
  const updatedAt = composerObj.lastUpdatedAt ? new Date(composerObj.lastUpdatedAt).toISOString() : turns[turns.length - 1].timestamp;

  return finalizeNormalizedSession({
    vendor: 'cursor',
    id: composerId,
    title: composerObj.name || turns[0].promptExcerpt,
    titleSource: composerObj.name ? 'cursor_composer' : 'first_prompt',
    cwd: composerObj.workspaceUri || '',
    workspaceName: composerObj.workspaceName || 'Cursor',
    startedAt,
    updatedAt,
    turns,
    totalToolErrors,
    totalInput,
    totalOutput,
    totalReasoning,
    maxContextTokens
  });
}

async function readAllCursorComposers(userDir, includeFullText = false) {
  const gsDb = path.join(userDir, 'globalStorage', 'state.vscdb');
  const results = [];
  let gsStat = null;
  try { gsStat = await fs.stat(gsDb); } catch {}

  if (gsStat) {
    await openVscdbSnapshot(gsDb, (db) => {
      const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((x) => x.name);
      if (!tables.includes('cursorDiskKV')) return;

      const compRows = db.prepare("SELECT key, value FROM cursorDiskKV WHERE key LIKE 'composerData:%'").all();
      const bubbleRows = db.prepare("SELECT key, value FROM cursorDiskKV WHERE key LIKE 'bubbleId:%'").all();
      const bubblesMap = new Map();
      for (const br of bubbleRows) {
        try {
          const str = Buffer.isBuffer(br.value) ? br.value.toString('utf8') : String(br.value || '');
          bubblesMap.set(br.key, JSON.parse(str));
        } catch {}
      }

      for (const cr of compRows) {
        try {
          const str = Buffer.isBuffer(cr.value) ? cr.value.toString('utf8') : String(cr.value || '');
          const comp = JSON.parse(str);
          const session = parseModernComposer(comp, bubblesMap, includeFullText);
          if (session) {
            results.push({
              session,
              sourcePath: gsDb,
              sourceMtimeMs: Math.round(comp.lastUpdatedAt || gsStat.mtimeMs),
              sourceSize: str.length
            });
          }
        } catch {}
      }
    });
  }

  return results;
}

export const cursorAdapter = {
  id: 'cursor',
  displayName: 'Cursor',
  shortBadge: 'Cursor',
  defaultHint: process.platform === 'darwin'
    ? '默认 ~/Library/Application Support/Cursor/User'
    : process.platform === 'linux'
      ? '默认 ~/.config/Cursor/User'
      : '默认 %APPDATA%\\Cursor\\User',

  async scan(customDir = '') {
    const userDir = resolveCursorUserDir(customDir);
    const gsDb = path.join(userDir, 'globalStorage', 'state.vscdb');
    try { await fs.access(gsDb); } catch {
      return { available: false, detectedPath: userDir, entries: [] };
    }
    const items = await readAllCursorComposers(userDir, false);
    items.sort((a, b) => (b.session.recencyAtMs || 0) - (a.session.recencyAtMs || 0));
    const entries = items.slice(0, 120).map((it) => ({
      convId: it.session.id,
      title: it.session.title,
      sourcePath: it.sourcePath,
      sourceMtimeMs: it.sourceMtimeMs,
      sourceSize: it.sourceSize,
      _preParsed: it.session,
      _userDir: userDir
    }));
    return { available: entries.length > 0, detectedPath: userDir, entries };
  },

  async probe(customDir = '') {
    const userDir = resolveCursorUserDir(customDir);
    const gsDb = path.join(userDir, 'globalStorage', 'state.vscdb');
    try {
      await fs.access(gsDb);
      const items = await readAllCursorComposers(userDir, false);
      return { available: items.length > 0, detectedPath: userDir, estimatedCount: items.length };
    } catch {
      return { available: false, detectedPath: userDir, estimatedCount: 0 };
    }
  },

  async listEntries(customDir = '') {
    const userDir = resolveCursorUserDir(customDir);
    const items = await readAllCursorComposers(userDir, false);
    items.sort((a, b) => (b.session.recencyAtMs || 0) - (a.session.recencyAtMs || 0));
    return items.slice(0, 120).map((it) => ({
      convId: it.session.id,
      title: it.session.title,
      sourcePath: it.sourcePath,
      sourceMtimeMs: it.sourceMtimeMs,
      sourceSize: it.sourceSize,
      _preParsed: it.session,
      _userDir: userDir
    }));
  },

  async parseEntry(entry, includeFullText = false) {
    if (!includeFullText && entry._preParsed) return entry._preParsed;
    const items = await readAllCursorComposers(entry._userDir || resolveCursorUserDir(), includeFullText);
    const found = items.find((it) => it.session.id === entry.convId);
    return found ? found.session : (entry._preParsed || null);
  }
};
