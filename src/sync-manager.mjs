import { ADAPTERS, getAdapter } from './adapters/index.mjs';
import { getEngine } from './engine.mjs';
import { listRuns, getRunById, listProjectAudits } from './store.mjs';
import { sessionToProjectItem, runToProjectItem, buildPortfolioVisualData, computeTokenStats } from './projects.mjs';
import {
  getDb,
  getDbPath,
  getVendorRow,
  listVendorRows,
  setVendorCustomPath,
  upsertVendorSyncMeta,
  getVendorFingerprints,
  upsertConversationGraph,
  deleteMissingVendorConversations,
  clearVendorConversations,
  queryCachedConversations,
  getCachedConversationById,
  getDbTableCounts,
  upsertAuditRecord
} from './db.mjs';

let _bootSyncPromise = null;
let _lastSyncSummary = null;
let _firstBuildBanner = null;
const _lastVendorSyncAt = new Map();

let _liveSyncProgress = {
  running: false,
  finished: false,
  startedAt: 0,
  finishedAt: 0,
  completedCount: 0,
  totalCount: ADAPTERS.length,
  totalConversations: 0,
  detectedVendorCount: 0,
  isFirstBuild: false,
  currentVendor: '',
  error: null,
  vendors: ADAPTERS.map((a) => ({
    id: a.id,
    displayName: a.displayName,
    shortBadge: a.shortBadge,
    state: 'pending',
    convCount: 0,
    durationMs: 0
  }))
};

export function getLiveSyncProgress() {
  return {
    ..._liveSyncProgress,
    vendors: _liveSyncProgress.vendors.map((v) => ({ ...v }))
  };
}

const MIN_INCREMENTAL_COOLDOWN_MS = 5000;

export async function syncVendor(vendorId, { force = false, customDir = '' } = {}) {
  const adapter = getAdapter(vendorId);
  if (!adapter) throw new Error(`未知厂商适配器：${vendorId}`);

  const t0 = Date.now();
  getDb();

  const existingRow = getVendorRow(vendorId);
  const effectiveDir = customDir ? String(customDir).trim() : (existingRow?.custom_path || '');
  if (customDir !== undefined && customDir !== null && String(customDir).trim() !== '' && String(customDir).trim() !== (existingRow?.custom_path || '')) {
    setVendorCustomPath(vendorId, adapter.displayName, String(customDir).trim());
    force = true;
  }

  // Single-pass scan (avoids duplicating WAL SQLite copies across probe + listEntries!)
  const scanned = adapter.scan
    ? await adapter.scan(effectiveDir).catch(() => ({ available: false, detectedPath: effectiveDir, entries: [] }))
    : await (async () => {
        const probe = await adapter.probe(effectiveDir).catch(() => ({ available: false, detectedPath: effectiveDir }));
        const entries = probe.available ? await adapter.listEntries(effectiveDir).catch(() => []) : [];
        return { available: probe.available, detectedPath: probe.detectedPath, entries };
      })();
  const probe = { available: scanned.available, detectedPath: scanned.detectedPath };
  const entries = scanned.entries || [];

  if (force) {
    clearVendorConversations(vendorId);
  }

  const fingerprints = getVendorFingerprints(vendorId);
  const audits = vendorId === 'codex' ? await listProjectAudits().catch(() => ({})) : {};
  const engine = await getEngine();

  let added = 0;
  let updated = 0;
  let skipped = 0;
  const activeIds = new Set();

  for (const entry of entries) {
    const convId = String(entry.convId);
    const cached = fingerprints.get(convId);
    const hasBoundAudit = vendorId === 'codex' && entry.sessionId && audits[entry.sessionId];

    // Incremental fast-path: skip parsing if source file mtime + size + title are identical!
    const unchanged = !force && cached &&
      cached.source_mtime_ms === Math.round(entry.sourceMtimeMs || 0) &&
      cached.source_size === Math.round(entry.sourceSize || 0) &&
      (!entry.title || cached.title === entry.title) &&
      (!entry.recencyAtMs || Math.abs((cached.recency_at_ms || 0) - entry.recencyAtMs) < 1500);

    if (unchanged && !hasBoundAudit) {
      activeIds.add(convId);
      skipped += 1;
      continue;
    }

    try {
      const normalized = await adapter.parseEntry(entry, false);
      if (!normalized) continue;
      normalized.vendor = vendorId;
      normalized.id = convId;
      const boundAudit = vendorId === 'codex' ? (audits[normalized.sessionId] || null) : null;
      const projectObj = sessionToProjectItem(normalized, engine, boundAudit);

      upsertConversationGraph(projectObj, {
        sourcePath: entry.sourcePath || '',
        sourceMtimeMs: entry.sourceMtimeMs || 0,
        sourceSize: entry.sourceSize || 0
      });

      if (boundAudit) upsertAuditRecord(vendorId, normalized.sessionId, boundAudit);

      activeIds.add(convId);
      if (cached) updated += 1;
      else added += 1;
    } catch {
      // Keep resilient on corrupted individual logs
    }
  }

  const pruned = deleteMissingVendorConversations(vendorId, activeIds);
  const durationMs = Date.now() - t0;

  upsertVendorSyncMeta({
    vendorId,
    displayName: adapter.displayName,
    detectedPath: probe.detectedPath || effectiveDir || '',
    available: activeIds.size > 0 || probe.available,
    convCount: activeIds.size,
    lastSyncMs: Date.now(),
    lastSyncDurationMs: durationMs,
    lastAdded: added,
    lastUpdated: updated,
    lastSkipped: skipped
  });
  _lastVendorSyncAt.set(vendorId, Date.now());

  return {
    vendorId,
    displayName: adapter.displayName,
    shortBadge: adapter.shortBadge,
    available: activeIds.size > 0 || probe.available,
    detectedPath: probe.detectedPath || effectiveDir || '',
    convCount: activeIds.size,
    added,
    updated,
    skipped,
    pruned,
    durationMs
  };
}

export async function syncAllVendors({ force = false } = {}) {
  const t0 = Date.now();
  const countsBefore = getDbTableCounts();
  const wasEmpty = countsBefore.conversations === 0;

  _liveSyncProgress = {
    running: true,
    finished: false,
    startedAt: t0,
    finishedAt: 0,
    completedCount: 0,
    totalCount: ADAPTERS.length,
    totalConversations: 0,
    detectedVendorCount: 0,
    isFirstBuild: wasEmpty,
    currentVendor: ADAPTERS[0]?.displayName || '',
    error: null,
    vendors: ADAPTERS.map((a) => ({
      id: a.id,
      displayName: a.displayName,
      shortBadge: a.shortBadge,
      state: 'scanning',
      convCount: 0,
      durationMs: 0
    }))
  };

  // Run all vendor adapters concurrently for fast multi-vendor table builds,
  // updating live per-vendor progress as each adapter finishes!
  const results = await Promise.all(
    ADAPTERS.map((adapter, idx) =>
      syncVendor(adapter.id, { force })
        .catch((err) => ({
          vendorId: adapter.id,
          displayName: adapter.displayName,
          shortBadge: adapter.shortBadge,
          available: false,
          detectedPath: '',
          convCount: 0,
          added: 0,
          updated: 0,
          skipped: 0,
          pruned: 0,
          durationMs: 0,
          error: err.message
        }))
        .then((res) => {
          const item = _liveSyncProgress.vendors[idx];
          if (item) {
            item.state = res.error ? 'error' : (res.convCount > 0 ? 'done' : 'empty');
            item.convCount = Number(res.convCount || 0);
            item.durationMs = Number(res.durationMs || 0);
          }
          _liveSyncProgress.completedCount += 1;
          _liveSyncProgress.totalConversations = _liveSyncProgress.vendors.reduce((s, v) => s + v.convCount, 0);
          _liveSyncProgress.detectedVendorCount = _liveSyncProgress.vendors.filter((v) => v.convCount > 0).length;
          const nextScanning = _liveSyncProgress.vendors.find((v) => v.state === 'scanning');
          _liveSyncProgress.currentVendor = nextScanning ? nextScanning.displayName : '';
          return res;
        })
    )
  );

  const totalDurationMs = Date.now() - t0;
  const totalConversations = results.reduce((s, r) => s + r.convCount, 0);
  const detectedVendors = results.filter((r) => r.convCount > 0);
  _liveSyncProgress.running = false;
  _liveSyncProgress.finished = true;
  _liveSyncProgress.finishedAt = Date.now();
  _liveSyncProgress.completedCount = ADAPTERS.length;
  _liveSyncProgress.totalConversations = totalConversations;
  _liveSyncProgress.detectedVendorCount = detectedVendors.length;
  _liveSyncProgress.currentVendor = '';
  const summary = {
    syncedAt: new Date().toISOString(),
    isFirstBuild: wasEmpty && totalConversations > 0,
    force,
    totalDurationMs,
    totalConversations,
    detectedVendorCount: detectedVendors.length,
    totalAdded: results.reduce((s, r) => s + r.added, 0),
    totalUpdated: results.reduce((s, r) => s + r.updated, 0),
    totalSkipped: results.reduce((s, r) => s + r.skipped, 0),
    vendors: results,
    tables: getDbTableCounts(),
    dbPath: getDbPath()
  };

  _lastSyncSummary = summary;
  if (summary.isFirstBuild) {
    _firstBuildBanner = {
      shown: false,
      summary
    };
  }
  return summary;
}

export async function ensureInitialSync() {
  if (!_bootSyncPromise) {
    _bootSyncPromise = syncAllVendors({ force: false }).catch((err) => {
      _bootSyncPromise = null;
      throw err;
    });
  }
  return _bootSyncPromise;
}

export function getVendorsOverview() {
  getDb();
  const rowsById = new Map(listVendorRows().map((r) => [r.vendor_id, r]));
  const vendors = ADAPTERS.map((a) => {
    const r = rowsById.get(a.id);
    return {
      id: a.id,
      displayName: a.displayName,
      shortBadge: a.shortBadge,
      defaultHint: a.defaultHint,
      detectedPath: r?.detected_path || '',
      customPath: r?.custom_path || '',
      available: Boolean(r?.available),
      convCount: Number(r?.conv_count || 0),
      lastSyncMs: Number(r?.last_sync_ms || 0),
      lastSyncDurationMs: Number(r?.last_sync_duration_ms || 0),
      lastAdded: Number(r?.last_added || 0),
      lastUpdated: Number(r?.last_updated || 0),
      lastSkipped: Number(r?.last_skipped || 0)
    };
  });

  const firstBuildBanner = _firstBuildBanner && !_firstBuildBanner.shown
    ? _firstBuildBanner.summary
    : null;
  if (_firstBuildBanner && !_firstBuildBanner.shown) {
    _firstBuildBanner.shown = true;
  }

  return {
    vendors,
    totalConversations: vendors.reduce((s, v) => s + v.convCount, 0),
    tables: getDbTableCounts(),
    dbPath: getDbPath(),
    lastSync: _lastSyncSummary,
    firstBuildBanner
  };
}

export async function updateVendorCustomDir(vendorId, customPath) {
  const adapter = getAdapter(vendorId);
  if (!adapter) throw new Error(`未知厂商：${vendorId}`);
  setVendorCustomPath(vendorId, adapter.displayName, customPath);
  return syncVendor(vendorId, { force: true, customDir: customPath });
}

export async function getUnifiedProjectsFromDb({
  vendor = 'codex',
  scope = 'all',
  splitOnly = false,
  downgradedOnly = false,
  query = '',
  customDir = '',
  forceSync = false,
  refresh = false
} = {}) {
  await ensureInitialSync();

  const activeVendor = vendor === 'all' ? 'all' : (getAdapter(vendor) ? vendor : 'codex');
  const now = Date.now();
  let lastSyncResult = null;

  // Lightweight incremental refresh (skips unchanged files in one single pass!)
  if (customDir && activeVendor !== 'all') {
    lastSyncResult = await syncVendor(activeVendor, { force: true, customDir });
  } else if (forceSync) {
    lastSyncResult = activeVendor === 'all'
      ? await syncAllVendors({ force: true })
      : await syncVendor(activeVendor, { force: true });
  } else if (activeVendor === 'all') {
    const oldest = Math.min(...ADAPTERS.map((a) => _lastVendorSyncAt.get(a.id) || 0));
    if (refresh || now - oldest > MIN_INCREMENTAL_COOLDOWN_MS) {
      lastSyncResult = await syncAllVendors({ force: false });
    }
  } else {
    const last = _lastVendorSyncAt.get(activeVendor) || 0;
    if (refresh || now - last > MIN_INCREMENTAL_COOLDOWN_MS) {
      lastSyncResult = await syncVendor(activeVendor, { force: false });
    }
  }

  const engine = await getEngine();
  let projects = queryCachedConversations({ vendor: activeVendor, splitOnly: false, downgradedOnly: false, query: '' });

  // Merge standalone detection runs into Codex and All-Vendors views
  if (activeVendor === 'codex' || activeVendor === 'all') {
    const runs = await listRuns();
    const standaloneRuns = runs.filter((r) => !r.boundSessionId);
    const runItems = standaloneRuns.map((r) => {
      const item = runToProjectItem(r, engine);
      item.vendor = 'codex';
      item.vendorName = '指纹检测';
      item.vendorBadge = '实测';
      return item;
    });
    projects = [...projects, ...runItems];
  }

  projects.sort((a, b) => (b.recencyAtMs || Date.parse(b.updatedAt || b.startedAt) || 0) - (a.recencyAtMs || Date.parse(a.updatedAt || a.startedAt) || 0));

  const summaryStats = {
    totalProjects: projects.length,
    splitProjects: projects.filter((p) => p.isSplit).length,
    downgradedProjects: projects.filter((p) => (p.downgrade?.score ?? 100) < 55).length,
    mildProjects: projects.filter((p) => (p.downgrade?.score ?? 100) >= 55 && (p.downgrade?.score ?? 100) < 80).length,
    normalProjects: projects.filter((p) => (p.downgrade?.score ?? 100) >= 80).length,
    verifiedProjects: projects.filter((p) => p.downgrade?.source === 'wasm_verified').length
  };

  if (scope === 'detection') projects = projects.filter((p) => p.kind === 'detection');
  if (splitOnly) projects = projects.filter((p) => p.isSplit);
  if (downgradedOnly) projects = projects.filter((p) => (p.downgrade?.score ?? 100) < 80);

  const q = String(query || '').trim().toLowerCase();
  if (q) {
    projects = projects.filter((p) => {
      const hay = [
        p.title, p.workspaceName, p.vendorName, p.claimedModel, p.primaryModel, p.primaryFamily, p.downgrade?.gradeLabel,
        ...(p.segments || []).map((s) => `${s.detectedModel} ${s.familyName} ${(s.keyPhrases || []).join(' ')}`),
        ...(p.turns || []).map((t) => `${t.promptExcerpt} ${(t.keyPhrases || []).join(' ')}`)
      ].filter(Boolean).join(' ').toLowerCase();
      return hay.includes(q);
    });
  }

  const workspaceMap = new Map();
  for (const p of projects) {
    const ws = p.workspaceName || '默认工作区';
    if (!workspaceMap.has(ws)) workspaceMap.set(ws, { name: ws, kind: p.kind, cwd: p.cwd || '', projects: [] });
    workspaceMap.get(ws).projects.push(p.id);
  }

  const visual = buildPortfolioVisualData(projects, engine);
  const tokenStats = computeTokenStats(projects);
  const overview = getVendorsOverview();

  return {
    vendor: activeVendor,
    stats: summaryStats,
    tokenStats,
    lastSyncResult,
    vendors: overview.vendors,
    tables: overview.tables,
    dbPath: overview.dbPath,
    firstBuildBanner: overview.firstBuildBanner,
    workspaces: [...workspaceMap.values()],
    projects,
    visual
  };
}

export async function getFullProjectDetailFromDb(projectId) {
  const engine = await getEngine();
  if (projectId.startsWith('proj_run_')) {
    const rawId = projectId.slice('proj_run_'.length);
    const run = await getRunById(rawId);
    return run ? runToProjectItem(run, engine) : null;
  }

  const cached = getCachedConversationById(projectId);
  if (cached?.project) {
    const p = cached.project;
    const adapter = getAdapter(p.vendor);
    if (adapter?.getDetailByRawId) {
      try {
        const fullSession = await adapter.getDetailByRawId(p.rawId);
        if (fullSession) {
          fullSession.vendor = p.vendor;
          const audits = p.vendor === 'codex' ? await listProjectAudits().catch(() => ({})) : {};
          return sessionToProjectItem(fullSession, engine, audits[fullSession.sessionId] || null);
        }
      } catch {}
    } else if (adapter && cached.sourcePath) {
      try {
        const fullSession = await adapter.parseEntry({
          convId: p.rawId,
          sourcePath: cached.sourcePath,
          sourceMtimeMs: 0,
          sourceSize: 0
        }, true);
        if (fullSession) {
          fullSession.vendor = p.vendor;
          return sessionToProjectItem(fullSession, engine, null);
        }
      } catch {}
    }
    return p;
  }
  return null;
}
