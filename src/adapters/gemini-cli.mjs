import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  cleanPromptText,
  extractExcerpt,
  extractKeyPhrases,
  detectUserFriction,
  finalizeNormalizedSession
} from './common.mjs';

export function resolveGeminiCliDir(customDir) {
  if (customDir && String(customDir).trim()) return String(customDir).trim();
  if (process.env.GEMINI_CLI_TMP_DIR) return process.env.GEMINI_CLI_TMP_DIR;
  return path.join(os.homedir(), '.gemini', 'tmp');
}

async function walkSessionJson(dir, depth = 0, out = []) {
  if (depth > 3) return out;
  let entries;
  try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      await walkSessionJson(full, depth + 1, out);
    } else if (e.isFile() && /^session-.*\.json$/i.test(e.name)) {
      try {
        const st = await fs.stat(full);
        if (st.size > 0) out.push({ filePath: full, mtimeMs: st.mtimeMs, size: st.size, base: e.name.replace(/\.json$/i, '') });
      } catch {}
    }
  }
  return out;
}

export const geminiCliAdapter = {
  id: 'gemini_cli',
  displayName: 'Gemini CLI',
  shortBadge: 'Gemini',
  defaultHint: '默认 ~/.gemini/tmp',

  async scan(customDir = '') {
    const root = resolveGeminiCliDir(customDir);
    try { await fs.access(root); } catch {
      return { available: false, detectedPath: root, entries: [] };
    }
    const files = await walkSessionJson(root);
    files.sort((a, b) => b.mtimeMs - a.mtimeMs);
    const entries = files.slice(0, 120).map((f) => ({
      convId: f.base,
      sourcePath: f.filePath,
      sourceMtimeMs: Math.round(f.mtimeMs),
      sourceSize: f.size
    }));
    return { available: entries.length > 0, detectedPath: root, entries };
  },

  async probe(customDir = '') {
    const root = resolveGeminiCliDir(customDir);
    try {
      await fs.access(root);
      const files = await walkSessionJson(root);
      return { available: files.length > 0, detectedPath: root, estimatedCount: files.length };
    } catch {
      return { available: false, detectedPath: root, estimatedCount: 0 };
    }
  },

  async listEntries(customDir = '') {
    const root = resolveGeminiCliDir(customDir);
    const files = await walkSessionJson(root);
    files.sort((a, b) => b.mtimeMs - a.mtimeMs);
    return files.slice(0, 120).map((f) => ({
      convId: f.base,
      sourcePath: f.filePath,
      sourceMtimeMs: Math.round(f.mtimeMs),
      sourceSize: f.size
    }));
  },

  async parseEntry(entry, includeFullText = false) {
    let data;
    try { data = JSON.parse(await fs.readFile(entry.sourcePath, 'utf8')); } catch { return null; }
    const messages = Array.isArray(data?.messages) ? data.messages : [];
    if (!messages.length) return null;

    const turns = [];
    let currentTurn = null;
    let totalInput = 0;
    let totalOutput = 0;
    let totalReasoning = 0;
    let maxContextTokens = 0;
    let totalToolErrors = 0;

    for (const msg of messages) {
      const ts = msg.timestamp || data.lastUpdated || new Date(entry.sourceMtimeMs || Date.now()).toISOString();
      if (msg.type === 'user' || msg.role === 'user') {
        const promptClean = cleanPromptText(typeof msg.content === 'string' ? msg.content : JSON.stringify(msg.content || ''));
        if (!promptClean) continue;
        currentTurn = {
          turnIndex: turns.length + 1,
          timestamp: ts,
          model: msg.model || '未记录模型',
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
          switchedBeforeTurn: null
        };
        turns.push(currentTurn);
      } else if (msg.type === 'gemini' || msg.role === 'model' || msg.role === 'assistant') {
        const model = msg.model || 'gemini-2.5-pro';
        const tok = msg.tokens || {};
        const inp = Number(tok.input || 0);
        const cached = Number(tok.cached || 0);
        const out = Number(tok.output || 0);
        const thoughts = Number(tok.thoughts || 0);
        const ctxNow = inp + cached;

        totalInput += inp;
        totalOutput += out;
        totalReasoning += thoughts;
        if (ctxNow > maxContextTokens) maxContextTokens = ctxNow;

        let errs = 0;
        for (const tc of (msg.toolCalls || [])) {
          if (tc?.status === 'error' || tc?.error) errs += 1;
        }
        totalToolErrors += errs;

        if (!currentTurn) {
          currentTurn = {
            turnIndex: turns.length + 1,
            timestamp: ts,
            model,
            effort: 'default',
            promptExcerpt: 'Gemini CLI 对话',
            keyPhrases: [],
            replyExcerpt: '',
            tokensDelta: 0,
            outputTokensDelta: 0,
            reasoningTokensDelta: 0,
            contextTokens: 0,
            frictionHits: [],
            toolErrors: 0,
            switchedBeforeTurn: null
          };
          turns.push(currentTurn);
        }
        currentTurn.model = model;
        currentTurn.tokensDelta += inp + out;
        currentTurn.outputTokensDelta += out;
        currentTurn.reasoningTokensDelta += thoughts;
        if (ctxNow > currentTurn.contextTokens) currentTurn.contextTokens = ctxNow;
        currentTurn.toolErrors += errs;

        const replyStr = typeof msg.content === 'string' ? msg.content : '';
        if (replyStr.trim()) {
          currentTurn.replyExcerpt = extractExcerpt(replyStr, 160);
          if (includeFullText) currentTurn.replyFull = replyStr.slice(0, 4000);
        }
      }
    }

    if (!turns.length) return null;

    return finalizeNormalizedSession({
      vendor: 'gemini_cli',
      id: entry.convId,
      title: data.summary || turns[0].promptExcerpt,
      titleSource: data.summary ? 'gemini_summary' : 'first_prompt',
      cwd: data.projectDir || '',
      workspaceName: data.projectHash ? `Gemini-${String(data.projectHash).slice(0, 6)}` : 'Gemini CLI',
      startedAt: data.startTime || turns[0].timestamp,
      updatedAt: data.lastUpdated || turns[turns.length - 1].timestamp,
      turns,
      totalToolErrors,
      totalInput,
      totalOutput,
      totalReasoning,
      maxContextTokens
    });
  }
};
