import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

let _db = null;
let _dbPath = null;

export function getDbPath() {
  if (process.env.MODELDIAL_DB_PATH) return process.env.MODELDIAL_DB_PATH;
  return path.join(ROOT, 'data', 'modeldial-cache.sqlite');
}

export function getDb() {
  const target = getDbPath();
  if (_db && _dbPath === target) return _db;
  if (_db) {
    try { _db.close(); } catch {}
    _db = null;
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const db = new DatabaseSync(target);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;
    PRAGMA temp_store = MEMORY;

    CREATE TABLE IF NOT EXISTS vendors (
      vendor_id TEXT PRIMARY KEY,
      display_name TEXT NOT NULL,
      detected_path TEXT NOT NULL DEFAULT '',
      custom_path TEXT NOT NULL DEFAULT '',
      available INTEGER NOT NULL DEFAULT 0,
      conv_count INTEGER NOT NULL DEFAULT 0,
      last_sync_ms INTEGER NOT NULL DEFAULT 0,
      last_sync_duration_ms INTEGER NOT NULL DEFAULT 0,
      last_added INTEGER NOT NULL DEFAULT 0,
      last_updated INTEGER NOT NULL DEFAULT 0,
      last_skipped INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS conversations (
      project_id TEXT PRIMARY KEY,
      vendor TEXT NOT NULL,
      conv_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      workspace_name TEXT NOT NULL DEFAULT '',
      cwd TEXT NOT NULL DEFAULT '',
      primary_model TEXT NOT NULL DEFAULT '',
      claimed_model TEXT NOT NULL DEFAULT '',
      effort TEXT NOT NULL DEFAULT 'default',
      score INTEGER NOT NULL DEFAULT 100,
      deduction INTEGER NOT NULL DEFAULT 0,
      grade TEXT NOT NULL DEFAULT 'normal',
      is_split INTEGER NOT NULL DEFAULT 0,
      segment_count INTEGER NOT NULL DEFAULT 1,
      total_turns INTEGER NOT NULL DEFAULT 0,
      total_tokens INTEGER NOT NULL DEFAULT 0,
      max_context_tokens INTEGER NOT NULL DEFAULT 0,
      started_at TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT '',
      recency_at_ms INTEGER NOT NULL DEFAULT 0,
      source_path TEXT NOT NULL DEFAULT '',
      source_mtime_ms INTEGER NOT NULL DEFAULT 0,
      source_size INTEGER NOT NULL DEFAULT 0,
      payload_json TEXT NOT NULL,
      UNIQUE(vendor, conv_id)
    );

    CREATE INDEX IF NOT EXISTS idx_conv_vendor_recency ON conversations(vendor, recency_at_ms DESC);
    CREATE INDEX IF NOT EXISTS idx_conv_score ON conversations(score ASC, recency_at_ms DESC);
    CREATE INDEX IF NOT EXISTS idx_conv_split ON conversations(is_split, recency_at_ms DESC);

    CREATE TABLE IF NOT EXISTS segments (
      project_id TEXT NOT NULL,
      vendor TEXT NOT NULL,
      conv_id TEXT NOT NULL,
      segment_index INTEGER NOT NULL,
      model TEXT NOT NULL,
      effort TEXT NOT NULL DEFAULT 'default',
      start_turn INTEGER NOT NULL DEFAULT 1,
      end_turn INTEGER NOT NULL DEFAULT 1,
      turn_count INTEGER NOT NULL DEFAULT 1,
      share_pct REAL NOT NULL DEFAULT 100,
      score INTEGER NOT NULL DEFAULT 100,
      switch_type TEXT NOT NULL DEFAULT '',
      switch_badge TEXT NOT NULL DEFAULT '',
      switch_risk TEXT NOT NULL DEFAULT '',
      switch_penalty INTEGER NOT NULL DEFAULT 0,
      switch_note TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (project_id, segment_index),
      FOREIGN KEY (project_id) REFERENCES conversations(project_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS turns (
      project_id TEXT NOT NULL,
      vendor TEXT NOT NULL,
      conv_id TEXT NOT NULL,
      turn_index INTEGER NOT NULL,
      segment_index INTEGER NOT NULL DEFAULT 1,
      timestamp TEXT NOT NULL DEFAULT '',
      model TEXT NOT NULL DEFAULT '',
      effort TEXT NOT NULL DEFAULT 'default',
      prompt_excerpt TEXT NOT NULL DEFAULT '',
      key_phrases_json TEXT NOT NULL DEFAULT '[]',
      score INTEGER NOT NULL DEFAULT 100,
      deduction INTEGER NOT NULL DEFAULT 0,
      grade TEXT NOT NULL DEFAULT 'normal',
      reasoning_ratio_pct INTEGER,
      context_tokens INTEGER NOT NULL DEFAULT 0,
      tool_errors INTEGER NOT NULL DEFAULT 0,
      friction_json TEXT NOT NULL DEFAULT '[]',
      reasons_json TEXT NOT NULL DEFAULT '[]',
      PRIMARY KEY (project_id, turn_index),
      FOREIGN KEY (project_id) REFERENCES conversations(project_id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_turns_score ON turns(vendor, score ASC);

    CREATE TABLE IF NOT EXISTS audits (
      vendor TEXT NOT NULL,
      conv_id TEXT NOT NULL,
      run_id TEXT NOT NULL DEFAULT '',
      mode TEXT NOT NULL DEFAULT 'fork',
      detected_model TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT '',
      verdict_json TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (vendor, conv_id)
    );

    CREATE VIRTUAL TABLE IF NOT EXISTS turns_fts USING fts5(
      project_id UNINDEXED,
      vendor UNINDEXED,
      title,
      models,
      prompts,
      tokenize = 'unicode61'
    );
  `);
  _db = db;
  _dbPath = target;
  return db;
}

export function closeDb() {
  if (_db) {
    try { _db.close(); } catch {}
    _db = null;
    _dbPath = null;
  }
}

export function getVendorRow(vendorId) {
  const db = getDb();
  return db.prepare('SELECT * FROM vendors WHERE vendor_id = ?').get(vendorId) || null;
}

export function listVendorRows() {
  const db = getDb();
  return db.prepare('SELECT * FROM vendors ORDER BY conv_count DESC, display_name ASC').all();
}

export function setVendorCustomPath(vendorId, displayName, customPath) {
  const db = getDb();
  const clean = String(customPath || '').trim();
  const existing = getVendorRow(vendorId);
  if (existing) {
    db.prepare('UPDATE vendors SET custom_path = ? WHERE vendor_id = ?').run(clean, vendorId);
  } else {
    db.prepare(`
      INSERT INTO vendors (vendor_id, display_name, custom_path)
      VALUES (?, ?, ?)
    `).run(vendorId, displayName || vendorId, clean);
  }
}

export function upsertVendorSyncMeta({
  vendorId,
  displayName,
  detectedPath = '',
  available = false,
  convCount = 0,
  lastSyncMs = Date.now(),
  lastSyncDurationMs = 0,
  lastAdded = 0,
  lastUpdated = 0,
  lastSkipped = 0
}) {
  const db = getDb();
  db.prepare(`
    INSERT INTO vendors (
      vendor_id, display_name, detected_path, available, conv_count,
      last_sync_ms, last_sync_duration_ms, last_added, last_updated, last_skipped
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(vendor_id) DO UPDATE SET
      display_name = excluded.display_name,
      detected_path = excluded.detected_path,
      available = excluded.available,
      conv_count = excluded.conv_count,
      last_sync_ms = excluded.last_sync_ms,
      last_sync_duration_ms = excluded.last_sync_duration_ms,
      last_added = excluded.last_added,
      last_updated = excluded.last_updated,
      last_skipped = excluded.last_skipped
  `).run(
    vendorId,
    displayName,
    detectedPath || '',
    available ? 1 : 0,
    convCount,
    lastSyncMs,
    lastSyncDurationMs,
    lastAdded,
    lastUpdated,
    lastSkipped
  );
}

export function getVendorFingerprints(vendor) {
  const db = getDb();
  const rows = db.prepare(`
    SELECT conv_id, project_id, source_path, source_mtime_ms, source_size, title, recency_at_ms
    FROM conversations
    WHERE vendor = ?
  `).all(vendor);
  const map = new Map();
  for (const r of rows) {
    map.set(r.conv_id, r);
  }
  return map;
}

export function upsertConversationGraph(project, sourceMeta = {}) {
  const db = getDb();
  const dg = project.downgrade || { score: 100, deduction: 0, grade: 'normal' };
  const vendor = project.vendor || 'codex';
  const convId = project.rawId || project.sessionId || project.id;
  const projectId = project.id;

  const modelsText = [
    project.primaryModel,
    project.claimedModel,
    ...(project.segments || []).map((s) => `${s.detectedModel} ${s.familyName || ''}`)
  ].filter(Boolean).join(' ');

  const promptsText = (project.turns || [])
    .map((t) => `${t.promptExcerpt || ''} ${(t.keyPhrases || []).join(' ')}`)
    .join(' ')
    .slice(0, 16000);

  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(`
      INSERT INTO conversations (
        project_id, vendor, conv_id, kind, title, workspace_name, cwd,
        primary_model, claimed_model, effort, score, deduction, grade,
        is_split, segment_count, total_turns, total_tokens, max_context_tokens,
        started_at, updated_at, recency_at_ms, source_path, source_mtime_ms, source_size, payload_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(project_id) DO UPDATE SET
        vendor = excluded.vendor,
        conv_id = excluded.conv_id,
        kind = excluded.kind,
        title = excluded.title,
        workspace_name = excluded.workspace_name,
        cwd = excluded.cwd,
        primary_model = excluded.primary_model,
        claimed_model = excluded.claimed_model,
        effort = excluded.effort,
        score = excluded.score,
        deduction = excluded.deduction,
        grade = excluded.grade,
        is_split = excluded.is_split,
        segment_count = excluded.segment_count,
        total_turns = excluded.total_turns,
        total_tokens = excluded.total_tokens,
        max_context_tokens = excluded.max_context_tokens,
        started_at = excluded.started_at,
        updated_at = excluded.updated_at,
        recency_at_ms = excluded.recency_at_ms,
        source_path = excluded.source_path,
        source_mtime_ms = excluded.source_mtime_ms,
        source_size = excluded.source_size,
        payload_json = excluded.payload_json
    `).run(
      projectId,
      vendor,
      String(convId),
      project.kind || `${vendor}_session`,
      project.title || '',
      project.workspaceName || '',
      project.cwd || '',
      project.primaryModel || '',
      project.claimedModel || '',
      project.effort || 'default',
      Math.round(dg.score ?? 100),
      Math.round(dg.deduction ?? (100 - (dg.score ?? 100))),
      dg.grade || 'normal',
      project.isSplit ? 1 : 0,
      project.segmentCount || (project.segments?.length || 1),
      project.totalTurns || 0,
      project.totalTokens || 0,
      project.maxContextTokens || 0,
      project.startedAt || '',
      project.updatedAt || '',
      Number(project.recencyAtMs || Date.parse(project.updatedAt || project.startedAt) || 0),
      sourceMeta.sourcePath || '',
      Math.round(Number(sourceMeta.sourceMtimeMs || 0)),
      Math.round(Number(sourceMeta.sourceSize || 0)),
      JSON.stringify(project)
    );

    db.prepare('DELETE FROM segments WHERE project_id = ?').run(projectId);
    const insSeg = db.prepare(`
      INSERT INTO segments (
        project_id, vendor, conv_id, segment_index, model, effort,
        start_turn, end_turn, turn_count, share_pct, score,
        switch_type, switch_badge, switch_risk, switch_penalty, switch_note
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const seg of (project.segments || [])) {
      insSeg.run(
        projectId,
        vendor,
        String(convId),
        Number(seg.segmentIndex || 1),
        seg.detectedModel || seg.claimedModel || '',
        seg.effort || 'default',
        Number(seg.startTurn || 1),
        Number(seg.endTurn || 1),
        Number(seg.turnCount || 1),
        Number(seg.sharePct || 100),
        Math.round(seg.downgradeScore ?? 100),
        seg.switchFromPrev?.type || '',
        seg.switchFromPrev?.badge || '',
        seg.switchFromPrev?.risk || '',
        Number(seg.switchFromPrev?.penalty || 0),
        seg.switchFromPrev?.note || ''
      );
    }

    db.prepare('DELETE FROM turns WHERE project_id = ?').run(projectId);
    const insTurn = db.prepare(`
      INSERT INTO turns (
        project_id, vendor, conv_id, turn_index, segment_index, timestamp,
        model, effort, prompt_excerpt, key_phrases_json, score, deduction, grade,
        reasoning_ratio_pct, context_tokens, tool_errors, friction_json, reasons_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const t of (project.turns || [])) {
      const sc = Math.round(t.downgradeScore ?? 100);
      insTurn.run(
        projectId,
        vendor,
        String(convId),
        Number(t.turnIndex || 1),
        Number(t.segmentIndex || 1),
        t.timestamp || '',
        t.model || '',
        t.effort || 'default',
        t.promptExcerpt || '',
        JSON.stringify(t.keyPhrases || []),
        sc,
        Math.round(t.deduction ?? (100 - sc)),
        t.downgradeGrade || 'normal',
        t.reasoningRatioPct != null ? Math.round(t.reasoningRatioPct) : null,
        Number(t.contextTokens || 0),
        Number(t.toolErrors || 0),
        JSON.stringify(t.frictionHits || []),
        JSON.stringify(t.downgradeReasons || [])
      );
    }

    db.prepare('DELETE FROM turns_fts WHERE project_id = ?').run(projectId);
    db.prepare(`
      INSERT INTO turns_fts (project_id, vendor, title, models, prompts)
      VALUES (?, ?, ?, ?, ?)
    `).run(projectId, vendor, project.title || '', modelsText, promptsText);

    db.exec('COMMIT');
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch {}
    throw err;
  }
}

export function deleteMissingVendorConversations(vendor, activeConvIds) {
  const db = getDb();
  const existing = db.prepare('SELECT project_id, conv_id FROM conversations WHERE vendor = ?').all(vendor);
  const toDelete = existing.filter((r) => !activeConvIds.has(r.conv_id));
  if (!toDelete.length) return 0;

  db.exec('BEGIN IMMEDIATE');
  try {
    const delConv = db.prepare('DELETE FROM conversations WHERE project_id = ?');
    const delFts = db.prepare('DELETE FROM turns_fts WHERE project_id = ?');
    for (const r of toDelete) {
      delConv.run(r.project_id);
      delFts.run(r.project_id);
    }
    db.exec('COMMIT');
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch {}
    throw err;
  }
  return toDelete.length;
}

export function clearVendorConversations(vendor) {
  const db = getDb();
  db.exec('BEGIN IMMEDIATE');
  try {
    if (vendor && vendor !== 'all') {
      db.prepare('DELETE FROM turns_fts WHERE vendor = ?').run(vendor);
      db.prepare('DELETE FROM conversations WHERE vendor = ?').run(vendor);
    } else {
      db.prepare('DELETE FROM turns_fts').run();
      db.prepare('DELETE FROM conversations').run();
    }
    db.exec('COMMIT');
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch {}
    throw err;
  }
}

export function queryCachedConversations({ vendor = 'all', splitOnly = false, downgradedOnly = false, query = '' } = {}) {
  const db = getDb();
  const where = [];
  const params = [];

  if (vendor && vendor !== 'all') {
    where.push('c.vendor = ?');
    params.push(vendor);
  }
  if (splitOnly) where.push('c.is_split = 1');
  if (downgradedOnly) where.push('c.score < 80');

  const q = String(query || '').trim();
  if (q) {
    const like = `%${q}%`;
    where.push(`(
      c.title LIKE ? OR
      c.workspace_name LIKE ? OR
      c.primary_model LIKE ? OR
      c.claimed_model LIKE ? OR
      EXISTS (SELECT 1 FROM turns t WHERE t.project_id = c.project_id AND (t.prompt_excerpt LIKE ? OR t.model LIKE ?))
    )`);
    params.push(like, like, like, like, like, like);
  }

  const sql = `
    SELECT c.payload_json
    FROM conversations c
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY c.recency_at_ms DESC
  `;
  const rows = db.prepare(sql).all(...params);
  const out = [];
  for (const r of rows) {
    try { out.push(JSON.parse(r.payload_json)); } catch {}
  }
  return out;
}

export function getCachedConversationById(projectId) {
  const db = getDb();
  const row = db.prepare('SELECT payload_json, source_path FROM conversations WHERE project_id = ?').get(projectId);
  if (!row) return null;
  try {
    return { project: JSON.parse(row.payload_json), sourcePath: row.source_path };
  } catch {
    return null;
  }
}

export function getDbTableCounts() {
  const db = getDb();
  return {
    vendors: db.prepare('SELECT COUNT(*) AS c FROM vendors').get().c,
    conversations: db.prepare('SELECT COUNT(*) AS c FROM conversations').get().c,
    segments: db.prepare('SELECT COUNT(*) AS c FROM segments').get().c,
    turns: db.prepare('SELECT COUNT(*) AS c FROM turns').get().c,
    audits: db.prepare('SELECT COUNT(*) AS c FROM audits').get().c
  };
}

export function upsertAuditRecord(vendor, convId, audit) {
  const db = getDb();
  db.prepare(`
    INSERT INTO audits (vendor, conv_id, run_id, mode, detected_model, status, verdict_json, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(vendor, conv_id) DO UPDATE SET
      run_id = excluded.run_id,
      mode = excluded.mode,
      detected_model = excluded.detected_model,
      status = excluded.status,
      verdict_json = excluded.verdict_json,
      updated_at = excluded.updated_at
  `).run(
    vendor,
    String(convId),
    audit.runId || '',
    audit.mode || 'fork',
    audit.combinedFingerprint?.detectedInfo?.display_name || audit.verdict?.detectedModel || '',
    audit.verdict?.overallStatus || '',
    JSON.stringify(audit),
    audit.updatedAt || new Date().toISOString()
  );
}

function csvCell(val) {
  const s = String(val ?? '').replace(/\r?\n/g, ' ');
  if (/[",]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function exportConversationsCsv({ vendor = 'all' } = {}) {
  const db = getDb();
  const where = vendor && vendor !== 'all' ? 'WHERE vendor = ?' : '';
  const rows = db.prepare(`
    SELECT vendor, conv_id, title, workspace_name, primary_model, claimed_model, effort,
           score, deduction, grade, is_split, segment_count, total_turns, total_tokens,
           max_context_tokens, started_at, updated_at
    FROM conversations
    ${where}
    ORDER BY score ASC, recency_at_ms DESC
  `).all(...(vendor && vendor !== 'all' ? [vendor] : []));

  const header = ['厂商', '会话ID', '项目标题', '工作区', '主调用模型', '初始模型', '思考档位', '智力评分(满分100)', '累计扣分', '降智等级', '是否中途换模', '拆分子项数', '对话轮次', '总Tokens', '峰值上下文Tokens', '开始时间', '最后更新时间'];
  const lines = [header.map(csvCell).join(',')];
  for (const r of rows) {
    lines.push([
      r.vendor, r.conv_id, r.title, r.workspace_name, r.primary_model, r.claimed_model, r.effort,
      r.score, r.deduction, r.grade, r.is_split ? '是' : '否', r.segment_count, r.total_turns,
      r.total_tokens, r.max_context_tokens, r.started_at, r.updated_at
    ].map(csvCell).join(','));
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

export function exportTurnsCsv({ vendor = 'all' } = {}) {
  const db = getDb();
  const where = vendor && vendor !== 'all' ? 'WHERE t.vendor = ?' : '';
  const rows = db.prepare(`
    SELECT t.vendor, c.title AS project_title, t.turn_index, t.segment_index, t.timestamp,
           t.model, t.effort, t.score, t.deduction, t.grade, t.reasoning_ratio_pct,
           t.context_tokens, t.tool_errors, t.prompt_excerpt, t.reasons_json
    FROM turns t
    JOIN conversations c ON c.project_id = t.project_id
    ${where}
    ORDER BY t.score ASC, c.recency_at_ms DESC, t.turn_index ASC
  `).all(...(vendor && vendor !== 'all' ? [vendor] : []));

  const header = ['厂商', '项目标题', '轮次', '所属子项', '时间', '调用模型', '思考档位', '单轮智力分', '扣分', '等级', '思考占比(%)', '上下文Tokens', '工具报错数', '提示词关键语段', '扣分依据说明'];
  const lines = [header.map(csvCell).join(',')];
  for (const r of rows) {
    let reasons = '';
    try { reasons = JSON.parse(r.reasons_json || '[]').join('；'); } catch {}
    lines.push([
      r.vendor, r.project_title, r.turn_index, r.segment_index, r.timestamp,
      r.model, r.effort, r.score, r.deduction, r.grade,
      r.reasoning_ratio_pct != null ? r.reasoning_ratio_pct : '',
      r.context_tokens, r.tool_errors, r.prompt_excerpt, reasons
    ].map(csvCell).join(','));
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

export async function checkpointAndReadDbBuffer() {
  const db = getDb();
  try { db.exec('PRAGMA wal_checkpoint(TRUNCATE);'); } catch {}
  return fsp.readFile(getDbPath());
}

export async function importSqliteBuffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 100 || buf.subarray(0, 15).toString('ascii') !== 'SQLite format 3') {
    throw new Error('无效的 SQLite 数据库文件');
  }
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'md-import-db-'));
  const tmpFile = path.join(tmpDir, 'import.sqlite');
  let extDb = null;
  try {
    await fsp.writeFile(tmpFile, buf);
    extDb = new DatabaseSync(tmpFile);
    const hasConv = extDb.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='conversations'").get();
    if (!hasConv) throw new Error('该 SQLite 文件不包含 conversations 表，非 ModelDial 导出的检测库');

    const rows = extDb.prepare('SELECT payload_json, source_path, source_mtime_ms, source_size FROM conversations').all();
    let imported = 0;
    for (const r of rows) {
      try {
        const proj = JSON.parse(r.payload_json);
        if (!proj?.id) continue;
        upsertConversationGraph(proj, {
          sourcePath: r.source_path || '',
          sourceMtimeMs: r.source_mtime_ms || 0,
          sourceSize: r.source_size || 0
        });
        imported += 1;
      } catch {}
    }

    // Refresh vendor counts after merge
    const db = getDb();
    const counts = db.prepare('SELECT vendor, COUNT(*) AS c FROM conversations GROUP BY vendor').all();
    for (const row of counts) {
      const existing = getVendorRow(row.vendor);
      upsertVendorSyncMeta({
        vendorId: row.vendor,
        displayName: existing?.display_name || row.vendor,
        detectedPath: existing?.detected_path || '(外部导入)',
        available: true,
        convCount: row.c,
        lastSyncMs: Date.now()
      });
    }
    return { imported, totalConversations: getDbTableCounts().conversations };
  } finally {
    try { extDb?.close(); } catch {}
    await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}
