import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const gunzip = promisify(zlib.gunzip);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const ENGINE_DIR = path.join(ROOT, 'engine', 'fingerprint-v1');
const BASELINES_DIR = path.join(ROOT, 'engine', 'baselines');

const BASE_URL = 'https://modeldial.com/fingerprint-v1';

const MODULE_FILES = [
  'NOTICE.txt',
  'asset-manifest.json',
  'rules.json',
  'scorer.mjs',
  'asset-loader.mjs',
  'rerank-runtime.mjs',
  'vendor/shared-detector.mjs',
  'vendor/rerank.mjs',
  'vendor/rerank-wasm.mjs',
  'vendor/positional.mjs',
  'vendor/detector-codec.mjs',
  'vendor/fingerprint-core.mjs',
  'vendor/modeltrace-core.mjs',
  'data/primary.json'
];

const GZIPPED_DATA_FILES = [
  { remote: 'data/detector.bin.gz', fallbackRemote: 'data/detector.bin', local: 'data/detector.bin' },
  { remote: 'data/modeltrace.json.gz', fallbackRemote: 'data/modeltrace.json', local: 'data/modeltrace.json' }
];

const BASELINE_FILES = [
  { url: 'https://modeldial.com/model-detector/fulfillment-baselines.json', local: 'fulfillment-baselines.json' },
  { url: 'https://modeldial.com/model-detector/ability-baselines.json', local: 'ability-baselines.json' },
  { url: 'https://modeldial.com/api/status/summary', local: 'status-summary.json' }
];

async function fetchBuffer(url) {
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'ModelDial-Detector-Desktop/1.0'
    }
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} for ${url}`);
  }
  const ab = await res.arrayBuffer();
  return Buffer.from(ab);
}

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

async function ensureDir(filePath) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
}

export async function syncFingerprintBank({ log = console.log } = {}) {
  log('[sync] Fetching ModelDial fingerprint-v1 manifest & modules...');
  const downloaded = [];

  for (const rel of MODULE_FILES) {
    const url = `${BASE_URL}/${rel}`;
    const dest = path.join(ENGINE_DIR, rel);
    const buf = await fetchBuffer(url);
    await ensureDir(dest);
    await fs.writeFile(dest, buf);
    downloaded.push({ file: rel, bytes: buf.length });
    log(`  ✓ ${rel} (${buf.length.toLocaleString()} bytes)`);
  }

  let manifest = null;
  try {
    manifest = JSON.parse(await fs.readFile(path.join(ENGINE_DIR, 'asset-manifest.json'), 'utf8'));
  } catch {
    manifest = null;
  }

  for (const item of GZIPPED_DATA_FILES) {
    const dest = path.join(ENGINE_DIR, item.local);
    let rawBuf;
    try {
      const gzBuf = await fetchBuffer(`${BASE_URL}/${item.remote}`);
      // Check gzip magic bytes 1f 8b (fetch may auto-decompress if Content-Encoding: gzip)
      if (gzBuf.length >= 2 && gzBuf[0] === 0x1f && gzBuf[1] === 0x8b) {
        rawBuf = await gunzip(gzBuf);
      } else {
        rawBuf = gzBuf;
      }
      log(`  ✓ ${item.remote} -> ${item.local} (${rawBuf.length.toLocaleString()} bytes)`);
    } catch {
      rawBuf = await fetchBuffer(`${BASE_URL}/${item.fallbackRemote}`);
      log(`  ✓ ${item.fallbackRemote} (${rawBuf.length.toLocaleString()} bytes)`);
    }
    if (manifest?.assets?.[item.local]?.sha256) {
      const expected = manifest.assets[item.local].sha256;
      const actual = sha256(rawBuf);
      if (expected !== actual) {
        throw new Error(`SHA-256 mismatch for ${item.local}: expected ${expected}, got ${actual}`);
      }
      log(`    SHA-256 verified: ${actual.slice(0, 16)}...`);
    }
    await ensureDir(dest);
    await fs.writeFile(dest, rawBuf);
    downloaded.push({ file: item.local, bytes: rawBuf.length });
  }

  for (const b of BASELINE_FILES) {
    try {
      const buf = await fetchBuffer(b.url);
      const dest = path.join(BASELINES_DIR, b.local);
      await ensureDir(dest);
      await fs.writeFile(dest, buf);
      log(`  ✓ baselines/${b.local} (${buf.length.toLocaleString()} bytes)`);
    } catch (err) {
      log(`  ! Optional baseline ${b.local} skipped: ${err.message}`);
    }
  }

  const primary = JSON.parse(await fs.readFile(path.join(ENGINE_DIR, 'data', 'primary.json'), 'utf8'));
  const meta = {
    syncedAt: new Date().toISOString(),
    builtAt: primary.built_at || null,
    modelCount: Array.isArray(primary.models) ? primary.models.length : 0,
    files: downloaded.length
  };
  await fs.writeFile(path.join(ENGINE_DIR, 'sync-meta.json'), JSON.stringify(meta, null, 2), 'utf8');
  log(`[sync] Done! ${meta.modelCount} models ready (built_at: ${meta.builtAt}).`);
  return meta;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  syncFingerprintBank().catch((err) => {
    console.error('[sync] Failed:', err);
    process.exit(1);
  });
}
