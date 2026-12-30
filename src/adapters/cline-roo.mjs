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

export function resolveClineDirs(customDir) {
  if (customDir && String(customDir).trim()) return [String(customDir).trim()];
  if (process.env.CLINE_TASKS_DIR) return [process.env.CLINE_TASKS_DIR];
  let appData;
  if (process.platform === 'darwin') {
    appData = path.join(os.homedir(), 'Library', 'Application Support');
  } else if (process.platform === 'linux') {
    appData = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  } else {
    appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  }
  return [
    path.join(appData, 'Code', 'User', 'globalStorage', 'saoudrizwan.claude-dev', 'tasks'),
    path.join(appData, 'Code', 'User', 'globalStorage', 'rooveterinaryinc.roo-cline', 'tasks')
  ];
}

async function listTaskFiles(dirs) {
  const out = [];
  for (const dir of dirs) {
    let entries;
    try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      const apiHist = path.join(dir, e.name, 'api_conversation_history.json');
      try {
        const st = await fs.stat(apiHist);
        if (st.size > 2) {
          out.push({
            taskId: e.name,
            taskDir: path.join(dir, e.name),
            filePath: apiHist,
            mtimeMs: st.mtimeMs,
            size: st.size
          });
        }
      } catch {}
    }
  }
  return out;
}

function extractBlocksText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((b) => (typeof b === 'string' ? b : b?.type === 'text' ? b.text : ''))
    .filter(Boolean)
    .join('\n');
}

export const clineAdapter = {
  id: 'cline',
  displayName: 'Cline / Roo',
  shortBadge: 'Cline',
  defaultHint: '默认 VSCode Cline / Roo tasks',

  async scan(customDir = '') {
    const dirs = resolveClineDirs(customDir);
    const files = await listTaskFiles(dirs);
    files.sort((a, b) => b.mtimeMs - a.mtimeMs);
    const entries = files.slice(0, 120).map((f) => ({
      convId: f.taskId,
      sourcePath: f.filePath,
      sourceMtimeMs: Math.round(f.mtimeMs),
      sourceSize: f.size,
      meta: { taskDir: f.taskDir }
    }));
    return { available: entries.length > 0, detectedPath: dirs[0], entries };
  },

  async probe(customDir = '') {
    const dirs = resolveClineDirs(customDir);
    const files = await listTaskFiles(dirs);
    return {
      available: files.length > 0,
      detectedPath: dirs[0],
      estimatedCount: files.length
    };
  },

  async listEntries(customDir = '') {
    const dirs = resolveClineDirs(customDir);
    const files = await listTaskFiles(dirs);
    files.sort((a, b) => b.mtimeMs - a.mtimeMs);
    return files.slice(0, 120).map((f) => ({
      convId: f.taskId,
      sourcePath: f.filePath,
      sourceMtimeMs: Math.round(f.mtimeMs),
      sourceSize: f.size,
      meta: { taskDir: f.taskDir }
    }));
  },

  async parseEntry(entry, includeFullText = false) {
    let history;
    try { history = JSON.parse(await fs.readFile(entry.sourcePath, 'utf8')); } catch { return null; }
    if (!Array.isArray(history) || !history.length) return null;

    let defaultModel = '未记录模型';
    try {
      const metaRaw = await fs.readFile(path.join(entry.meta?.taskDir || path.dirname(entry.sourcePath), 'task_metadata.json'), 'utf8');
      const meta = JSON.parse(metaRaw);
      const lastM = Array.isArray(meta?.model_usage) ? meta.model_usage[meta.model_usage.length - 1] : null;
      if (lastM?.model_id) defaultModel = lastM.model_id;
    } catch {}

    const turns = [];
    let currentTurn = null;
    let totalToolErrors = 0;

    for (const msg of history) {
      const ts = msg.ts ? new Date(msg.ts).toISOString() : new Date(entry.sourceMtimeMs || Date.now()).toISOString();
      if (msg.role === 'user') {
        const rawText = extractBlocksText(msg.content);
        if (/tool_result|Error:|Command failed/i.test(rawText) && currentTurn) {
          totalToolErrors += 1;
          currentTurn.toolErrors += 1;
        }
        const taskMatch = rawText.match(/<task>\s*([\s\S]*?)\s*<\/task>/i);
        const promptClean = cleanPromptText(taskMatch ? taskMatch[1] : rawText);
        if (!promptClean) continue;

        currentTurn = {
          turnIndex: turns.length + 1,
          timestamp: ts,
          model: defaultModel,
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
      } else if (msg.role === 'assistant') {
        const replyStr = extractBlocksText(msg.content);
        if (!currentTurn) continue;
        if (msg.model) currentTurn.model = msg.model;
        if (replyStr.trim()) {
          currentTurn.replyExcerpt = extractExcerpt(replyStr, 160);
          if (includeFullText) currentTurn.replyFull = replyStr.slice(0, 4000);
        }
      }
    }

    if (!turns.length) return null;

    return finalizeNormalizedSession({
      vendor: 'cline',
      id: entry.convId,
      title: turns[0].promptExcerpt,
      titleSource: 'first_prompt',
      workspaceName: 'Cline / Roo',
      startedAt: turns[0].timestamp,
      updatedAt: new Date(entry.sourceMtimeMs || Date.now()).toISOString(),
      turns,
      totalToolErrors
    });
  }
};
