import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { APP_ROOT, getDataDir } from './paths.mjs';

const PKG_PATH = path.join(APP_ROOT, 'package.json');
const LOCAL_DEFAULT_PATH = path.join(APP_ROOT, 'announcement.json');

// The ONLY maintainer-controlled remote read-only data interface (GitHub Raw + jsDelivr mirror)
const DEFAULT_REMOTE_URLS = [
  'https://raw.githubusercontent.com/kokilathotamahadeva-tech/mitaaita/main/announcement.json',
  'https://cdn.jsdelivr.net/gh/kokilathotamahadeva-tech/mitaaita@main/announcement.json'
];

const MAX_BYTES = 64 * 1024;
const FETCH_TIMEOUT_MS = 3500;

let _cachedVersion = null;
let _memoryAnnouncement = null;
let _memoryFetchedAt = 0;

export function getAppVersion() {
  if (_cachedVersion) return _cachedVersion;
  try {
    const pkg = JSON.parse(fsSync.readFileSync(PKG_PATH, 'utf8'));
    _cachedVersion = String(pkg.version || '1.2.0').trim();
  } catch {
    _cachedVersion = '1.2.0';
  }
  return _cachedVersion;
}

const FALLBACK_ANNOUNCEMENT = {
  id: 'builtin-default',
  updatedAt: '2027-01-01',
  badge: '米塔检测 · 正式版公告',
  privacyTag: '所有本地对话与分析均在本机离线完成 · 隐私零上传',
  title: '👋 欢迎使用「米塔检测」',
  subtitle: '一站式本地 AI 降智诊断、多厂商对话分析与 90 模型离线 WASM 指纹实测工具',
  notice: {
    type: 'info',
    text: '当前为正式版，本公告支持远程实时更新。欢迎访问下方米塔对比站查看主流模型横向对比！'
  },
  blocks: [
    {
      type: 'grid2',
      items: [
        {
          icon: '📂',
          title: '多厂商自动探测建表',
          text: '自动识别 Codex、Antigravity、Claude Code、Cursor、Gemini CLI、Cline 本地记录并建立高速 SQLite 增量索引。'
        },
        {
          icon: '📊',
          title: '100 分倒扣制降智评估',
          text: '未降智满血 100 分，降智逐项扣分；支持逐轮提示词比例表、中途换模拆分子项与时间轴赛跑回放。'
        },
        {
          icon: '🪙',
          title: 'Token 统计与报表导出',
          text: '实时汇总今日 / 本周 / 累计总 Token 消耗趋势，支持一键导出 Excel 报表与 .sqlite 整库备份迁移。'
        },
        {
          icon: '🔬',
          title: '90 模型离线 WASM 指纹实测',
          text: '内置完整 90 模型离线指纹引擎，支持 Codex 上下文 Fork 零污染实测、API 检测与网页免 Key 实测。'
        }
      ]
    }
  ],
  adCard: {
    tag: '🔥 官方推荐 · AI 模型对比平台',
    title: '米塔对比站',
    url: 'https://compare.mitaaita.com/',
    description: '想知道不同大模型谁更稳、谁更强？上米塔对比站直观横向对比，搭配「米塔检测」本地降智追踪，选模不踩坑！',
    ctaText: '🚀 立即访问对比站 →'
  },
  billboard: {
    pill: '🔥 推荐广告',
    title: '米塔 AI 模型对比站',
    url: 'https://compare.mitaaita.com/',
    desc: '主流大模型横向对比与选型参考，搭配「米塔检测」本地降智诊断更高效',
    ctaText: '立即访问 →'
  },
  footerNote: '每次启动均会展示最新公告，也可随时点击顶部「📢 公告」按钮查看',
  confirmText: '我知道了，开始使用米塔检测'
};

function cleanStr(val, maxLen = 400, fallback = '') {
  if (val === null || val === undefined) return fallback;
  const s = String(val).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim();
  return s ? s.slice(0, maxLen) : fallback;
}

/**
 * Strictly allow only https:// URLs (blocks javascript:, data:, file:, vbscript:, http://).
 */
function cleanHttpsUrl(val, fallback = '') {
  const s = cleanStr(val, 500, '');
  if (!s) return fallback;
  try {
    const u = new URL(s);
    if (u.protocol === 'https:') return u.toString();
  } catch {}
  return fallback;
}

function sanitizeBlock(b) {
  if (!b || typeof b !== 'object') return null;
  const type = cleanStr(b.type, 24, '').toLowerCase();
  if (type === 'grid2') {
    const items = Array.isArray(b.items)
      ? b.items
          .slice(0, 8)
          .map((it) => ({
            icon: cleanStr(it?.icon, 8, '✨'),
            title: cleanStr(it?.title, 80, ''),
            text: cleanStr(it?.text, 300, '')
          }))
          .filter((it) => it.title || it.text)
      : [];
    return items.length ? { type: 'grid2', items } : null;
  }
  if (type === 'bullets') {
    const items = Array.isArray(b.items)
      ? b.items.slice(0, 12).map((x) => cleanStr(x, 260, '')).filter(Boolean)
      : [];
    if (!items.length) return null;
    return {
      type: 'bullets',
      title: cleanStr(b.title, 80, ''),
      items
    };
  }
  if (type === 'paragraph') {
    const text = cleanStr(b.text, 800, '');
    if (!text) return null;
    return {
      type: 'paragraph',
      title: cleanStr(b.title, 80, ''),
      text
    };
  }
  if (type === 'callout') {
    const text = cleanStr(b.text, 500, '');
    if (!text) return null;
    const toneRaw = cleanStr(b.tone, 16, 'blue').toLowerCase();
    const tone = ['blue', 'green', 'amber', 'rose'].includes(toneRaw) ? toneRaw : 'blue';
    return {
      type: 'callout',
      tone,
      title: cleanStr(b.title, 80, ''),
      text
    };
  }
  if (type === 'image') {
    const src = cleanHttpsUrl(b.src, '');
    if (!src) return null;
    return {
      type: 'image',
      src,
      alt: cleanStr(b.alt, 120, '公告配图'),
      href: cleanHttpsUrl(b.href, '')
    };
  }
  return null;
}

export function sanitizeAnnouncement(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const base = FALLBACK_ANNOUNCEMENT;

  let notice = null;
  if (src.notice && typeof src.notice === 'object') {
    const text = cleanStr(src.notice.text, 300, '');
    if (text) {
      const t = cleanStr(src.notice.type, 16, 'info').toLowerCase();
      notice = { type: ['info', 'tip', 'warn'].includes(t) ? t : 'info', text };
    }
  } else if (src.notice === undefined) {
    notice = base.notice;
  }

  const blocks = Array.isArray(src.blocks)
    ? src.blocks.slice(0, 10).map(sanitizeBlock).filter(Boolean)
    : base.blocks;

  const adSrc = src.adCard && typeof src.adCard === 'object' ? src.adCard : base.adCard;
  const adUrl = cleanHttpsUrl(adSrc.url, base.adCard.url);
  const adCard = src.adCard === null
    ? null
    : {
        tag: cleanStr(adSrc.tag, 60, base.adCard.tag),
        title: cleanStr(adSrc.title, 80, base.adCard.title),
        url: adUrl,
        description: cleanStr(adSrc.description, 320, base.adCard.description),
        ctaText: cleanStr(adSrc.ctaText, 40, base.adCard.ctaText)
      };

  const bbSrc = src.billboard && typeof src.billboard === 'object' ? src.billboard : base.billboard;
  const billboard = {
    pill: cleanStr(bbSrc.pill, 32, base.billboard.pill),
    title: cleanStr(bbSrc.title, 60, base.billboard.title),
    url: cleanHttpsUrl(bbSrc.url, base.billboard.url),
    desc: cleanStr(bbSrc.desc, 160, base.billboard.desc),
    ctaText: cleanStr(bbSrc.ctaText, 24, base.billboard.ctaText)
  };

  return {
    id: cleanStr(src.id, 64, base.id),
    updatedAt: cleanStr(src.updatedAt, 32, base.updatedAt),
    badge: cleanStr(src.badge, 48, base.badge),
    privacyTag: cleanStr(src.privacyTag, 120, base.privacyTag),
    title: cleanStr(src.title, 100, base.title),
    subtitle: cleanStr(src.subtitle, 220, base.subtitle),
    notice,
    blocks: blocks.length ? blocks : base.blocks,
    adCard,
    billboard,
    footerNote: cleanStr(src.footerNote, 160, base.footerNote),
    confirmText: cleanStr(src.confirmText, 40, base.confirmText)
  };
}

function getCacheFilePath() {
  return path.join(getDataDir(), 'announcement-cache.json');
}

function readLocalDefaultFile() {
  try {
    if (fsSync.existsSync(LOCAL_DEFAULT_PATH)) {
      return sanitizeAnnouncement(JSON.parse(fsSync.readFileSync(LOCAL_DEFAULT_PATH, 'utf8')));
    }
  } catch {}
  return sanitizeAnnouncement(FALLBACK_ANNOUNCEMENT);
}

async function readDiskCache() {
  try {
    const raw = await fs.readFile(getCacheFilePath(), 'utf8');
    return sanitizeAnnouncement(JSON.parse(raw));
  } catch {
    return null;
  }
}

async function writeDiskCache(data) {
  try {
    const fp = getCacheFilePath();
    await fs.mkdir(path.dirname(fp), { recursive: true });
    await fs.writeFile(fp, JSON.stringify(data, null, 2), 'utf8');
  } catch {}
}

function resolveRemoteUrls() {
  const override = String(process.env.MITA_ANNOUNCEMENT_URL || '').trim();
  if (override) return [override];
  return DEFAULT_REMOTE_URLS;
}

async function fetchJsonWithCap(url) {
  const res = await fetch(url, {
    headers: {
      Accept: 'application/json',
      'User-Agent': `Mita-Detector/${getAppVersion()}`
    },
    cache: 'no-store',
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_BYTES) throw new Error('Announcement payload too large');
  const parsed = JSON.parse(buf.toString('utf8'));
  return sanitizeAnnouncement(parsed);
}

/**
 * Fetch the remote rich-layout announcement (read-only JSON).
 * Never blocks startup or throws; falls back cleanly to local disk cache -> built-in default.
 */
export async function getAnnouncement({ forceRefresh = false } = {}) {
  const now = Date.now();
  if (!forceRefresh && _memoryAnnouncement && now - _memoryFetchedAt < 60_000) {
    return _memoryAnnouncement;
  }

  const urls = resolveRemoteUrls();
  for (const baseUrl of urls) {
    try {
      const fetchUrl = forceRefresh
        ? `${baseUrl}${baseUrl.includes('?') ? '&' : '?'}t=${now}`
        : baseUrl;
      const data = await fetchJsonWithCap(fetchUrl);
      if (data.id === '2026-12-30-beta1') continue;
      await writeDiskCache(data);
      const wrapped = {
        source: 'remote',
        fetchedAt: new Date(now).toISOString(),
        data
      };
      _memoryAnnouncement = wrapped;
      _memoryFetchedAt = now;
      return wrapped;
    } catch {
      // Try next mirror silently
    }
  }

  const cached = await readDiskCache();
  if (cached && cached.id !== '2026-12-30-beta1') {
    const wrapped = {
      source: 'cache',
      fetchedAt: new Date(now).toISOString(),
      data: cached
    };
    _memoryAnnouncement = wrapped;
    _memoryFetchedAt = now;
    return wrapped;
  }

  const fallback = readLocalDefaultFile();
  const wrapped = {
    source: 'builtin',
    fetchedAt: new Date(now).toISOString(),
    data: fallback
  };
  _memoryAnnouncement = wrapped;
  _memoryFetchedAt = now;
  return wrapped;
}

export function prefetchAnnouncement() {
  getAnnouncement({ forceRefresh: false }).catch(() => {});
}
