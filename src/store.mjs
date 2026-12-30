import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { getDataDir } from './paths.mjs';

function getDataFiles() {
  const dir = getDataDir();
  return {
    dir,
    history: path.join(dir, 'history.json'),
    profiles: path.join(dir, 'profiles.json'),
    audits: path.join(dir, 'project-audits.json')
  };
}
const DATA_DIR = getDataDir();
const HISTORY_FILE = getDataFiles().history;
const PROFILES_FILE = getDataFiles().profiles;
const AUDITS_FILE = getDataFiles().audits;

async function ensureDataDir() {
  await fs.mkdir(DATA_DIR, { recursive: true });
}

async function readJson(file, fallback) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch {
    return fallback;
  }
}

async function writeJson(file, data) {
  await ensureDataDir();
  const tmp = `${file}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(data, null, 2), 'utf8');
  await fs.rename(tmp, file);
}

export async function listRuns() {
  const data = await readJson(HISTORY_FILE, { runs: [] });
  return Array.isArray(data.runs) ? data.runs : [];
}

export async function getRunById(runId) {
  const runs = await listRuns();
  return runs.find((r) => r.id === runId) || null;
}

export async function saveRun(run) {
  const runs = await listRuns();
  const filtered = runs.filter((r) => r.id !== run.id);
  filtered.unshift(run);
  // Keep up to 200 full runs (thousands of individual dialogs!)
  await writeJson(HISTORY_FILE, { runs: filtered.slice(0, 200) });
  return run;
}

export async function deleteRun(runId) {
  const runs = await listRuns();
  const next = runs.filter((r) => r.id !== runId);
  await writeJson(HISTORY_FILE, { runs: next });
  return next.length !== runs.length;
}

export async function listAllDialogs({ status = 'all', source = 'all', query = '' } = {}) {
  const runs = await listRuns();
  const q = String(query || '').trim().toLowerCase();
  const rows = [];

  for (const run of runs) {
    for (const d of run.dialogs || []) {
      const fpStatus = d.fingerprint?.status || (d.ability ? (d.ability.passed ? 'ability_pass' : 'ability_fail') : (d.error ? 'error' : 'unknown'));
      if (status !== 'all') {
        if (status === 'downgraded' && fpStatus !== 'inconsistent' && fpStatus !== 'not_model') continue;
        if (status === 'similar' && fpStatus !== 'similar') continue;
        if (status === 'consistent' && fpStatus !== 'consistent') continue;
      }
      if (source !== 'all' && d.source !== source) continue;
      if (q) {
        const hay = [
          run.label, d.title, d.claimedModel, d.reportedModel,
          d.fingerprint?.detectedModel, d.fingerprint?.detectedInfo?.family_name,
          d.fingerprint?.referenceModel
        ].filter(Boolean).join(' ').toLowerCase();
        if (!hay.includes(q)) continue;
      }
      rows.push({
        ...d,
        runLabel: run.label,
        runMode: run.mode,
        runVerdictStatus: run.verdict?.overallStatus || null,
        runVerdictTitle: run.verdict?.overallTitle || null
      });
    }
  }
  return rows;
}

export async function listProfiles() {
  const data = await readJson(PROFILES_FILE, { profiles: [] });
  return Array.isArray(data.profiles) ? data.profiles : [];
}

export async function saveProfile(profile) {
  const profiles = await listProfiles();
  const id = profile.id || `prof_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
  const entry = {
    id,
    name: String(profile.name || '未命名配置').trim(),
    source: profile.source || 'api',
    providerType: profile.providerType || 'custom',
    baseUrl: String(profile.baseUrl || '').trim(),
    apiKey: String(profile.apiKey || '').trim(),
    model: String(profile.model || '').trim(),
    referenceModel: String(profile.referenceModel || '').trim(),
    protocol: profile.protocol || 'auto',
    effort: profile.effort || 'default',
    updatedAt: new Date().toISOString()
  };
  const next = [entry, ...profiles.filter((p) => p.id !== id)];
  await writeJson(PROFILES_FILE, { profiles: next.slice(0, 50) });
  return entry;
}

export async function deleteProfile(id) {
  const profiles = await listProfiles();
  const next = profiles.filter((p) => p.id !== id);
  await writeJson(PROFILES_FILE, { profiles: next });
  return next.length !== profiles.length;
}

export async function listProjectAudits() {
  const data = await readJson(AUDITS_FILE, { audits: {} });
  return data.audits && typeof data.audits === 'object' ? data.audits : {};
}

export async function getProjectAudit(sessionId) {
  if (!sessionId) return null;
  const audits = await listProjectAudits();
  return audits[sessionId] || null;
}

export async function saveProjectAudit(sessionId, audit) {
  if (!sessionId) return null;
  const audits = await listProjectAudits();
  audits[sessionId] = {
    ...audit,
    sessionId,
    updatedAt: new Date().toISOString()
  };
  await writeJson(AUDITS_FILE, { audits });
  return audits[sessionId];
}
