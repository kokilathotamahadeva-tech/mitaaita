import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PORT = 18995;
const BASE = `http://127.0.0.1:${PORT}`;
const TMP = path.join(ROOT, 'data', '_tmp_multivendor_e2e');

await fs.rm(TMP, { recursive: true, force: true }).catch(() => {});
await fs.mkdir(TMP, { recursive: true });

// 1. Codex fixture (2 projects)
const codexHome = path.join(TMP, 'codex');
const codexSess = path.join(codexHome, 'sessions', '2026', '12', '29');
await fs.mkdir(codexSess, { recursive: true });
await fs.writeFile(path.join(codexHome, 'session_index.jsonl'), JSON.stringify({ id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', thread_name: 'Codex 测试项目', updated_at: '2026-12-29T10:00:00Z' }), 'utf8');
await fs.writeFile(path.join(codexSess, 'rollout-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.jsonl'), [
  JSON.stringify({ timestamp: '2026-12-29T10:00:00Z', type: 'session_meta', payload: { id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', cwd: 'D:\\demo-codex' } }),
  JSON.stringify({ timestamp: '2026-12-29T10:00:01Z', type: 'turn_context', payload: { model: 'gpt-5.4', effort: 'high' } }),
  JSON.stringify({ timestamp: '2026-12-29T10:00:02Z', type: 'response_item', payload: { type: 'message', role: 'user', content: [{ text: '帮我写一个快速排序函数' }] } }),
  JSON.stringify({ timestamp: '2026-12-29T10:00:09Z', type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ text: '已实现快速排序。' }] } }),
  JSON.stringify({ timestamp: '2026-12-29T10:00:10Z', type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: 1200, output_tokens: 400, reasoning_output_tokens: 180 }, last_token_usage: { input_tokens: 1200 } } } })
].join('\n'), 'utf8');

// 2. Antigravity fixture (SQLite conversation_summaries.db + transcript.jsonl with mid-session model switch!)
const agyHome = path.join(TMP, 'antigravity');
const agyId = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const agyLogs = path.join(agyHome, 'brain', agyId, '.system_generated', 'logs');
await fs.mkdir(agyLogs, { recursive: true });
{
  const db = new DatabaseSync(path.join(agyHome, 'conversation_summaries.db'));
  db.exec(`
    CREATE TABLE conversation_summaries (
      conversation_id text PRIMARY KEY, title text, preview text, step_count integer,
      last_modified_time datetime, workspace_uris text, status text, source text,
      project_id text, agent_name text, parent_conversation_id text, nesting_depth integer,
      killed numeric, last_user_input_time datetime
    );
    CREATE VIRTUAL TABLE conversations_fts USING fts5(conversation_id UNINDEXED, chunk_index UNINDEXED, archived UNINDEXED, user_body, agent_body);
  `);
  db.prepare(`INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?, ?, '', '', '', '', '', 0, 0, ?)`).run(
    agyId, 'Antigravity 换模测试', 'preview', 10, '2026-12-29 10:10:00+00:00', '["file:///d%3A/agy-app"]', '2026-12-29 10:09:00+00:00'
  );
  db.close();
}
await fs.writeFile(path.join(agyLogs, 'transcript.jsonl'), [
  JSON.stringify({ step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', created_at: '2026-12-29T10:05:00Z', content: '<USER_REQUEST>\n设计系统架构方案\n</USER_REQUEST>' }),
  JSON.stringify({ step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', created_at: '2026-12-29T10:05:05Z', model: 'gemini-4-neon-high', input_tokens: 4000, cache_read_tokens: 0, output_tokens: 800, thinking: 'A'.repeat(400), content: '架构方案已完成。' }),
  JSON.stringify({ step_index: 2, source: 'USER_EXPLICIT', type: 'USER_INPUT', created_at: '2026-12-29T10:08:00Z', content: '<USER_REQUEST>\n不对，这里还是报错，重新排查一下\n</USER_REQUEST>' }),
  JSON.stringify({ step_index: 3, source: 'MODEL', type: 'GENERIC', exit_code: 1, created_at: '2026-12-29T10:08:03Z', content: 'Command failed: exit 1' }),
  JSON.stringify({ step_index: 4, source: 'MODEL', type: 'PLANNER_RESPONSE', created_at: '2026-12-29T10:08:10Z', model: 'gemini-4-hydrogen-low', input_tokens: 6000, cache_read_tokens: 2000, output_tokens: 500, thinking: '', content: '已重新修改。' })
].join('\n'), 'utf8');

// 3. Claude Code fixture
const claudeCfg = path.join(TMP, 'claude');
const claudeProj = path.join(claudeCfg, 'projects', 'demo-app');
await fs.mkdir(claudeProj, { recursive: true });
await fs.writeFile(path.join(claudeProj, 'claude-sess-1.jsonl'), [
  JSON.stringify({ type: 'summary', summary: 'Claude Code 性能排查' }),
  JSON.stringify({ type: 'user', cwd: 'D:\\claude-app', timestamp: '2026-12-29T10:15:00Z', message: { role: 'user', content: '排查数据库连接池泄漏问题' } }),
  JSON.stringify({ type: 'assistant', timestamp: '2026-12-29T10:15:08Z', message: { model: 'claude-opus-4-6', usage: { input_tokens: 2400, output_tokens: 650 }, content: [{ type: 'thinking', thinking: 'Analyze pool close paths...' }, { type: 'text', text: '发现未释放连接的分支。' }] } })
].join('\n'), 'utf8');

// 4. Cursor fixture (modern cursorDiskKV composerData + bubbleId)
const cursorUser = path.join(TMP, 'cursor');
await fs.mkdir(path.join(cursorUser, 'globalStorage'), { recursive: true });
{
  const db = new DatabaseSync(path.join(cursorUser, 'globalStorage', 'state.vscdb'));
  db.exec('CREATE TABLE cursorDiskKV (key TEXT PRIMARY KEY, value BLOB);');
  db.prepare('INSERT INTO cursorDiskKV VALUES (?, ?)').run(
    'composerData:cur-1',
    JSON.stringify({
      composerId: 'cur-1',
      name: 'Cursor 组件重构',
      createdAt: Date.parse('2026-12-29T10:20:00Z'),
      lastUpdatedAt: Date.parse('2026-12-29T10:22:00Z'),
      modelConfig: { modelName: 'claude-sonnet-4-5' },
      fullConversationHeadersOnly: [{ bubbleId: 'b1', type: 1 }, { bubbleId: 'b2', type: 2 }]
    })
  );
  db.prepare('INSERT INTO cursorDiskKV VALUES (?, ?)').run(
    'bubbleId:cur-1:b1',
    JSON.stringify({ type: 1, text: '把弹窗组件拆成受控和不受控两个版本', createdAt: Date.parse('2026-12-29T10:20:00Z') })
  );
  db.prepare('INSERT INTO cursorDiskKV VALUES (?, ?)').run(
    'bubbleId:cur-1:b2',
    JSON.stringify({ type: 2, text: '已完成受控组件拆分。', modelInfo: { modelName: 'claude-sonnet-4-5' }, tokenCount: { inputTokens: 1500, outputTokens: 420 }, createdAt: Date.parse('2026-12-29T10:21:00Z') })
  );
  db.close();
}

// 5. Gemini CLI fixture
const geminiCliTmp = path.join(TMP, 'gemini-cli');
await fs.mkdir(path.join(geminiCliTmp, 'proj1', 'chats'), { recursive: true });
await fs.writeFile(path.join(geminiCliTmp, 'proj1', 'chats', 'session-g1.json'), JSON.stringify({
  sessionId: 'g1',
  summary: 'Gemini CLI 脚本生成',
  startTime: '2026-12-29T10:25:00Z',
  lastUpdated: '2026-12-29T10:26:00Z',
  messages: [
    { type: 'user', timestamp: '2026-12-29T10:25:00Z', content: '写一个备份脚本' },
    { type: 'gemini', timestamp: '2026-12-29T10:25:10Z', model: 'gemini-2.5-pro', content: '已生成备份脚本。', tokens: { input: 900, output: 300, thoughts: 120 } }
  ]
}), 'utf8');

// 6. Cline / Roo fixture
const clineDir = path.join(TMP, 'cline-tasks');
await fs.mkdir(path.join(clineDir, '1798550001'), { recursive: true });
await fs.writeFile(path.join(clineDir, '1798550001', 'task_metadata.json'), JSON.stringify({ model_usage: [{ model_id: 'deepseek-chat' }] }), 'utf8');
await fs.writeFile(path.join(clineDir, '1798550001', 'api_conversation_history.json'), JSON.stringify([
  { role: 'user', content: [{ type: 'text', text: '<task>给表格加上分页排序</task>' }] },
  { role: 'assistant', content: [{ type: 'text', text: '已添加分页与排序逻辑。' }] }
]), 'utf8');

const dbPath = path.join(TMP, 'modeldial-cache.sqlite');
const server = spawn(process.execPath, [path.join(ROOT, 'src', 'server.mjs')], {
  env: {
    ...process.env,
    PORT: String(PORT),
    MODELDIAL_DB_PATH: dbPath,
    CODEX_HOME: codexHome,
    ANTIGRAVITY_HOME: agyHome,
    CLAUDE_CONFIG_DIR: claudeCfg,
    CURSOR_USER_DIR: cursorUser,
    GEMINI_CLI_TMP_DIR: geminiCliTmp,
    CLINE_TASKS_DIR: clineDir
  },
  stdio: ['ignore', 'pipe', 'pipe']
});

let logs = '';
server.stdout.on('data', (d) => { logs += d.toString(); });
server.stderr.on('data', (d) => { logs += d.toString(); });

async function waitForServer() {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(`${BASE}/api/vendors`); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('Server failed to start:\n' + logs);
}

try {
  await waitForServer();

  // Verify initial auto-build across ALL 6 vendors
  const allData = await (await fetch(`${BASE}/api/projects?vendor=all`)).json();
  if (allData.projects.length !== 6) {
    throw new Error(`Expected 6 projects across 6 vendors, got ${allData.projects.length}: ${allData.projects.map((p) => p.vendor + ':' + p.title).join(', ')}`);
  }
  const vendorsFound = new Set(allData.projects.map((p) => p.vendor));
  for (const v of ['codex', 'antigravity', 'claude_code', 'cursor', 'gemini_cli', 'cline']) {
    if (!vendorsFound.has(v)) throw new Error(`Missing vendor in unified SQLite DB: ${v}`);
  }
  const agyProj = allData.projects.find((p) => p.vendor === 'antigravity');
  if (!agyProj.isSplit || agyProj.segmentCount !== 2 || agyProj.downgrade.score >= 60) {
    throw new Error(`Expected Antigravity project split=2 & downgraded (<60), got split=${agyProj.isSplit}, segs=${agyProj.segmentCount}, score=${agyProj.downgrade.score}`);
  }
  if (!allData.tokenStats || allData.tokenStats.totalTokens <= 0 || allData.tokenStats.daily?.length !== 14 || allData.tokenStats.weekly?.length !== 8) {
    throw new Error(`Invalid tokenStats payload: ${JSON.stringify(allData.tokenStats)}`);
  }

  // Verify incremental sync skips ALL 6 unchanged conversations!
  const incRes = await (await fetch(`${BASE}/api/sync/all`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ force: false })
  })).json();
  if (incRes.summary.totalSkipped !== 6 || incRes.summary.totalAdded !== 0 || incRes.summary.totalUpdated !== 0) {
    throw new Error(`Expected incremental sync to skip all 6, got added=${incRes.summary.totalAdded}, updated=${incRes.summary.totalUpdated}, skipped=${incRes.summary.totalSkipped}`);
  }

  // Verify CSV exports (raw UTF-8 BOM bytes EF BB BF + data rows)
  const csvConvBuf = Buffer.from(await (await fetch(`${BASE}/api/export/csv?type=conversations&vendor=all`)).arrayBuffer());
  const csvConv = csvConvBuf.toString('utf8');
  if (csvConvBuf[0] !== 0xef || csvConvBuf[1] !== 0xbb || csvConvBuf[2] !== 0xbf || !csvConv.includes('厂商,会话ID') || !csvConv.includes('Cursor 组件重构') || !csvConv.includes('Claude Code 性能排查')) {
    throw new Error('Conversations CSV export missing expected UTF-8 BOM or rows');
  }
  const csvTurnsBuf = Buffer.from(await (await fetch(`${BASE}/api/export/csv?type=turns&vendor=all`)).arrayBuffer());
  const csvTurns = csvTurnsBuf.toString('utf8');
  if (csvTurnsBuf[0] !== 0xef || csvTurnsBuf[1] !== 0xbb || csvTurnsBuf[2] !== 0xbf || !csvTurns.includes('厂商,项目标题') || !csvTurns.includes('把弹窗组件拆成受控和不受控两个版本')) {
    throw new Error('Turns CSV export missing expected rows');
  }

  // Verify SQLite backup export & round-trip import
  const dbResp = await fetch(`${BASE}/api/export/sqlite`);
  const dbBuf = Buffer.from(await dbResp.arrayBuffer());
  if (dbBuf.subarray(0, 15).toString('ascii') !== 'SQLite format 3') {
    throw new Error('Exported SQLite file invalid header');
  }
  const impResp = await (await fetch(`${BASE}/api/import/sqlite`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: dbBuf
  })).json();
  if (!impResp.ok || impResp.imported !== 6) {
    throw new Error(`Expected SQLite import=6, got ${JSON.stringify(impResp)}`);
  }

  console.log(`[mv-e2e] 6/6 vendors auto-discovered & indexed into SQLite: ${[...vendorsFound].join(', ')}`);
  console.log(`[mv-e2e] Antigravity switch detected: "${agyProj.title}" score=${agyProj.downgrade.score}/100 (⚡${agyProj.segmentCount}段)`);
  console.log(`[mv-e2e] Incremental sync verified: skipped=${incRes.summary.totalSkipped}/6 in ${incRes.summary.totalDurationMs}ms`);
  console.log(`[mv-e2e] CSV exports (projects=${csvConv.length} chars, turns=${csvTurns.length} chars) + SQLite export/import (${dbBuf.length} bytes) PASSED!`);
} finally {
  try { server.kill(); } catch {}
  await new Promise((r) => setTimeout(r, 300));
  await fs.rm(TMP, { recursive: true, force: true }).catch(() => {});
}
