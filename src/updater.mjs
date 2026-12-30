import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { APP_ROOT, getDataDir, isAppRootWritable } from './paths.mjs';

const ROOT = APP_ROOT;
const DEFAULT_CONFIG_PATH = path.join(ROOT, 'update-config.json');
const USER_SETTINGS_PATH = path.join(getDataDir(), 'update-settings.json');
const PKG_PATH = path.join(ROOT, 'package.json');

let _cachedVersion = null;
let _lastCheckResult = null;
let _activeApplyJob = null;

export function getAppVersion() {
  if (_cachedVersion) return _cachedVersion;
  try {
    const pkg = JSON.parse(fsSync.readFileSync(PKG_PATH, 'utf8'));
    _cachedVersion = String(pkg.version || '1.0.0').trim();
  } catch {
    _cachedVersion = '1.0.0';
  }
  return _cachedVersion;
}

export function compareSemver(a, b) {
  const split = (v) => {
    const clean = String(v || '0.0.0').trim().replace(/^v/i, '');
    const dash = clean.indexOf('-');
    const core = (dash >= 0 ? clean.slice(0, dash) : clean).split('.').map((x) => Number(x) || 0);
    const pre = dash >= 0 ? clean.slice(dash + 1) : '';
    return { core, pre };
  };
  const pa = split(a);
  const pb = split(b);
  const len = Math.max(pa.core.length, pb.core.length, 3);
  for (let i = 0; i < len; i++) {
    const da = pa.core[i] || 0;
    const db = pb.core[i] || 0;
    if (da > db) return 1;
    if (da < db) return -1;
  }
  // Same core version: stable (no prerelease) > prerelease
  if (!pa.pre && !pb.pre) return 0;
  if (!pa.pre && pb.pre) return 1;
  if (pa.pre && !pb.pre) return -1;
  const ta = pa.pre.split('.');
  const tb = pb.pre.split('.');
  const plen = Math.max(ta.length, tb.length);
  for (let i = 0; i < plen; i++) {
    const xa = ta[i] ?? '';
    const xb = tb[i] ?? '';
    const na = Number(xa);
    const nb = Number(xb);
    if (!Number.isNaN(na) && !Number.isNaN(nb) && xa !== '' && xb !== '') {
      if (na > nb) return 1;
      if (na < nb) return -1;
    } else if (xa !== xb) {
      return xa > xb ? 1 : -1;
    }
  }
  return 0;
}

export async function readUpdateSettings() {
  let defaults = {
    channel: 'stable',
    manifestUrl: '',
    githubRepo: '',
    githubToken: '',
    autoCheckOnStartup: true,
    checkIntervalHours: 6,
    skippedVersion: '',
    lastCheckedAt: null
  };
  try {
    const raw = await fs.readFile(DEFAULT_CONFIG_PATH, 'utf8');
    defaults = { ...defaults, ...JSON.parse(raw) };
  } catch {}

  try {
    const userRaw = await fs.readFile(USER_SETTINGS_PATH, 'utf8');
    const user = JSON.parse(userRaw);
    defaults = { ...defaults, ...user };
  } catch {}

  if (process.env.MODELDIAL_UPDATE_MANIFEST_URL) {
    defaults.manifestUrl = process.env.MODELDIAL_UPDATE_MANIFEST_URL.trim();
  }
  if (process.env.MODELDIAL_UPDATE_GITHUB_REPO) {
    defaults.githubRepo = process.env.MODELDIAL_UPDATE_GITHUB_REPO.trim();
  }
  return defaults;
}

export async function saveUpdateSettings(patch = {}) {
  const current = await readUpdateSettings();
  const next = {
    channel: patch.channel !== undefined ? String(patch.channel || 'stable').trim() : current.channel,
    manifestUrl: patch.manifestUrl !== undefined ? String(patch.manifestUrl || '').trim() : current.manifestUrl,
    githubRepo: patch.githubRepo !== undefined ? String(patch.githubRepo || '').trim() : current.githubRepo,
    githubToken: patch.githubToken !== undefined ? String(patch.githubToken || '').trim() : current.githubToken,
    autoCheckOnStartup: patch.autoCheckOnStartup !== undefined ? Boolean(patch.autoCheckOnStartup) : current.autoCheckOnStartup,
    checkIntervalHours: patch.checkIntervalHours !== undefined ? Math.max(1, Number(patch.checkIntervalHours) || 6) : current.checkIntervalHours,
    skippedVersion: patch.skippedVersion !== undefined ? String(patch.skippedVersion || '').trim() : current.skippedVersion,
    lastCheckedAt: patch.lastCheckedAt !== undefined ? patch.lastCheckedAt : current.lastCheckedAt
  };
  await fs.mkdir(path.dirname(USER_SETTINGS_PATH), { recursive: true });
  await fs.writeFile(USER_SETTINGS_PATH, JSON.stringify(next, null, 2), 'utf8');
  return next;
}

function normalizeNotes(notes) {
  if (Array.isArray(notes)) return notes.map((x) => String(x || '').trim()).filter(Boolean);
  if (typeof notes === 'string') {
    return notes
      .split(/\r?\n/)
      .map((l) => l.replace(/^[-*•\s]+/, '').trim())
      .filter(Boolean)
      .slice(0, 12);
  }
  return [];
}

function getCurrentPlatformKey() {
  const p = process.platform;
  const a = process.arch === 'arm64' ? 'arm64' : 'x64';
  return `${p}-${a}`;
}

function escapeRegExp(s) {
  return String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function extractShaForAsset(body, assetName) {
  const text = String(body || '');
  if (assetName) {
    const namedRe = new RegExp(`${escapeRegExp(assetName)}[^a-f0-9]{0,24}([a-f0-9]{64})`, 'i');
    const m1 = text.match(namedRe);
    if (m1) return m1[1].toLowerCase();
    const revRe = new RegExp(`([a-f0-9]{64})\\s+\\*?${escapeRegExp(assetName)}`, 'i');
    const m2 = text.match(revRe);
    if (m2) return m2[1].toLowerCase();
  }
  const fallback = text.match(/sha256[:\s`]+([a-f0-9]{64})/i);
  return fallback ? fallback[1].toLowerCase() : '';
}

function pickPlatformAssets(assets) {
  const list = Array.isArray(assets) ? assets : [];
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
  if (process.platform === 'darwin') {
    const hot = list.find((a) => new RegExp(`macOS-${arch}.*\\.tar\\.gz$`, 'i').test(a.name || ''))
      || list.find((a) => /macOS.*\.tar\.gz$/i.test(a.name || ''))
      || list.find((a) => /\.zip$/i.test(a.name || ''))
      || null;
    const inst = list.find((a) => new RegExp(`macOS-${arch}.*\\.dmg$`, 'i').test(a.name || ''))
      || list.find((a) => /\.dmg$/i.test(a.name || ''))
      || hot;
    return { hotAsset: hot, installerAsset: inst };
  }
  if (process.platform === 'linux') {
    const hot = list.find((a) => new RegExp(`Linux-${arch}.*\\.tar\\.gz$`, 'i').test(a.name || ''))
      || list.find((a) => /Linux.*\.tar\.gz$/i.test(a.name || ''))
      || list.find((a) => /\.zip$/i.test(a.name || ''))
      || null;
    const inst = list.find((a) => new RegExp(`Linux-${arch}.*\\.deb$`, 'i').test(a.name || ''))
      || list.find((a) => /\.deb$/i.test(a.name || ''))
      || hot;
    return { hotAsset: hot, installerAsset: inst };
  }
  const hot = list.find((a) => /Portable.*\.zip$/i.test(a.name || ''))
    || list.find((a) => /\.zip$/i.test(a.name || ''))
    || null;
  const inst = list.find((a) => /Setup.*\.exe$/i.test(a.name || ''))
    || list.find((a) => /\.exe$/i.test(a.name || ''))
    || null;
  return { hotAsset: hot, installerAsset: inst };
}

async function fetchManifestFromUrl(manifestUrl) {
  const res = await fetch(manifestUrl, {
    headers: {
      'Accept': 'application/json',
      'User-Agent': `Mita-Detector-Desktop/${getAppVersion()}`
    },
    signal: AbortSignal.timeout(9000)
  });
  if (!res.ok) throw new Error(`更新源返回 HTTP ${res.status}`);
  const data = await res.json();
  if (!data || !data.version) throw new Error('更新清单缺少 version 字段');
  const platEntry = data.platforms && typeof data.platforms === 'object'
    ? (data.platforms[getCurrentPlatformKey()] || null)
    : null;
  const downloadUrl = String(platEntry?.downloadUrl || data.downloadUrl || '').trim();
  const installerUrl = String(platEntry?.installerUrl || data.installerUrl || '').trim();
  const sha256 = String(platEntry?.sha256 || data.sha256 || '').trim().toLowerCase();
  return {
    sourceType: 'manifest',
    version: String(data.version).trim().replace(/^v/i, ''),
    releasedAt: data.releasedAt || data.publishedAt || null,
    title: data.title || `新版本 v${String(data.version).replace(/^v/i, '')}`,
    notes: normalizeNotes(data.notes || data.changelog || data.body),
    downloadUrl,
    installerUrl,
    requiresInstaller: Boolean(data.requiresInstaller) || !isAppRootWritable(),
    releasePageUrl: String(data.releasePageUrl || installerUrl || downloadUrl || '').trim(),
    sha256,
    mandatory: Boolean(data.mandatory),
    minVersion: data.minVersion || null
  };
}

async function fetchManifestFromGithub(repo, githubToken = '', channel = 'stable') {
  const cleanRepo = String(repo || '').trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\/+$/, '');
  if (!/^[^/]+\/[^/]+$/.test(cleanRepo)) {
    throw new Error('GitHub 仓库格式应为 owner/repo');
  }
  const useBeta = String(channel || '').toLowerCase() === 'beta';
  const url = useBeta
    ? `https://api.github.com/repos/${cleanRepo}/releases?per_page=5`
    : `https://api.github.com/repos/${cleanRepo}/releases/latest`;
  const headers = {
    'Accept': 'application/vnd.github+json',
    'User-Agent': `Mita-Detector-Desktop/${getAppVersion()}`
  };
  if (githubToken) headers['Authorization'] = `Bearer ${githubToken}`;
  const res = await fetch(url, {
    headers,
    signal: AbortSignal.timeout(9000)
  });
  if (!res.ok) {
    if (res.status === 404 && !githubToken) {
      throw new Error('未找到公开发布版本（HTTP 404；若为私有仓库请填写只读 GitHub Token，或改用自定义 latest.json 链接）');
    }
    throw new Error(`GitHub Releases 返回 HTTP ${res.status}`);
  }
  const payload = await res.json();
  const rel = Array.isArray(payload)
    ? (payload.find((r) => !r.draft) || null)
    : payload;
  if (!rel) throw new Error('未找到已发布的版本');
  const ver = String(rel.tag_name || rel.name || '').trim().replace(/^v/i, '');
  if (!ver) throw new Error('GitHub Release 缺少版本号 tag_name');
  const assets = Array.isArray(rel.assets) ? rel.assets : [];
  const { hotAsset, installerAsset } = pickPlatformAssets(assets);
  const sha = extractShaForAsset(rel.body, hotAsset?.name || '');
  // Private repo asset download uses the API asset URL with Accept: application/octet-stream
  const downloadUrl = githubToken && hotAsset?.url ? hotAsset.url : (hotAsset?.browser_download_url || '');
  return {
    sourceType: 'github',
    version: ver,
    releasedAt: rel.published_at || null,
    title: rel.name || `新版本 v${ver}`,
    notes: normalizeNotes(rel.body),
    downloadUrl,
    installerUrl: installerAsset?.browser_download_url || '',
    requiresInstaller: /\[requires-installer\]|需重新安装/i.test(String(rel.body || '')) || !isAppRootWritable(),
    releasePageUrl: rel.html_url || `https://github.com/${cleanRepo}/releases`,
    sha256: sha,
    mandatory: /\[mandatory\]|强制更新/i.test(String(rel.body || '')),
    minVersion: null
  };
}

export async function checkForUpdates({ manual = false, overrideManifestUrl = '', overrideGithubRepo = '' } = {}) {
  const currentVersion = getAppVersion();
  const settings = await readUpdateSettings();
  const manifestUrl = overrideManifestUrl || settings.manifestUrl || '';
  const githubRepo = overrideGithubRepo || settings.githubRepo || '';
  const githubToken = settings.githubToken || '';
  const checkedAt = new Date().toISOString();

  if (!manifestUrl && !githubRepo) {
    const res = {
      configured: false,
      status: 'unconfigured',
      currentVersion,
      hasUpdate: false,
      shouldNotify: false,
      latest: null,
      checkedAt,
      settings: { ...settings, githubToken: settings.githubToken ? '********' : '' },
      message: '尚未配置更新源（manifestUrl 或 GitHub 仓库），可在下方填写后保存生效。'
    };
    _lastCheckResult = res;
    return res;
  }

  try {
    const latest = manifestUrl
      ? await fetchManifestFromUrl(manifestUrl)
      : await fetchManifestFromGithub(githubRepo, githubToken, settings.channel);

    const hasUpdate = compareSemver(latest.version, currentVersion) > 0;
    const isSkipped = Boolean(settings.skippedVersion && compareSemver(settings.skippedVersion, latest.version) === 0 && !latest.mandatory);
    const shouldNotify = hasUpdate && (!isSkipped || manual);

    await saveUpdateSettings({ lastCheckedAt: checkedAt }).catch(() => {});

    const safeSettings = { ...settings, githubToken: settings.githubToken ? '********' : '', hasGithubToken: Boolean(settings.githubToken), lastCheckedAt: checkedAt };
    const res = {
      configured: true,
      status: hasUpdate ? 'update_available' : 'up_to_date',
      currentVersion,
      hasUpdate,
      isSkipped,
      shouldNotify,
      latest,
      checkedAt,
      settings: safeSettings,
      message: hasUpdate
        ? `发现新版本 v${latest.version}（当前 v${currentVersion}）`
        : `当前已是最新版本（v${currentVersion}）`
    };
    _lastCheckResult = res;
    return res;
  } catch (err) {
    const safeErrSettings = { ...settings, githubToken: settings.githubToken ? '********' : '', hasGithubToken: Boolean(settings.githubToken) };
    const res = {
      configured: true,
      status: 'error',
      currentVersion,
      hasUpdate: false,
      shouldNotify: false,
      latest: null,
      checkedAt,
      settings: safeErrSettings,
      error: err.message,
      message: `检查更新失败：${err.message}`
    };
    _lastCheckResult = res;
    return res;
  }
}

export async function getUpdateState() {
  const settings = await readUpdateSettings();
  const safeSettings = { ...settings, githubToken: settings.githubToken ? '********' : '', hasGithubToken: Boolean(settings.githubToken) };
  const currentVersion = getAppVersion();
  if (_lastCheckResult) {
    return {
      ..._lastCheckResult,
      currentVersion,
      settings: safeSettings,
      applyJob: _activeApplyJob
    };
  }
  return {
    configured: Boolean(settings.manifestUrl || settings.githubRepo),
    status: settings.manifestUrl || settings.githubRepo ? 'idle' : 'unconfigured',
    currentVersion,
    hasUpdate: false,
    shouldNotify: false,
    latest: null,
    checkedAt: settings.lastCheckedAt,
    settings: safeSettings,
    applyJob: _activeApplyJob
  };
}

export function scheduleBackgroundUpdateCheck() {
  setTimeout(async () => {
    try {
      const settings = await readUpdateSettings();
      if (!settings.autoCheckOnStartup) return;
      if (!settings.manifestUrl && !settings.githubRepo) return;
      await checkForUpdates({ manual: false });
    } catch {}
  }, 2400);
}

function execExtract(cmd, args) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { windowsHide: true, timeout: 120000 }, (err, stdout, stderr) => {
      if (err) reject(new Error(stderr?.trim() || err.message));
      else resolve(stdout);
    });
  });
}

async function extractArchive(archivePath, destDir) {
  if (/(\.tar\.gz|\.tgz)$/i.test(archivePath)) {
    await execExtract('tar', ['-xzf', archivePath, '-C', destDir]);
    return;
  }
  if (process.platform === 'win32') {
    const ps = `$ProgressPreference='SilentlyContinue'; Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::ExtractToDirectory('${archivePath.replace(/'/g, "''")}', '${destDir.replace(/'/g, "''")}')`;
    await execExtract('powershell.exe', ['-NoProfile', '-Command', ps]);
    return;
  }
  try {
    await execExtract('unzip', ['-oq', archivePath, '-d', destDir]);
  } catch {
    try {
      await execExtract('tar', ['-xf', archivePath, '-C', destDir]);
    } catch {
      await execExtract('python3', ['-m', 'zipfile', '-e', archivePath, destDir]);
    }
  }
}

async function findExtractedAppRoot(stageDir, depth = 0) {
  if (fsSync.existsSync(path.join(stageDir, 'src', 'server.mjs'))) return stageDir;
  if (depth >= 4) return null;

  let entries;
  try { entries = await fs.readdir(stageDir, { withFileTypes: true }); } catch { return null; }
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const found = await findExtractedAppRoot(path.join(stageDir, e.name), depth + 1);
    if (found) return found;
  }
  return null;
}

async function copyDirOverwrite(srcDir, dstDir) {
  await fs.mkdir(dstDir, { recursive: true });
  const entries = await fs.readdir(srcDir, { withFileTypes: true });
  for (const e of entries) {
    const src = path.join(srcDir, e.name);
    const dst = path.join(dstDir, e.name);
    if (e.isDirectory()) {
      await copyDirOverwrite(src, dst);
    } else if (e.isFile()) {
      await fs.copyFile(src, dst);
    }
  }
}

/**
 * Download release ZIP, verify SHA-256 (if provided), apply hot-update to src/public/engine/scripts/package.json
 * WITHOUT touching user's data/ directory (SQLite cache, profiles, history remain 100% intact!),
 * then exit with code 42 so native launcher Program.cs automatically restarts node.exe seamlessly!
 */
export async function applyHotUpdate({ downloadUrl = '', sha256 = '', targetVersion = '' } = {}) {
  if (_activeApplyJob && _activeApplyJob.state === 'running') {
    return _activeApplyJob;
  }

  const latest = _lastCheckResult?.latest || {};
  const url = String(downloadUrl || latest.downloadUrl || '').trim();
  const expectedSha = String(sha256 || latest.sha256 || '').trim().toLowerCase();
  const ver = String(targetVersion || latest.version || 'new').trim();
  if (!url) throw new Error('更新清单未提供可下载的 .zip 安装包地址（downloadUrl）');

  const job = {
    state: 'running',
    phase: 'downloading',
    progressPct: 5,
    targetVersion: ver,
    message: `正在下载 v${ver} 更新包...`,
    error: null,
    startedAt: new Date().toISOString()
  };
  _activeApplyJob = job;

  const updatesDir = path.join(getDataDir(), '_updates');
  const archiveExt = /(\.tar\.gz|\.tgz)(\?.*)?$/i.test(url) ? '.tar.gz' : '.zip';
  const zipPath = path.join(updatesDir, `update-${ver}${archiveExt}`);
  const stageDir = path.join(updatesDir, `stage-${Date.now()}`);

  // Run asynchronously so HTTP caller can poll progress smoothly
  (async () => {
    try {
      await fs.mkdir(updatesDir, { recursive: true });
      const settingsNow = await readUpdateSettings();
      const dlHeaders = { 'User-Agent': `ModelDial-Detector-Desktop/${getAppVersion()}` };
      if (settingsNow.githubToken && /api\.github\.com/i.test(url)) {
        dlHeaders['Authorization'] = `Bearer ${settingsNow.githubToken}`;
        dlHeaders['Accept'] = 'application/octet-stream';
      }
      const res = await fetch(url, {
        headers: dlHeaders,
        signal: AbortSignal.timeout(180000)
      });
      if (!res.ok) throw new Error(`下载更新包失败 (HTTP ${res.status})`);

      const totalBytes = Number(res.headers.get('content-length') || 0);
      const chunks = [];
      let received = 0;
      const hash = crypto.createHash('sha256');

      for await (const chunk of res.body) {
        const buf = Buffer.from(chunk);
        chunks.push(buf);
        hash.update(buf);
        received += buf.length;
        if (totalBytes > 0) {
          job.progressPct = Math.min(68, Math.max(8, Math.round((received / totalBytes) * 68)));
        }
      }

      const fullBuf = Buffer.concat(chunks);
      const actualSha = hash.digest('hex').toLowerCase();

      job.phase = 'verifying';
      job.progressPct = 72;
      job.message = '正在校验安装包完整性（SHA-256）...';

      if (expectedSha && actualSha !== expectedSha) {
        throw new Error(`SHA-256 校验不匹配！预期 ${expectedSha.slice(0, 12)}…，实际 ${actualSha.slice(0, 12)}…`);
      }

      await fs.writeFile(zipPath, fullBuf);

      job.phase = 'extracting';
      job.progressPct = 80;
      job.message = '正在解压更新包...';
      await fs.mkdir(stageDir, { recursive: true });
      await extractArchive(zipPath, stageDir);

      const extractedRoot = await findExtractedAppRoot(stageDir);
      if (!extractedRoot) {
        throw new Error('更新包内未找到有效的 modeldial-detector/src/server.mjs 目录结构');
      }

      job.phase = 'applying';
      job.progressPct = 90;
      job.message = '正在安全覆盖程序文件（完整保留本地数据与 SQLite 库）...';

      // NEVER touch ROOT/data! Only update code & engine directories + manifest files
      for (const sub of ['src', 'public', 'engine', 'scripts']) {
        const srcSub = path.join(extractedRoot, sub);
        if (fsSync.existsSync(srcSub)) {
          await copyDirOverwrite(srcSub, path.join(ROOT, sub));
        }
      }
      for (const f of ['package.json']) {
        const srcF = path.join(extractedRoot, f);
        if (fsSync.existsSync(srcF)) {
          await fs.copyFile(srcF, path.join(ROOT, f));
        }
      }
      // Update default update-config.json only if present
      const srcUpdCfg = path.join(extractedRoot, 'update-config.json');
      if (fsSync.existsSync(srcUpdCfg)) {
        await fs.copyFile(srcUpdCfg, DEFAULT_CONFIG_PATH);
      }

      // Clean up temporary staging files
      await fs.rm(stageDir, { recursive: true, force: true }).catch(() => {});
      await fs.rm(zipPath, { force: true }).catch(() => {});

      _cachedVersion = null;
      job.state = 'restarting';
      job.progressPct = 100;
      job.message = `✅ v${ver} 更新完成，正在自动重启本地服务...`;

      // Exit with code 42 so launcher/Program.cs automatically restarts node.exe seamlessly!
      setTimeout(() => process.exit(42), 650);
    } catch (err) {
      job.state = 'error';
      job.phase = 'error';
      job.error = err.message;
      job.message = `更新失败：${err.message}`;
      await fs.rm(stageDir, { recursive: true, force: true }).catch(() => {});
    }
  })();

  return job;
}
