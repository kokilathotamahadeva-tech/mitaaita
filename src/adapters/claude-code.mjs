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

export function resolveClaudeDir(customDir) {
  if (customDir && String(customDir).trim()) return String(customDir).trim();
  if (process.env.CLAUDE_CONFIG_DIR) return path.join(process.env.CLAUDE_CONFIG_DIR, 'projects');
  return path.join(os.homedir(), '.claude', 'projects');
}

async function walkJsonl(dir, depth = 0, out = []) {
  if (depth > 3) return out;
  let entries;
  try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === 'subagents') continue;
      await walkJsonl(full, depth + 1, out);
    } else if (e.isFile() && e.name.endsWith('.jsonl') && !e.name.startsWith('agent-')) {
      try {
        const st = await fs.stat(full);
        if (st.size > 0) out.push({ filePath: full, mtimeMs: st.mtimeMs, size: st.size, base: e.name.replace(/\.jsonl$/, '') });
      } catch {}
    }
  }
  return out;
}

function extractClaudeUserText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const parts = [];
  for (const block of content) {
    if (!block) continue;
    if (typeof block === 'string') parts.push(block);
    else if (block.type === 'text' && block.text) parts.push(block.text);
  }
  return parts.join('\n');
}

function countClaudeToolErrors(content) {
  if (!Array.isArray(content)) return 0;
  let errs = 0;
  for (const block of content) {
    if (block?.type === 'tool_result' && block.is_error) errs += 1;
  }
  return errs;
}

export const claudeCodeAdapter = {
  id: 'claude_code',
  displayName: 'Claude Code',
  shortBadge: 'Claude',
  defaultHint: '默认 ~/.claude/projects',

  async scan(customDir = '') {
    const root = resolveClaudeDir(customDir);
    try { await fs.access(root); } catch {
      return { available: false, detectedPath: root, entries: [] };
    }
    const files = await walkJsonl(root);
    files.sort((a, b) => b.mtimeMs - a.mtimeMs);
    const entries = files.slice(0, 150).map((f) => ({
      convId: f.base,
      sourcePath: f.filePath,
      sourceMtimeMs: Math.round(f.mtimeMs),
      sourceSize: f.size,
      meta: { mtimeMs: f.mtimeMs }
    }));
    return { available: entries.length > 0, detectedPath: root, entries };
  },

  async probe(customDir = '') {
    const root = resolveClaudeDir(customDir);
    try {
      await fs.access(root);
      const files = await walkJsonl(root);
      return { available: files.length > 0, detectedPath: root, estimatedCount: files.length };
    } catch {
      return { available: false, detectedPath: root, estimatedCount: 0 };
    }
  },

  async listEntries(customDir = '') {
    const root = resolveClaudeDir(customDir);
    const files = await walkJsonl(root);
    files.sort((a, b) => b.mtimeMs - a.mtimeMs);
    return files.slice(0, 150).map((f) => ({
      convId: f.base,
      sourcePath: f.filePath,
      sourceMtimeMs: Math.round(f.mtimeMs),
      sourceSize: f.size,
      meta: { mtimeMs: f.mtimeMs }
    }));
  },

  async parseEntry(entry, includeFullText = false) {
    const raw = await fs.readFile(entry.sourcePath, 'utf8');
    const lines = raw.split(/\r?\n/);

    const turns = [];
    let currentTurn = null;
    let cwd = '';
    let customTitle = '';
    let startedAt = null;
    let updatedAt = null;
    let totalInput = 0;
    let totalOutput = 0;
    let totalReasoning = 0;
    let maxContextTokens = 0;
    let totalToolErrors = 0;

    for (const line of lines) {
      if (!line || line[0] !== '{') continue;
      let obj;
      try { obj = JSON.parse(line); } catch { continue; }
      if (obj.isSidechain) continue;

      const ts = obj.timestamp || null;
      if (ts && !startedAt) startedAt = ts;
      if (ts) updatedAt = ts;
      if (obj.cwd && !cwd) cwd = obj.cwd;

      if (obj.type === 'summary' && obj.summary && !customTitle) {
        customTitle = String(obj.summary).trim();
      } else if (obj.type === 'custom-title' && obj.customTitle) {
        customTitle = String(obj.customTitle).trim();
      } else if (obj.type === 'user' && !obj.isMeta) {
        const msgContent = obj.message?.content;
        const toolErrs = countClaudeToolErrors(msgContent);
        if (toolErrs > 0) {
          totalToolErrors += toolErrs;
          if (currentTurn) currentTurn.toolErrors += toolErrs;
        }
        const promptRaw = extractClaudeUserText(msgContent);
        const promptClean = cleanPromptText(promptRaw);
        if (!promptClean) continue;

        currentTurn = {
          turnIndex: turns.length + 1,
          timestamp: ts || updatedAt || new Date(entry.sourceMtimeMs || Date.now()).toISOString(),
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
      } else if (obj.type === 'assistant' && obj.message) {
        const msg = obj.message;
        const model = msg.model && msg.model !== '<synthetic>' ? String(msg.model) : '未记录模型';
        const usage = msg.usage || {};
        const inp = Number(usage.input_tokens || 0);
        const cacheRead = Number(usage.cache_read_input_tokens || 0);
        const cacheCreate = Number(usage.cache_creation_input_tokens || 0);
        const out = Number(usage.output_tokens || 0);
        const ctxNow = inp + cacheRead + cacheCreate;

        totalInput += inp;
        totalOutput += out;
        if (ctxNow > maxContextTokens) maxContextTokens = ctxNow;

        let thinkingChars = 0;
        let replyText = '';
        if (Array.isArray(msg.content)) {
          for (const b of msg.content) {
            if (b?.type === 'thinking' && b.thinking) thinkingChars += String(b.thinking).length;
            else if (b?.type === 'text' && b.text) replyText += (replyText ? '\n' : '') + b.text;
          }
        } else if (typeof msg.content === 'string') {
          replyText = msg.content;
        }

        if (!currentTurn) {
          currentTurn = {
            turnIndex: turns.length + 1,
            timestamp: ts || updatedAt || new Date(entry.sourceMtimeMs || Date.now()).toISOString(),
            model,
            effort: 'default',
            promptExcerpt: customTitle || '继续对话',
            keyPhrases: extractKeyPhrases(customTitle || '', 3),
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

        if (model !== '未记录模型') currentTurn.model = model;
        currentTurn.tokensDelta += inp + out;
        currentTurn.outputTokensDelta += out;
        if (ctxNow > currentTurn.contextTokens) currentTurn.contextTokens = ctxNow;
        currentTurn._thinkingChars += thinkingChars;
        currentTurn._replyChars += replyText.length;
        if (replyText.trim()) {
          currentTurn.replyExcerpt = extractExcerpt(replyText, 160);
          if (includeFullText) currentTurn.replyFull = replyText.slice(0, 4000);
        }
      }
    }

    if (!turns.length) return null;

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

    return finalizeNormalizedSession({
      vendor: 'claude_code',
      id: entry.convId,
      title: customTitle || turns[0]?.promptExcerpt,
      titleSource: customTitle ? 'claude_summary' : 'first_prompt',
      cwd,
      startedAt,
      updatedAt: updatedAt || new Date(entry.sourceMtimeMs || Date.now()).toISOString(),
      turns,
      totalToolErrors,
      totalInput,
      totalOutput,
      totalReasoning,
      maxContextTokens
    });
  }
};
