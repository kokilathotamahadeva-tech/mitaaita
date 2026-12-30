import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PORT = 18994;
const BASE = `http://127.0.0.1:${PORT}`;
const TMP_CODEX_HOME = path.join(ROOT, 'data', '_tmp_codex_home_dg');
const TMP_SESSIONS = path.join(TMP_CODEX_HOME, 'sessions', '2026', '12', '29');

await fs.mkdir(TMP_SESSIONS, { recursive: true });

// 1. Native Codex session_index.jsonl with 3 projects (1 severe downgrade, 1 healthy 100pts, 1 fenced-code prompt)
await fs.writeFile(
  path.join(TMP_CODEX_HOME, 'session_index.jsonl'),
  [
    JSON.stringify({ id: '11111111-1111-1111-1111-111111111111', thread_name: '审查该应用目前的可用性 框架一致性', updated_at: '2026-12-29T10:15:00Z' }),
    JSON.stringify({ id: '22222222-2222-2222-2222-222222222222', thread_name: '处理猫咪打喷嚏', updated_at: '2026-12-29T10:20:00Z' }),
    JSON.stringify({ id: '33333333-3333-3333-3333-333333333333', thread_name: '用 orca-init-worktrees 初始化 D:\\物料管理系统', updated_at: '2026-12-29T10:22:00Z' })
  ].join('\n'),
  'utf8'
);

// Project A: Mid-session downgrade + reasoning drop + user friction + tool error
const projA = [
  JSON.stringify({ timestamp: '2026-12-29T10:00:00Z', type: 'session_meta', payload: { id: '11111111-1111-1111-1111-111111111111', cwd: 'D:\\workspace\\dot', cli_version: '0.180.0' } }),
  JSON.stringify({ timestamp: '2026-12-29T10:00:01Z', type: 'turn_context', payload: { model: 'gpt-6.3-astra', effort: 'high' } }),
  JSON.stringify({ timestamp: '2026-12-29T10:00:02Z', type: 'response_item', payload: { type: 'message', role: 'user', content: [{ text: '<environment_context><cwd>D:\\workspace\\dot</cwd></environment_context>\n请审查 `authMiddleware.ts` 的框架一致性与并发鉴权缺陷' }] } }),
  JSON.stringify({ timestamp: '2026-12-29T10:00:15Z', type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ text: '已分析路由守卫并给出单飞锁修复方案。' }] } }),
  JSON.stringify({ timestamp: '2026-12-29T10:00:16Z', type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: 55000, output_tokens: 2000, reasoning_output_tokens: 1200 }, last_token_usage: { input_tokens: 55000 } } } }),
  // Mid-session downgrade to gpt-6-luna + reasoning collapse + friction!
  JSON.stringify({ timestamp: '2026-12-29T10:05:00Z', type: 'turn_context', payload: { model: 'gpt-6-luna', effort: 'low' } }),
  JSON.stringify({ timestamp: '2026-12-29T10:05:02Z', type: 'response_item', payload: { type: 'message', role: 'user', content: [{ text: '不对，刚刚改完还是报错，你漏了异常边界，重新来修复一遍' }] } }),
  JSON.stringify({ timestamp: '2026-12-29T10:05:08Z', type: 'response_item', payload: { type: 'function_call_output', output: 'Command failed with exit code: 1\nError: test failed' } }),
  JSON.stringify({ timestamp: '2026-12-29T10:05:12Z', type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ text: '已重新尝试修改。' }] } }),
  JSON.stringify({ timestamp: '2026-12-29T10:05:13Z', type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: 96000, output_tokens: 3500, reasoning_output_tokens: 1300 }, last_token_usage: { input_tokens: 96000 } } } })
].join('\n');

// Project B: Clean healthy single-model project
const projB = [
  JSON.stringify({ timestamp: '2026-12-29T10:18:00Z', type: 'session_meta', payload: { id: '22222222-2222-2222-2222-222222222222', cwd: 'D:\\workspace\\dot', cli_version: '0.180.0' } }),
  JSON.stringify({ timestamp: '2026-12-29T10:18:01Z', type: 'turn_context', payload: { model: 'gpt-5.4', effort: 'medium' } }),
  JSON.stringify({ timestamp: '2026-12-29T10:18:02Z', type: 'response_item', payload: { type: 'message', role: 'user', content: [{ text: '猫咪连续打喷嚏需要观察哪些症状？' }] } }),
  JSON.stringify({ timestamp: '2026-12-29T10:18:10Z', type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ text: '建议观察精神食欲、鼻分泌物颜色及呼吸频率。' }] } }),
  JSON.stringify({ timestamp: '2026-12-29T10:18:11Z', type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: 1800, output_tokens: 900, reasoning_output_tokens: 420 }, last_token_usage: { input_tokens: 1800 } } } })
].join('\n');

// Project C: Prompt completely wrapped in triple backticks (must still parse as 1 turn with 100pts!)
const projC = [
  JSON.stringify({ timestamp: '2026-12-29T10:21:00Z', type: 'session_meta', payload: { id: '33333333-3333-3333-3333-333333333333', cwd: 'D:\\物料管理系统', cli_version: '0.180.0' } }),
  JSON.stringify({ timestamp: '2026-12-29T10:21:01Z', type: 'turn_context', payload: { model: 'gpt-5.4', effort: 'medium' } }),
  JSON.stringify({ timestamp: '2026-12-29T10:21:02Z', type: 'response_item', payload: { type: 'message', role: 'user', content: [{ text: '```text\n用 orca-init-worktrees 初始化 D:\\物料管理系统\n```' }] } }),
  JSON.stringify({ timestamp: '2026-12-29T10:21:10Z', type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ text: '已完成初始化与工作树创建。' }] } }),
  JSON.stringify({ timestamp: '2026-12-29T10:21:11Z', type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: 1500, output_tokens: 600, reasoning_output_tokens: 280 }, last_token_usage: { input_tokens: 1500 } } } })
].join('\n');

await fs.writeFile(path.join(TMP_SESSIONS, 'rollout-11111111-1111-1111-1111-111111111111.jsonl'), projA, 'utf8');
await fs.writeFile(path.join(TMP_SESSIONS, 'rollout-22222222-2222-2222-2222-222222222222.jsonl'), projB, 'utf8');
await fs.writeFile(path.join(TMP_SESSIONS, 'rollout-33333333-3333-3333-3333-333333333333.jsonl'), projC, 'utf8');

const TMP_DB = path.join(TMP_CODEX_HOME, 'test-cache.sqlite');
const server = spawn(process.execPath, [path.join(ROOT, 'src', 'server.mjs')], {
  env: {
    ...process.env,
    PORT: String(PORT),
    CODEX_HOME: TMP_CODEX_HOME,
    MODELDIAL_DB_PATH: TMP_DB,
    ANTIGRAVITY_HOME: path.join(TMP_CODEX_HOME, '_none_agy'),
    CLAUDE_CONFIG_DIR: path.join(TMP_CODEX_HOME, '_none_claude'),
    CURSOR_USER_DIR: path.join(TMP_CODEX_HOME, '_none_cursor'),
    GEMINI_CLI_TMP_DIR: path.join(TMP_CODEX_HOME, '_none_gcli'),
    CLINE_TASKS_DIR: path.join(TMP_CODEX_HOME, '_none_cline')
  },
  stdio: ['ignore', 'pipe', 'pipe']
});

let logs = '';
server.stdout.on('data', (d) => { logs += d.toString(); });
server.stderr.on('data', (d) => { logs += d.toString(); });

async function waitForServer() {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(`${BASE}/api/history`); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('Server failed to start:\n' + logs);
}

try {
  await waitForServer();
  const data = await (await fetch(`${BASE}/api/projects`)).json();
  const a = data.projects.find((p) => p.codexSessionId === '11111111-1111-1111-1111-111111111111');
  const b = data.projects.find((p) => p.codexSessionId === '22222222-2222-2222-2222-222222222222');
  const c = data.projects.find((p) => p.codexSessionId === '33333333-3333-3333-3333-333333333333');
  if (!a || !b || !c) throw new Error('Expected all 3 projects');

  // 100-point deduction scale: 100 = healthy, deductions lower the score!
  if (a.downgrade.score > 40) throw new Error(`Expected Project A low health score (<=40), got ${a.downgrade.score}`);
  if (a.downgrade.deduction < 60) throw new Error(`Expected Project A deduction >=60, got ${a.downgrade.deduction}`);
  if (b.downgrade.score !== 100) throw new Error(`Expected healthy Project B score === 100, got ${b.downgrade.score}`);
  if (b.downgrade.deduction !== 0) throw new Error(`Expected healthy Project B deduction === 0, got ${b.downgrade.deduction}`);
  if (c.turns.length !== 1 || c.downgrade.score !== 100) {
    throw new Error(`Expected Project C (fenced prompt) to parse 1 turn at 100分, got turns=${c.turns.length}, score=${c.downgrade.score}`);
  }
  if (!a.isSplit || a.segmentCount !== 2) throw new Error('Expected Project A split into 2 segments');
  if (b.isSplit) throw new Error('Expected Project B unsplit');
  if (!a.turns[1].frictionHits.length) throw new Error('Expected frictionHits on Project A turn 2');
  if (data.visual.morphByProjectDowngrade[0].id !== a.id) {
    throw new Error('Expected Project A (lowest score) ranked #1 in morphByProjectDowngrade');
  }

  if (!a.turns[0].downgradeLabel || typeof a.turns[0].downgradeScore !== 'number') {
    throw new Error('Missing per-turn downgradeScore on Project A turn 1');
  }
  if (a.turns[0].downgradeScore < 90 || a.turns[1].downgradeScore > 20) {
    throw new Error(`Expected Turn 1 >= 90 and Turn 2 <= 20, got t1=${a.turns[0].downgradeScore}, t2=${a.turns[1].downgradeScore}`);
  }
  if (a.turns[0].downgradeScore - a.turns[1].downgradeScore < 70) {
    throw new Error(`Expected Turn 1 >> Turn 2 by >=70pts, got t1=${a.turns[0].downgradeScore}, t2=${a.turns[1].downgradeScore}`);
  }
  if (!a.turnGradeSummary || a.turnGradeSummary.totalTurns !== 2 || a.turnGradeSummary.lowestTurnIndex !== 2) {
    throw new Error('Invalid overall turnGradeSummary');
  }
  if (!a.morphMetrics?.byPromptTurns?.length || !a.morphMetrics?.byTurnGradeRatio?.length) {
    throw new Error('Missing per-turn morphMetrics');
  }

  console.log(`[e2e] Project A "${a.title}" overall=${a.downgrade.score}/100 (ded -${a.downgrade.deduction}, ${a.downgrade.gradeLabel}) | turn ratios=${a.turnGradeSummary.items.filter(x => x.count > 0).map(x => `${x.short}:${x.pct}%`).join(', ')}`);
  console.log(`[e2e]   Turn #1: score=${a.turns[0].downgradeScore} (ded -${a.turns[0].deduction}) | Turn #2: score=${a.turns[1].downgradeScore} (ded -${a.turns[1].deduction}, share ${a.turns[1].downgradeSharePct}%) | reasons=${a.turns[1].downgradeReasons.join(', ')}`);
  console.log(`[e2e] Project B "${b.title}" overall=${b.downgrade.score}/100 (${b.downgrade.gradeLabel}) | turn #1=${b.turns[0].downgradeScore}`);
  console.log(`[e2e] Project C "${c.title}" turns=${c.turns.length} | prompt="${c.turns[0].promptExcerpt}" | overall=${c.downgrade.score}/100`);
  console.log('[e2e] ALL 100-POINT DEDUCTION SCALE TESTS PASSED!');
} finally {
  try { server.kill(); } catch {}
  await new Promise((r) => setTimeout(r, 350));
  await fs.rm(TMP_CODEX_HOME, { recursive: true, force: true }).catch(() => {});
}
