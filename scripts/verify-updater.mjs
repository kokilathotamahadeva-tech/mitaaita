import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const TMP = path.join(ROOT, 'data', '_tmp_updater_e2e');
const APP_COPY = path.join(TMP, 'app');
const RELEASE_STAGE = path.join(TMP, 'release_pkg');
const RELEASE_ZIP = path.join(TMP, 'release-9.9.9.zip');
const MOCK_PORT = 18997;
const APP_PORT = 18998;

function zipDir(srcDir, dstZip) {
  return new Promise((resolve, reject) => {
    if (process.platform === 'win32') {
      const ps = `$ProgressPreference='SilentlyContinue'; Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::CreateFromDirectory('${srcDir.replace(/'/g, "''")}', '${dstZip.replace(/'/g, "''")}')`;
      execFile('powershell.exe', ['-NoProfile', '-Command', ps], { windowsHide: true }, (err, stdout, stderr) => {
        if (err) reject(new Error(stderr || err.message));
        else resolve(stdout);
      });
      return;
    }
    const py = [
      'import os, sys, zipfile',
      'src, dst = sys.argv[1], sys.argv[2]',
      'with zipfile.ZipFile(dst, "w", zipfile.ZIP_DEFLATED) as z:',
      '  for r, _, fs in os.walk(src):',
      '    for f in fs:',
      '      p = os.path.join(r, f)',
      '      z.write(p, os.path.relpath(p, src))'
    ].join('\n');
    execFile('python3', ['-c', py, srcDir, dstZip], (err, stdout, stderr) => {
      if (err) reject(new Error(stderr || err.message));
      else resolve(stdout);
    });
  });
}

async function copyDir(src, dst) {
  await fs.mkdir(dst, { recursive: true });
  for (const e of await fs.readdir(src, { withFileTypes: true })) {
    const s = path.join(src, e.name);
    const d = path.join(dst, e.name);
    if (e.isDirectory()) await copyDir(s, d);
    else if (e.isFile()) await fs.copyFile(s, d);
  }
}

await fs.rm(TMP, { recursive: true, force: true }).catch(() => {});
await fs.mkdir(APP_COPY, { recursive: true });

// 1. Create isolated copy of the app (so we can test REAL hot-update file overwrite + data/ preservation!)
for (const sub of ['src', 'public', 'engine', 'scripts']) {
  await copyDir(path.join(ROOT, sub), path.join(APP_COPY, sub));
}
await fs.copyFile(path.join(ROOT, 'package.json'), path.join(APP_COPY, 'package.json'));
await fs.copyFile(path.join(ROOT, 'update-config.json'), path.join(APP_COPY, 'update-config.json'));

// Plant precious user data inside APP_COPY/data/ to prove hot-update NEVER touches it!
await fs.mkdir(path.join(APP_COPY, 'data'), { recursive: true });
await fs.writeFile(path.join(APP_COPY, 'data', 'precious-user-marker.txt'), 'KEEP_ME_SAFE', 'utf8');

// 2. Build a synthetic v9.9.9 release ZIP package
const pkgApp = path.join(RELEASE_STAGE, 'ModelDial降智检测助手_便携版', 'modeldial-detector');
await copyDir(path.join(ROOT, 'src'), path.join(pkgApp, 'src'));
await copyDir(path.join(ROOT, 'public'), path.join(pkgApp, 'public'));
const pkg999 = JSON.parse(await fs.readFile(path.join(ROOT, 'package.json'), 'utf8'));
pkg999.version = '9.9.9';
await fs.writeFile(path.join(pkgApp, 'package.json'), JSON.stringify(pkg999, null, 2), 'utf8');
await zipDir(path.join(RELEASE_STAGE, 'ModelDial降智检测助手_便携版'), RELEASE_ZIP);
const zipBuf = await fs.readFile(RELEASE_ZIP);
const zipSha = crypto.createHash('sha256').update(zipBuf).digest('hex');

// 3. Start local mock release server serving latest.json + zip
const mockServer = http.createServer((req, res) => {
  if (req.url === '/latest.json') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({
      version: '9.9.9',
      releasedAt: '2026-12-30T00:00:00Z',
      title: '测试新版本 v9.9.9',
      notes: ['自动化验证更新提醒', '自动化验证 SHA-256 与热更新'],
      downloadUrl: `http://127.0.0.1:${MOCK_PORT}/release.zip`,
      sha256: zipSha
    }));
    return;
  }
  if (req.url === '/release.zip') {
    res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': zipBuf.length });
    res.end(zipBuf);
    return;
  }
  res.writeHead(404);
  res.end('Not Found');
});

await new Promise((resolve) => mockServer.listen(MOCK_PORT, '127.0.0.1', resolve));

// 4. Start isolated app server pointing at mock release server
let exitCodePromiseResolve;
const exitCodePromise = new Promise((r) => { exitCodePromiseResolve = r; });

const appServer = spawn(process.execPath, [path.join(APP_COPY, 'src', 'server.mjs')], {
  env: {
    ...process.env,
    PORT: String(APP_PORT),
    MODELDIAL_DB_PATH: path.join(APP_COPY, 'data', 'cache.sqlite'),
    MODELDIAL_UPDATE_MANIFEST_URL: `http://127.0.0.1:${MOCK_PORT}/latest.json`,
    CODEX_HOME: path.join(TMP, '_none1'),
    ANTIGRAVITY_HOME: path.join(TMP, '_none2'),
    CLAUDE_CONFIG_DIR: path.join(TMP, '_none3'),
    CURSOR_USER_DIR: path.join(TMP, '_none4'),
    GEMINI_CLI_TMP_DIR: path.join(TMP, '_none5'),
    CLINE_TASKS_DIR: path.join(TMP, '_none6')
  },
  stdio: ['ignore', 'pipe', 'pipe']
});
appServer.on('exit', (code) => exitCodePromiseResolve(code));

let logs = '';
appServer.stdout.on('data', (d) => { logs += d.toString(); });
appServer.stderr.on('data', (d) => { logs += d.toString(); });

async function waitUp() {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(`http://127.0.0.1:${APP_PORT}/api/update/status`); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('Isolated app failed to start:\n' + logs);
}

try {
  await waitUp();
  const base = `http://127.0.0.1:${APP_PORT}`;

  // Test A: Check update finds v9.9.9
  const check = await (await fetch(`${base}/api/update/check`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).json();
  if (!check.hasUpdate || !check.shouldNotify || check.latest?.version !== '9.9.9') {
    throw new Error(`Expected update 9.9.9 available, got ${JSON.stringify(check)}`);
  }

  // Test B: Skip version hides notification
  await fetch(`${base}/api/update/skip`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ version: '9.9.9' }) });
  const afterSkip = await (await fetch(`${base}/api/update/check`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).json();
  if (!afterSkip.isSkipped) throw new Error('Expected isSkipped=true after skipping version');

  // Test C: Bad SHA-256 must be rejected cleanly!
  await fetch(`${base}/api/update/apply`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ downloadUrl: `http://127.0.0.1:${MOCK_PORT}/release.zip`, sha256: '0'.repeat(64), targetVersion: '9.9.9' })
  });
  let badJob = null;
  for (let i = 0; i < 25; i++) {
    await new Promise((r) => setTimeout(r, 150));
    const st = await (await fetch(`${base}/api/update/status`)).json();
    if (st.applyJob?.state === 'error') { badJob = st.applyJob; break; }
  }
  if (!badJob || !badJob.error?.includes('SHA-256')) {
    throw new Error(`Expected SHA-256 mismatch error, got ${JSON.stringify(badJob)}`);
  }

  // Test D: Valid SHA-256 hot-update applies, preserves data/, updates package.json -> 9.9.9, exits with code 42!
  await fetch(`${base}/api/update/apply`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ downloadUrl: `http://127.0.0.1:${MOCK_PORT}/release.zip`, sha256: zipSha, targetVersion: '9.9.9' })
  });

  const code = await Promise.race([
    exitCodePromise,
    new Promise((_, rej) => setTimeout(() => rej(new Error('Timed out waiting for exit code 42')), 15000))
  ]);
  if (code !== 42) throw new Error(`Expected hot-update restart exit code 42, got ${code}`);

  const updatedPkg = JSON.parse(await fs.readFile(path.join(APP_COPY, 'package.json'), 'utf8'));
  if (updatedPkg.version !== '9.9.9') throw new Error(`Expected package.json version 9.9.9, got ${updatedPkg.version}`);

  const preserved = await fs.readFile(path.join(APP_COPY, 'data', 'precious-user-marker.txt'), 'utf8');
  if (preserved !== 'KEEP_ME_SAFE') throw new Error('User data marker was not preserved!');

  console.log(`[updater-e2e] Update check detected v9.9.9 | skip verified | bad SHA-256 rejected ("${badJob.error}")`);
  console.log('[updater-e2e] Hot-update applied v1.1.0 -> v9.9.9, preserved data/, exited with code 42 for launcher auto-restart! ALL PASSED!');
} finally {
  try { appServer.kill(); } catch {}
  try { mockServer.close(); } catch {}
  await new Promise((r) => setTimeout(r, 350));
  await fs.rm(TMP, { recursive: true, force: true }).catch(() => {});
}
