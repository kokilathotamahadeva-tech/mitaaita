import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const TMP = await fs.mkdtemp(path.join(os.tmpdir(), 'mita-ann-e2e-'));
const MOCK_PORT = 18991;
const APP_PORT_1 = 18992;
const APP_PORT_2 = 18993;

let currentRemotePayload = {
  id: 'remote-v1',
  updatedAt: '2026-12-30',
  badge: '远程排版测试 V1',
  title: '📢 远程更新测试公告 V1',
  subtitle: '支持实时远程改版',
  notice: { type: 'warn', text: '重要通知：内测功能持续优化中' },
  blocks: [
    {
      type: 'grid2',
      items: [{ icon: '⚡', title: '远程卡片 1', text: '内容 A' }]
    },
    {
      type: 'bullets',
      title: '更新要点',
      items: ['第一条要点', '<script>alert("xss")</script>安全转义测试']
    },
    {
      type: 'callout',
      tone: 'green',
      title: '绿色高亮块',
      text: '纯本地分析，隐私零上传'
    },
    {
      type: 'image',
      src: 'javascript:alert(1)',
      alt: '恶意协议应被拦截'
    },
    {
      type: 'image',
      src: 'https://compare.mitaaita.com/og.png',
      alt: '合法 HTTPS 配图',
      href: 'https://compare.mitaaita.com/'
    }
  ],
  adCard: {
    tag: '🔥 官方推荐',
    title: '米塔对比站',
    url: 'javascript:alert(99)',
    description: '恶意 URL 必须回退为 https://compare.mitaaita.com/',
    ctaText: '立即访问 →'
  },
  billboard: {
    pill: '🔥 远程横幅',
    title: '米塔 AI 对比站',
    url: 'https://compare.mitaaita.com/',
    desc: '远程同步顶部广告条文案',
    ctaText: '去看看 →'
  },
  confirmText: '收到，进入软件'
};

const mockServer = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(currentRemotePayload));
});

await new Promise((resolve) => mockServer.listen(MOCK_PORT, '127.0.0.1', resolve));

function startApp(port, annUrl) {
  const proc = spawn(process.execPath, [path.join(ROOT, 'src', 'server.mjs')], {
    env: {
      ...process.env,
      PORT: String(port),
      MODELDIAL_DATA_DIR: TMP,
      MITA_ANNOUNCEMENT_URL: annUrl,
      CODEX_HOME: path.join(TMP, '_none1'),
      ANTIGRAVITY_HOME: path.join(TMP, '_none2'),
      CLAUDE_CONFIG_DIR: path.join(TMP, '_none3'),
      CURSOR_USER_DIR: path.join(TMP, '_none4'),
      GEMINI_CLI_TMP_DIR: path.join(TMP, '_none5'),
      CLINE_TASKS_DIR: path.join(TMP, '_none6')
    },
    stdio: 'ignore'
  });
  return proc;
}

async function waitUp(port) {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/startup-status`);
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`App on port ${port} failed to start`);
}

let app1 = null;
let app2 = null;

try {
  // 1. Live remote fetch + sanitization + remote layout update
  app1 = startApp(APP_PORT_1, `http://127.0.0.1:${MOCK_PORT}/announcement.json`);
  await waitUp(APP_PORT_1);

  const a1 = await (await fetch(`http://127.0.0.1:${APP_PORT_1}/api/announcement`)).json();
  if (a1.source !== 'remote' || a1.data.id !== 'remote-v1') {
    throw new Error(`Expected remote-v1, got ${JSON.stringify(a1)}`);
  }
  if (a1.data.adCard.url !== 'https://compare.mitaaita.com/') {
    throw new Error(`Unsafe javascript: adCard URL was not sanitized: ${a1.data.adCard.url}`);
  }
  const imgBlocks = a1.data.blocks.filter((b) => b.type === 'image');
  if (imgBlocks.length !== 1 || imgBlocks[0].src !== 'https://compare.mitaaita.com/og.png') {
    throw new Error(`Unsafe image block was not filtered cleanly: ${JSON.stringify(imgBlocks)}`);
  }

  // Simulate remote maintainer editing announcement.json -> V2
  currentRemotePayload = {
    ...currentRemotePayload,
    id: 'remote-v2',
    title: '🎉 远程热改版公告 V2',
    confirmText: '明白啦'
  };
  const a2 = await (await fetch(`http://127.0.0.1:${APP_PORT_1}/api/announcement?refresh=1`)).json();
  if (a2.source !== 'remote' || a2.data.id !== 'remote-v2' || a2.data.title !== '🎉 远程热改版公告 V2') {
    throw new Error(`Expected refreshed remote-v2, got ${JSON.stringify(a2)}`);
  }

  // Verify removed dangerous endpoints return 404
  const updRes = await fetch(`http://127.0.0.1:${APP_PORT_1}/api/update/status`);
  const syncRes = await fetch(`http://127.0.0.1:${APP_PORT_1}/api/sync-bank`, { method: 'POST' });
  const clipRes = await fetch(`http://127.0.0.1:${APP_PORT_1}/api/clipboard`);
  if (updRes.status !== 404 || syncRes.status !== 404 || clipRes.status !== 404) {
    throw new Error(`Expected removed endpoints to return 404, got update=${updRes.status}, sync=${syncRes.status}, clip=${clipRes.status}`);
  }

  // Verify HTML enforces always-show announcement (no permanent hide button, no update modal)
  const html = await (await fetch(`http://127.0.0.1:${APP_PORT_1}/`)).text();
  if (html.includes('btn-welcome-never') || html.includes('update-modal') || html.includes('update-banner')) {
    throw new Error('Found forbidden hidden-forever button or legacy update modal in HTML');
  }

  app1.kill();
  app1 = null;
  mockServer.close();

  // 2. Offline fallback test: unreachable URL must gracefully fall back to cached remote-v2!
  app2 = startApp(APP_PORT_2, 'http://127.0.0.1:18999/offline.json');
  await waitUp(APP_PORT_2);
  const a3 = await (await fetch(`http://127.0.0.1:${APP_PORT_2}/api/announcement`)).json();
  if (a3.source !== 'cache' || a3.data.id !== 'remote-v2') {
    throw new Error(`Expected offline cache fallback to remote-v2, got ${JSON.stringify(a3)}`);
  }

  console.log('[announcement-e2e] Remote rich layout fetch V1 -> live refresh V2 -> unsafe URL filtering -> removed endpoints 404 -> offline cache fallback ALL PASSED!');
} finally {
  try { app1?.kill(); } catch {}
  try { app2?.kill(); } catch {}
  try { mockServer.close(); } catch {}
  await new Promise((r) => setTimeout(r, 350));
  await fs.rm(TMP, { recursive: true, force: true }).catch(() => {});
}
