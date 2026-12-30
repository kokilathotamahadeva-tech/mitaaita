/* ModelDial Detector Desktop — Codex-Native Dual-Pane UI + Timeline + Prompt Key Excerpts */

const state = {
  appVersion: '1.2.0-beta.1',
  updateState: null,
  catalog: null,
  codex: null,
  profiles: [],
  statusSummary: null,
  activeSource: 'codex',
  currentRunId: null,
  eventSource: null,
  liveDialogs: [],

  // Native Multi-Vendor Project Sidebar State (All / Codex / Antigravity / Claude / Cursor / Gemini / Cline)
  vendor: localStorage.getItem('md_vendor') || 'codex',
  vendorsList: [],
  dbTables: null,
  dbPath: '',
  workspaces: [],
  allProjects: [],
  projects: [],
  portfolioVisual: { morphByModel: [], morphByHealth: [], raceFrames: [] },
  codexSessionsDir: '',
  railTab: 'all', // 'all' | 'downgraded' | 'split' | 'ranking'
  projectSearch: '',
  customCodexDir: '',
  collapsedGroups: new Set(),
  expandedGroups: new Set(),
  selectedProjectId: null,
  selectedProjectFull: null,
  focusedSegmentIndex: null,
  stageMode: 'project', // 'project' | 'downgrade_hub' | 'switch_hub' | 'overview'
  overviewSort: 'asc', // 'asc' (从低到高) | 'desc' (从高到低)
  tokenPeriod: 'daily', // 'daily' | 'weekly'
  tokenStats: null,
  racePlayedForProjectId: null,
  demoMode: false,
  inlineAuditRunId: null,
  inlineAuditEs: null,

  // Chart instances
  portfolioMorph: null,
  detailMorph: null,
  detailRace: null,

  // Manual probes
  manualProbes: [],
  manualAbility: []
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtTokens(n) {
  const v = Number(n || 0);
  if (!Number.isFinite(v) || v <= 0) return '0';
  if (v >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
  if (v >= 1e3) return `${(v / 1e3).toFixed(1)}K`;
  return String(Math.round(v));
}

function fmtDeltaPct(cur, prev) {
  const c = Number(cur || 0);
  const p = Number(prev || 0);
  if (p <= 0) return c > 0 ? '新增消耗' : '暂无消耗';
  const pct = Math.round(((c - p) / p) * 100);
  if (pct === 0) return '与上期持平';
  return pct > 0 ? `较上期 +${pct}%` : `较上期 ${pct}%`;
}

function computeClientTokenStats(projects) {
  const nowMs = Date.now();
  const toKey = (ms) => {
    const d = new Date(ms);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const toWeek = (ms) => {
    const d = new Date(ms);
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    return d.getTime();
  };
  const todayStart = new Date(nowMs);
  todayStart.setHours(0, 0, 0, 0);
  const todayMs = todayStart.getTime();
  const thisWeekMs = toWeek(nowMs);
  const dayMap = new Map();
  const weekMap = new Map();
  const add = (map, k, tok, trn, pid) => {
    let b = map.get(k);
    if (!b) { b = { tokens: 0, turns: 0, pids: new Set() }; map.set(k, b); }
    b.tokens += tok; b.turns += trn; if (pid) b.pids.add(pid);
  };
  let totalTokens = 0;
  for (const p of (projects || [])) {
    const pTok = Number(p.totalTokens || 0);
    let tSum = 0;
    for (const t of (p.turns || [])) {
      const tok = Number(t.tokensDelta || 0);
      const ms = Date.parse(t.timestamp || p.updatedAt || '') || nowMs;
      tSum += tok;
      add(dayMap, toKey(ms), tok, 1, p.id);
      add(weekMap, toWeek(ms), tok, 1, p.id);
    }
    const res = Math.max(0, pTok - tSum);
    if (res > 0) {
      const ms = Date.parse(p.updatedAt || p.startedAt || '') || nowMs;
      add(dayMap, toKey(ms), res, (p.turns || []).length ? 0 : (p.totalTurns || 1), p.id);
      add(weekMap, toWeek(ms), res, (p.turns || []).length ? 0 : (p.totalTurns || 1), p.id);
    }
    totalTokens += Math.max(pTok, tSum);
  }
  const daily = [];
  for (let i = 13; i >= 0; i--) {
    const ms = todayMs - i * 86400000;
    const d = new Date(ms);
    const k = toKey(ms);
    const b = dayMap.get(k);
    daily.push({ key: k, label: i === 0 ? '今日' : `${d.getMonth() + 1}/${d.getDate()}`, fullLabel: k, isCurrent: i === 0, tokens: Math.round(b?.tokens || 0), turns: b?.turns || 0, projectsCount: b?.pids.size || 0 });
  }
  const weekly = [];
  for (let i = 7; i >= 0; i--) {
    const ws = thisWeekMs - i * 7 * 86400000;
    const d0 = new Date(ws);
    const d1 = new Date(ws + 6 * 86400000);
    const b = weekMap.get(ws);
    weekly.push({ key: toKey(ws), label: i === 0 ? '本周' : i === 1 ? '上周' : `${d0.getMonth() + 1}/${d0.getDate()}`, fullLabel: `${d0.getMonth() + 1}/${d0.getDate()}-${d1.getMonth() + 1}/${d1.getDate()}`, isCurrent: i === 0, tokens: Math.round(b?.tokens || 0), turns: b?.turns || 0, projectsCount: b?.pids.size || 0 });
  }
  const td = dayMap.get(toKey(todayMs));
  const yd = dayMap.get(toKey(todayMs - 86400000));
  const tw = weekMap.get(thisWeekMs);
  const lw = weekMap.get(thisWeekMs - 7 * 86400000);
  return {
    totalTokens: Math.round(totalTokens),
    projectCount: (projects || []).length,
    avgTokensPerProject: (projects || []).length ? Math.round(totalTokens / projects.length) : 0,
    todayTokens: Math.round(td?.tokens || 0), todayTurns: td?.turns || 0,
    yesterdayTokens: Math.round(yd?.tokens || 0),
    thisWeekTokens: Math.round(tw?.tokens || 0), thisWeekTurns: tw?.turns || 0,
    lastWeekTokens: Math.round(lw?.tokens || 0),
    daily, weekly
  };
}

function renderSidebarTokenMini() {
  const ts = state.tokenStats || computeClientTokenStats(state.allProjects);
  if ($('#rail-tok-today')) $('#rail-tok-today').textContent = fmtTokens(ts.todayTokens);
  if ($('#rail-tok-week')) $('#rail-tok-week').textContent = fmtTokens(ts.thisWeekTokens);
  if ($('#rail-tok-total')) $('#rail-tok-total').textContent = fmtTokens(ts.totalTokens);
}

function fmtTime(iso) {
  if (!iso) return '-';
  try { return new Date(iso).toLocaleString('zh-CN', { hour12: false }); } catch { return iso; }
}

function fmtClock(iso) {
  if (!iso) return '--:--';
  try {
    const d = new Date(iso);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
  } catch { return '--:--'; }
}

function fmtRelativeShort(iso) {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    const now = new Date();
    const diffMs = now - d;
    if (diffMs < 24 * 3600 * 1000 && d.getDate() === now.getDate()) {
      return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    }
    return `${d.getMonth() + 1}/${d.getDate()}`;
  } catch { return ''; }
}

function toast(msg, duration = 3200) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.add('hidden'), duration);
}

async function api(url, opts = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    ...opts
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `请求失败 (HTTP ${res.status})`);
  return data;
}

function statusBadgeHtml(status, label) {
  const map = {
    consistent: ['badge-ok', label || '✅ 模型稳定 · 未降智'],
    similar: ['badge-warn', label || '⚠️ 同级切换 / 相近'],
    inconsistent: ['badge-danger', label || '🚨 疑似降智 · 不一致'],
    mixed_downgrade: ['badge-danger', label || '🚨 中途换模 · 疑似降智'],
    length_downgrade: ['badge-danger', label || '🚨 长对话偷换模型'],
    not_model: ['badge-danger', label || '⚠️ 非自然模型输出'],
    ability_pass: ['badge-ok', label || '✅ 能力通过'],
    ability_fail: ['badge-danger', label || '❌ 能力未全过'],
    error: ['badge-danger', label || '❌ 执行失败'],
    unreferenced: ['badge-info', label || '仅识别模型'],
    insufficient: ['badge-neutral', label || '样本不足']
  };
  const [cls, txt] = map[status] || ['badge-neutral', label || status || '未知'];
  return `<span class="badge ${cls}">${esc(txt)}</span>`;
}

function riskClass(level) {
  if (level === 'low') return 'low';
  if (level === 'medium') return 'medium';
  if (level === 'high' || level === 'anomaly') return 'high';
  return 'none';
}

/* ---------------- Top Navigation & Theme ---------------- */
function switchView(viewName) {
  $$('.top-tab').forEach((btn) => btn.classList.toggle('active', btn.dataset.view === viewName));
  ['projects', 'auto', 'manual', 'library'].forEach((v) => {
    const el = $(`#view-${v}`);
    if (el) el.classList.toggle('active', v === viewName);
  });
  if (viewName === 'projects') loadProjectsList();
  if (viewName === 'manual' && !state.manualProbes.length) regenerateManualProbes();
  if (viewName === 'library') renderLibraryView();
}

function initTheme() {
  const saved = localStorage.getItem('md_theme') || 'light';
  document.documentElement.setAttribute('data-theme', saved);
  $('#btn-theme').addEventListener('click', () => {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem('md_theme', next);
  });
}

/* ---------------- Startup Guide & Bootstrap ---------------- */
let _startupSkippedEarly = false;
let _startupBootstrapDone = false;

function renderStartupGuide(st) {
  if (!st) return;
  const elapsedEl = $('#startup-elapsed');
  if (elapsedEl) elapsedEl.textContent = `${((st.elapsedMs || 0) / 1000).toFixed(1)}s`;

  const pct = Math.max(5, Math.min(100, Number(st.progressPct || 0)));
  const pctEl = $('#startup-progress-pct');
  const fillEl = $('#startup-progress-fill');
  const txtEl = $('#startup-status-text');
  if (pctEl) pctEl.textContent = `${pct}%`;
  if (fillEl) fillEl.style.width = `${pct}%`;
  if (txtEl && st.statusText) txtEl.textContent = st.statusText;

  const reassure = document.querySelector('.startup-reassure');
  if (reassure) {
    if (st.ready) {
      reassure.classList.add('done');
      reassure.innerHTML = '<span>✅</span><span>初始化全部完成，正在进入「米塔检测」主界面...</span>';
    } else {
      reassure.classList.remove('done');
    }
  }

  const stepsBox = $('#startup-steps-list');
  if (stepsBox && Array.isArray(st.steps)) {
    stepsBox.innerHTML = st.steps.map((step, i) => {
      const cls = step.state || 'pending';
      const icon = cls === 'done' ? '✅' : cls === 'error' ? '❌' : cls === 'active' ? '<span class="spinner"></span>' : '○';
      return `<div class="startup-step ${esc(cls)}">
        <span class="startup-step-icon">${icon}</span>
        <div class="startup-step-body">
          <div class="startup-step-title">${i + 1}. ${esc(step.title || '')}</div>
          <div class="startup-step-detail">${esc(step.detail || '')}</div>
        </div>
      </div>`;
    }).join('');
  }

  const chipsBox = $('#startup-vendor-chips');
  if (chipsBox && Array.isArray(st.sync?.vendors)) {
    chipsBox.innerHTML = st.sync.vendors.map((v) => {
      const cls = v.state || 'pending';
      let tag = '';
      if (cls === 'scanning') tag = '<span class="spinner" style="width:10px;height:10px;"></span> 扫描中';
      else if (cls === 'done') tag = `✓ ${v.convCount}项`;
      else if (cls === 'empty') tag = '未检测到';
      else if (cls === 'error') tag = '跳过';
      else tag = '等待中';
      return `<span class="startup-vchip ${esc(cls)}">${esc(v.displayName || v.id)} <span style="opacity:0.85;">${tag}</span></span>`;
    }).join('');
  }

  const railBanner = $('#rail-sync-banner');
  const railBannerTxt = $('#rail-sync-banner-text');
  if (railBanner && _startupSkippedEarly && !st.ready) {
    railBanner.classList.remove('hidden');
    if (railBannerTxt) railBannerTxt.textContent = st.statusText || '后台正在读取本机对话记录...';
  }
}

function hideStartupGuideOverlay() {
  const overlay = $('#startup-guide-overlay');
  if (!overlay || overlay.classList.contains('hidden')) return;
  overlay.classList.add('fade-out');
  setTimeout(() => overlay.classList.add('hidden'), 280);
}

async function waitForStartupReadyAndBootstrap() {
  const skipBtn = $('#btn-startup-skip');
  if (skipBtn && !skipBtn.dataset.bound) {
    skipBtn.dataset.bound = '1';
    skipBtn.addEventListener('click', () => {
      _startupSkippedEarly = true;
      hideStartupGuideOverlay();
      const railBanner = $('#rail-sync-banner');
      if (railBanner) railBanner.classList.remove('hidden');
      if (!_startupBootstrapDone) {
        _startupBootstrapDone = true;
        bootstrap();
      }
    });
  }

  const startedAt = Date.now();
  let firstCheck = true;

  while (true) {
    let st = null;
    try {
      const res = await fetch('/api/startup-status', { cache: 'no-store' });
      if (res.ok) st = await res.json();
    } catch {}

    if (st) {
      renderStartupGuide(st);
      if (st.ready) {
        $('#rail-sync-banner')?.classList.add('hidden');
        if (firstCheck) {
          // Server already warm (page reload or reopened window): enter immediately without delay!
          $('#startup-guide-overlay')?.classList.add('hidden');
        } else if (!_startupSkippedEarly) {
          await new Promise((r) => setTimeout(r, 420));
          hideStartupGuideOverlay();
        }
        if (!_startupBootstrapDone) {
          _startupBootstrapDone = true;
          await bootstrap();
        } else {
          // User entered early: refresh project list now that full scan is done!
          await loadProjectsList(true);
          toast(`✅ 后台初始化完成，已加载 ${st.sync?.totalConversations || 0} 个本地项目！`, 3500);
        }
        return;
      }
    } else {
      const txtEl = $('#startup-status-text');
      if (txtEl) txtEl.textContent = '正在等待本地检测服务响应...';
      const elapsedEl = $('#startup-elapsed');
      if (elapsedEl) elapsedEl.textContent = `${((Date.now() - startedAt) / 1000).toFixed(1)}s`;
    }

    firstCheck = false;
    // Safety valve: after 45s never trap user on overlay
    if (Date.now() - startedAt > 45000 && !_startupSkippedEarly) {
      hideStartupGuideOverlay();
      if (!_startupBootstrapDone) {
        _startupBootstrapDone = true;
        await bootstrap();
      }
      return;
    }
    await new Promise((r) => setTimeout(r, _startupSkippedEarly ? 650 : 250));
  }
}

/* ---------------- Bootstrap ---------------- */
async function bootstrap() {
  try {
    const data = await api('/api/bootstrap');
    state.appVersion = data.appVersion || '1.1.0';
    state.catalog = data.catalog;
    state.codex = data.codex;
    state.profiles = data.profiles || [];
    state.statusSummary = data.statusSummary || null;

    if (data.update) applyUpdateStateUi(data.update);
    else if ($('#btn-open-update-modal')) $('#btn-open-update-modal').textContent = `v${state.appVersion}`;

    const enginePill = $('#pill-engine');
    enginePill.textContent = `指纹库 ${data.catalog.modelCount}模型${data.catalog.rerankReady ? ' · WASM' : ''}`;
    enginePill.className = 'status-pill pill-ok';

    const codexPill = $('#pill-codex');
    if (data.codex?.cli?.installed) {
      codexPill.textContent = data.codex.cli.version;
      codexPill.className = 'status-pill pill-ok';
    } else {
      codexPill.textContent = 'Codex 未安装';
      codexPill.className = 'status-pill pill-warn';
    }

    populateModelSelects(data.catalog);
    renderCodexBanner(data.codex);
    populateProfiles();
    maybeShowWelcomeModal();
    await loadProjectsList();

    // Poll once ~3.5s after boot to pick up background startup update check results
    setTimeout(async () => {
      try {
        const u = await api('/api/update/status');
        applyUpdateStateUi(u);
      } catch {}
    }, 3500);
  } catch (err) {
    toast(`初始化失败：${err.message}`, 5000);
  }
}

function applyUpdateStateUi(u) {
  if (!u) return;
  state.updateState = u;
  const verBtn = $('#btn-open-update-modal');
  const banner = $('#update-banner');
  const curVer = u.currentVersion || state.appVersion;

  if (verBtn) {
    if (u.hasUpdate && u.latest?.version) {
      verBtn.textContent = `🆕 v${u.latest.version}`;
      verBtn.classList.add('btn-update-ready');
      verBtn.title = `发现新版本 v${u.latest.version}（当前 v${curVer}），点击查看并升级`;
    } else {
      verBtn.textContent = `v${curVer}`;
      verBtn.classList.remove('btn-update-ready');
      verBtn.title = `当前版本 v${curVer}，点击检查更新或配置更新源`;
    }
  }

  if (banner) {
    if (u.shouldNotify && u.hasUpdate && u.latest?.version) {
      $('#update-banner-ver').textContent = `🆕 v${u.latest.version}`;
      $('#update-banner-text').textContent = `${u.latest.title || `发现新版本 v${u.latest.version}`}（当前 v${curVer}）`;
      banner.classList.remove('hidden');
    } else {
      banner.classList.add('hidden');
    }
  }
}

function populateModelSelects(catalog) {
  const opts = ['<option value="">自动匹配 / 暂不指定</option>'];
  const datalist = [];
  for (const fam of catalog.families || []) {
    opts.push(`<optgroup label="${esc(fam.family_name)} (${fam.models.length})">`);
    for (const m of fam.models) {
      opts.push(`<option value="${esc(m.id)}">${esc(m.display_name)}</option>`);
      datalist.push(`<option value="${esc(m.id)}">${esc(m.family_name)}</option>`);
    }
    opts.push('</optgroup>');
  }
  const html = opts.join('');
  ['#codex-ref', '#api-ref', '#manual-ref'].forEach((id) => { if ($(id)) $(id).innerHTML = html; });
  $('#model-datalist').innerHTML = datalist.join('');
}

function renderCodexBanner(codex) {
  const el = $('#codex-env-banner');
  if (codex?.cli?.installed) {
    el.className = 'codex-banner ok';
    const cfgModel = codex.config?.model || '沿用官方默认';
    const cfgEffort = codex.config?.reasoningEffort || '默认';
    el.innerHTML = `
      <div><strong>✅ 本机 Codex CLI 已就绪：</strong><code>${esc(codex.cli.version)}</code></div>
      <div style="margin-top:4px;font-size:12px;">当前配置：模型 <code>${esc(cfgModel)}</code> · 思考强度 <code>${esc(cfgEffort)}</code></div>
    `;
    if (codex.config?.model && !$('#codex-model').value) {
      $('#codex-model').value = codex.config.model;
      autoSelectReference(codex.config.model, '#codex-ref');
    }
  } else {
    el.className = 'codex-banner warn';
    el.innerHTML = `<div><strong>⚠️ 本机未检测到 Codex CLI</strong>，可切换右侧「🔌 API / 中转站全自动」或「📋 网页免Key」。</div>`;
  }
}

function autoSelectReference(modelStr, selectSel) {
  if (!modelStr || !state.catalog?.models) return;
  const low = modelStr.toLowerCase().replace(/^[a-z0-9_-]+\//, '').replace(/-(codex|chat|latest)$/g, '');
  const exact = state.catalog.models.find((m) => m.id.toLowerCase() === low || low.includes(m.id.toLowerCase()));
  if (exact) $(selectSel).value = exact.id;
}

/* =========================================================================
 * MULTI-VENDOR SIDEBAR (ALL / CODEX / ANTIGRAVITY / CLAUDE / CURSOR...) + HUBS
 * ========================================================================= */
function vendorLabel() {
  if (state.vendor === 'all') return '全部厂商';
  const found = (state.vendorsList || []).find((v) => v.id === state.vendor);
  if (found) return found.displayName;
  const fallback = { codex: 'Codex', antigravity: 'Antigravity', claude_code: 'Claude Code', cursor: 'Cursor', gemini_cli: 'Gemini CLI', cline: 'Cline / Roo' };
  return fallback[state.vendor] || state.vendor;
}

function renderVendorSwitcherOptions() {
  const sel = $('#vendor-switcher');
  if (!sel) return;
  const list = state.vendorsList || [];
  if (!list.length) {
    if (sel.value !== state.vendor) sel.value = state.vendor;
    return;
  }
  const totalAll = list.reduce((s, v) => s + (v.convCount || 0), 0);
  // Show "全部厂商" + all vendors that have conversations (or Codex/Antigravity/current selection)
  const visibleVendors = list.filter((v) => v.convCount > 0 || v.id === state.vendor || v.id === 'codex' || v.id === 'antigravity');
  const opts = [`<option value="all">🌐 全部厂商 (${totalAll})</option>`];
  for (const v of visibleVendors) {
    opts.push(`<option value="${esc(v.id)}">${esc(v.displayName)} (${v.convCount})</option>`);
  }
  sel.innerHTML = opts.join('');
  sel.value = state.vendor;
}

function syncVendorUi() {
  renderVendorSwitcherOptions();
  const dirInput = $('#codex-custom-dir');
  if (dirInput) {
    const found = (state.vendorsList || []).find((v) => v.id === state.vendor);
    dirInput.placeholder = state.vendor === 'all'
      ? '请在顶部「🗄️ 建表/导出」中按厂商配置目录'
      : (found?.defaultHint || '自定义本地扫描目录');
    dirInput.disabled = state.vendor === 'all';
  }
}

function vendorMicroBadgeHtml(p) {
  if (state.vendor !== 'all') return '';
  const b = p.vendorBadge || p.vendorName || p.vendor || '';
  return b ? `<span class="vendor-micro-badge">${esc(b)}</span>` : '';
}

function syncRailTabPills() {
  $$('[data-rail-tab]').forEach((b) => b.classList.toggle('active', b.dataset.railTab === state.railTab));
}

function getFilteredRailProjects() {
  const list = state.allProjects || [];
  if (state.railTab === 'downgraded') {
    return list
      .filter((p) => (p.downgrade?.score ?? 100) < 80)
      .sort((a, b) => (a.downgrade?.score ?? 100) - (b.downgrade?.score ?? 100));
  }
  if (state.railTab === 'split') {
    return list.filter((p) => p.isSplit);
  }
  return list;
}

function hideAllStages() {
  ['#stage-overview', '#stage-downgrade-hub', '#stage-switch-hub', '#stage-project-detail'].forEach((id) => {
    $(id)?.classList.add('hidden');
  });
}

async function loadProjectsList(silent = false, extraOpts = {}) {
  syncVendorUi();
  if (state.demoMode) {
    const demo = window.ModelDialCharts.buildDemoPortfolio();
    $('#demo-banner').classList.remove('hidden');
    applyProjectsPayload(demo);
    return;
  }

  $('#demo-banner').classList.add('hidden');
  try {
    const params = new URLSearchParams();
    params.set('vendor', state.vendor);
    if (state.projectSearch) params.set('q', state.projectSearch);
    if (state.customCodexDir) params.set('dir', state.customCodexDir);
    if (extraOpts.refresh) params.set('refresh', '1');

    const data = await api(`/api/projects?${params.toString()}`);
    if (silent) {
      const oldSig = state.allProjects.map((p) => `${p.id}:${p.title}:${p.updatedAt}:${p.downgrade?.score}`).join('|');
      const newSig = (data.projects || []).map((p) => `${p.id}:${p.title}:${p.updatedAt}:${p.downgrade?.score}`).join('|');
      if (oldSig === newSig) return;
    }
    applyProjectsPayload(data);
    if (extraOpts.refresh && data.lastSyncResult) {
      const r = data.lastSyncResult;
      const ms = r.totalDurationMs ?? r.durationMs ?? 0;
      const add = r.totalAdded ?? r.added ?? 0;
      const upd = r.totalUpdated ?? r.updated ?? 0;
      const skp = r.totalSkipped ?? r.skipped ?? 0;
      toast(`已同步（${ms}ms）：新增 ${add} · 更新 ${upd} · 跳过未变动 ${skp}`);
    }
  } catch (err) {
    if (!silent) toast(`扫描本地项目失败：${err.message}`);
  }
}

function applyProjectsPayload(data) {
  if (Array.isArray(data.vendors) && data.vendors.length) {
    state.vendorsList = data.vendors;
  }
  if (data.tables) state.dbTables = data.tables;
  if (data.dbPath) state.dbPath = data.dbPath;
  if (data.firstBuildBanner) {
    const b = data.firstBuildBanner;
    toast(`✅ 首次自动建表完成：发现 ${b.detectedVendorCount} 个客户端共 ${b.totalConversations} 条对话（耗时 ${b.totalDurationMs}ms）`, 5200);
  }
  syncVendorUi();

  state.allProjects = data.projects || [];
  state.tokenStats = data.tokenStats || computeClientTokenStats(state.allProjects);
  state.projects = getFilteredRailProjects();
  state.workspaces = data.workspaces || [];
  state.portfolioVisual = data.visual || { morphByModel: [], morphByHealth: [], raceFrames: [] };
  state.codexSessionsDir = data.codexSessionsDir || '';

  const splitCnt = data.stats?.splitProjects ?? state.allProjects.filter((p) => p.isSplit).length;
  $('#badge-projects').textContent = state.allProjects.length;
  $('#stat-split-summary').textContent = `${splitCnt} 个中途换模`;
  renderSidebarTokenMini();

  syncRailTabPills();
  renderCodexRail();

  if (state.stageMode === 'overview') {
    renderOverviewStage();
    return;
  }
  if (state.stageMode === 'downgrade_hub') {
    renderDowngradeHub();
    return;
  }
  if (state.stageMode === 'switch_hub') {
    renderSwitchHub();
    return;
  }

  // Keep current selection or auto-select the most recent project
  const pool = state.projects.length ? state.projects : state.allProjects;
  if (state.selectedProjectId && state.allProjects.some((p) => p.id === state.selectedProjectId)) {
    selectProject(state.selectedProjectId, state.focusedSegmentIndex);
  } else if (pool.length) {
    selectProject(pool[0].id, null);
  } else {
    renderEmptyStage();
  }
}

function renderCodexRail() {
  const host = $('#codex-rail-list');
  state.projects = getFilteredRailProjects();
  if (!state.projects.length) {
    const emptyMsg = state.railTab === 'downgraded'
      ? `${vendorLabel()} 当前所有项目均为正常未降智（≥80分）`
      : state.railTab === 'split'
        ? `${vendorLabel()} 当前未发现中途换模的项目对话`
        : `未扫描到 ${vendorLabel()} 本地项目对话`;
    host.innerHTML = `
      <div class="empty-state" style="padding:28px 14px;">
        <div class="empty-icon">${state.railTab === 'all' ? '📭' : '✅'}</div>
        <div class="empty-title" style="font-size:13.5px;">${esc(emptyMsg)}</div>
        <div class="empty-sub" style="font-size:12px;">可点击上方 <strong>🎬</strong> 预览演示样例，或切换左上角厂商。</div>
      </div>
    `;
    return;
  }

  const renderProjectRow = (p) => {
    const isSel = state.stageMode === 'project' && state.selectedProjectId === p.id;
    const segs = p.segments || [];
    const showChildren = p.isSplit && isSel;
    const dg = p.downgrade || { score: 100, shortLabel: '正常', color: '#10b981', source: 'log_analysis' };

    return `
      <div class="rail-item-wrap">
        <div class="rail-item ${isSel ? 'selected' : ''}" data-rail-proj="${esc(p.id)}" title="${esc(p.title)} · 智力评分 ${dg.score}/100 (${esc(dg.gradeLabel || dg.shortLabel)}，100分为未降智)">
          <div style="flex:1;min-width:0;">
            <div class="rail-item-title">${esc(p.title)}</div>
            <div class="rail-ws-micro">
              ${vendorMicroBadgeHtml(p)}
              <span>${p.kind === 'detection' ? '🔬 检测' : `📁 ${esc(p.workspaceName)}`}</span>
              <span>· ${p.totalTurns}次对话</span>
              <span>· ${esc(fmtRelativeShort(p.updatedAt))}</span>
            </div>
          </div>
          <span class="rail-item-right">
            ${p.isSplit ? `<span class="rail-split-tag ${p.downgradeLevel === 'high' ? 'high' : ''}">⚡${p.segmentCount}</span>` : ''}
            <span class="rail-score-pill" style="background:${esc(dg.color)};" title="${esc(dg.sourceLabel || '')}：智力评分 ${dg.score}/100（100分为未降智）">${dg.source === 'wasm_verified' ? '🔬' : ''}${dg.score}分</span>
          </span>
        </div>
        ${showChildren ? `
          <div class="rail-subitems">
            ${segs.map((seg) => {
              const isAct = state.focusedSegmentIndex === seg.segmentIndex;
              const prefix = seg.segmentIndex === segs.length ? '└' : '├';
              return `
                <div class="rail-subitem ${isAct ? 'active-seg' : ''}" data-rail-sub-proj="${esc(p.id)}" data-rail-seg="${seg.segmentIndex}">
                  <span class="rail-subitem-left">
                    <span style="opacity:0.55;font-family:Consolas,monospace;">${prefix}</span>
                    <span class="seg-dot" style="background:${esc(seg.color)};"></span>
                    <span>子项${seg.segmentIndex} · ${esc(seg.detectedModel)}</span>
                  </span>
                  <span>${seg.downgradeScore != null ? `${seg.downgradeScore}分` : `${seg.sharePct}%`}</span>
                </div>
              `;
            }).join('')}
          </div>
        ` : ''}
      </div>
    `;
  };

  const sessionItems = state.projects.filter((p) => p.kind !== 'detection');
  const detectItems = state.projects.filter((p) => p.kind === 'detection');

  let html = '';
  if (sessionItems.length) {
    const groupTitle = state.railTab === 'downgraded'
      ? '降智项目（按分数从低到高）'
      : state.railTab === 'split'
        ? '中途换模项目'
        : `最近项目 (${vendorLabel()})`;
    html += `
      <div class="rail-group">
        <div class="rail-group-head" data-toggle-group="__recent__">
          <span class="rail-group-label"><span>${state.collapsedGroups.has('__recent__') ? '▸' : '▾'}</span> <span>${esc(groupTitle)}</span></span>
          <span>${sessionItems.length}</span>
        </div>
        ${!state.collapsedGroups.has('__recent__') ? `<div>${sessionItems.map(renderProjectRow).join('')}</div>` : ''}
      </div>
    `;
  }
  if (detectItems.length) {
    html += `
      <div class="rail-group">
        <div class="rail-group-head" data-toggle-group="__detect__">
          <span class="rail-group-label"><span>${state.collapsedGroups.has('__detect__') ? '▸' : '▾'}</span> <span>🔬 指纹实测记录</span></span>
          <span>${detectItems.length}</span>
        </div>
        ${!state.collapsedGroups.has('__detect__') ? `<div>${detectItems.map(renderProjectRow).join('')}</div>` : ''}
      </div>
    `;
  }

  host.innerHTML = html;

  host.querySelectorAll('[data-toggle-group]').forEach((el) => {
    el.addEventListener('click', () => {
      const name = el.dataset.toggleGroup;
      if (state.collapsedGroups.has(name)) state.collapsedGroups.delete(name);
      else state.collapsedGroups.add(name);
      renderCodexRail();
    });
  });

  host.querySelectorAll('[data-rail-proj]').forEach((el) => {
    el.addEventListener('click', () => {
      selectProject(el.dataset.railProj, null);
    });
  });

  host.querySelectorAll('[data-rail-sub-proj]').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const pid = el.dataset.railSubProj;
      const segIdx = Number(el.dataset.railSeg);
      const nextSeg = state.focusedSegmentIndex === segIdx ? null : segIdx;
      selectProject(pid, nextSeg);
    });
  });
}

async function selectProject(projectId, focusedSegmentIndex = null, jumpTurnIndex = null) {
  const isNewProject = state.selectedProjectId !== projectId || state.stageMode !== 'project';
  state.selectedProjectId = projectId;
  state.focusedSegmentIndex = focusedSegmentIndex;
  state.stageMode = 'project';
  if (isNewProject) state.racePlayedForProjectId = null;

  hideAllStages();
  $('#stage-project-detail').classList.remove('hidden');
  renderCodexRail();

  const cached = state.allProjects.find((p) => p.id === projectId);
  if (!cached) {
    renderEmptyStage();
    return;
  }

  state.selectedProjectFull = cached;
  renderProjectStage(cached, { jumpTurnIndex });

  if (!state.demoMode && cached.kind && cached.kind.endsWith('_session')) {
    try {
      const res = await api(`/api/projects/${encodeURIComponent(projectId)}`);
      if (state.selectedProjectId === projectId && state.stageMode === 'project' && res.project) {
        state.selectedProjectFull = res.project;
        // Upgrade prompt/reply full text without replaying the race a second time!
        renderProjectStage(res.project, { jumpTurnIndex, skipRaceReplay: true });
      }
    } catch {
      // Cached summary already rendered cleanly
    }
  }
}

function renderEmptyStage() {
  hideAllStages();
  $('#stage-project-detail').classList.remove('hidden');
  $('#stage-project-detail').innerHTML = `
    <div class="empty-state" style="padding:70px 20px;">
      <div class="empty-icon">📂</div>
      <div class="empty-title">暂未检测到 ${esc(vendorLabel())} 本地项目对话</div>
      <div class="empty-sub">点击左上角切换厂商或点击 <strong>🎬</strong> 体验演示样例；也可以前往顶部「⚡ 一键自动检测」开始检测。</div>
    </div>
  `;
}

function renderProjectStage(p, opts = {}) {
  const host = $('#stage-project-detail');
  const segs = p.segments || [];
  const allTurns = p.turns || [];
  const dg = p.downgrade || { score: 100, deduction: 0, grade: 'normal', gradeLabel: '正常未降智', color: '#10b981', source: 'log_analysis', sourceLabel: '📊 日志行为评估', breakdown: [], summary: '' };
  const tgs = p.turnGradeSummary || { totalTurns: allTurns.length, avgScore: dg.score, lowestScore: dg.score, lowestTurnIndex: null, items: [] };
  const visibleTurns = state.focusedSegmentIndex
    ? allTurns.filter((t) => t.segmentIndex === state.focusedSegmentIndex)
    : allTurns;

  if (state.detailMorph) { state.detailMorph.destroy(); state.detailMorph = null; }
  if (state.detailRace) { state.detailRace.destroy(); state.detailRace = null; }

  const backHubMap = {
    downgraded: { label: '← 返回降智诊断中心', fn: () => renderDowngradeHub() },
    split: { label: '← 返回换模追踪台', fn: () => renderSwitchHub() },
    ranking: { label: '← 返回智力评分排行', fn: () => renderOverviewStage() }
  };
  const backHub = backHubMap[state.railTab] || null;

  const actionsHtml = state.demoMode
    ? '<span class="badge badge-info">演示样例项目</span>'
    : p.kind === 'codex_session'
      ? `
        <button class="btn btn-primary btn-sm" id="btn-fork-audit-proj" title="通过 codex exec fork --ephemeral 带入本项目上下文零污染实测 WASM 指纹，结果直接绑定到本项目">🔬 带入上下文一键 WASM 实测</button>
        <button class="btn btn-ghost btn-sm" id="btn-retest-proj">⚡ 纯净新对话复测</button>
        ${p.hasFingerprintSequence ? '<button class="btn btn-ghost btn-sm" id="btn-fp-proj-session">🧪 鉴定历史指纹</button>' : ''}
      `
      : p.kind && p.kind.endsWith('_session')
        ? `
          <span class="badge badge-info">${esc(p.vendorName || '本地')} 日志分析</span>
          <button class="btn btn-ghost btn-sm" id="btn-agy-open-auto">⚡ 前往自动指纹检测</button>
        `
        : `
          <a class="btn btn-ghost btn-sm" href="/api/runs/${encodeURIComponent(p.rawId)}/export" download>⬇ 导出报告 JSON</a>
          <button class="btn btn-ghost btn-sm" id="btn-delete-proj-run">🗑 删除</button>
        `;

  // 1. Overall Conversation Downgrade Ratio Bar (正常% / 轻度% / 中度% / 重度%)
  const activeGradeItems = (tgs.items || []).filter((x) => x.count > 0);
  const overallRatioBarHtml = activeGradeItems.length
    ? activeGradeItems.map((x) => `
        <div class="overall-ratio-seg" style="width:${Math.max(5, x.pct)}%;background:${esc(x.color)};" title="${esc(x.name)}：${x.count} 次 (${x.pct}%)"></div>
      `).join('')
    : `<div class="overall-ratio-seg" style="width:100%;background:${esc(dg.color)};"></div>`;

  const overallRatioLegendHtml = (tgs.items || []).map((x) => `
    <span class="overall-ratio-legend-item">
      <span class="seg-dot" style="background:${esc(x.color)};"></span>
      <span>${esc(x.short)} <strong>${x.count}次</strong> (${x.pct}%)</span>
    </span>
  `).join('');

  const breakdownHtml = (dg.breakdown || []).map((b) => {
    const pct = Math.min(100, Math.round((b.value / Math.max(1, b.max || 40)) * 100));
    return `
      <div class="dg-factor-card">
        <div class="dg-factor-top">
          <span>${esc(b.name)}</span>
          <span style="color:${b.value > 0 ? esc(b.color) : 'var(--ok)'};">${b.value > 0 ? `-${b.value} 分` : '不扣分'}</span>
        </div>
        <div class="dg-factor-bar"><div style="width:${Math.max(b.value > 0 ? 8 : 0, pct)}%;background:${esc(b.color)};"></div></div>
        <div class="dg-factor-detail">${esc(b.detail)}</div>
      </div>
    `;
  }).join('');

  // 2. Mid-session Model Split Progress Bar (shown cleanly when split, or compact bar when single model)
  const progressBarHtml = segs.map((seg) => `
    <div class="big-timeline-seg ${state.focusedSegmentIndex === seg.segmentIndex ? 'focused' : ''} ${seg.status === 'inconsistent' ? 'is-alert' : ''}"
         data-focus-seg="${seg.segmentIndex}"
         style="flex:${Math.max(14, seg.sharePct)};background:linear-gradient(135deg, ${esc(seg.color)}, ${esc(seg.color)}cc);">
      <div class="big-timeline-seg-name">${segs.length > 1 ? `子项 #${seg.segmentIndex} · ` : '全程 · '}${esc(seg.detectedModel)}</div>
      <div class="big-timeline-seg-sub">第 ${seg.startTurn}–${seg.endTurn} 次提问 · ${seg.sharePct}% · ${seg.downgradeScore ?? 100}分</div>
    </div>
  `).join('');

  // 3. Per-Prompt-Turn Color Spectrum Strip (#1 -> #N)
  const spectrumHtml = visibleTurns.map((t) => `
    <div class="turn-spectrum-tile" data-jump-turn="${t.turnIndex}" style="background:${esc(t.downgradeColor || '#10b981')};" title="第 ${t.turnIndex} 次提问 · ${t.downgradeScore ?? 100}分 (${esc(t.downgradeLabel || '正常')})：${esc(t.promptExcerpt || '')}">
      <div class="turn-spectrum-num">#${t.turnIndex}${t.switchedBeforeTurn ? '⚡' : ''}</div>
      <div class="turn-spectrum-score">${t.downgradeScore ?? 100}分</div>
    </div>
  `).join('');

  // 4. Per-Prompt-Turn Downgrade Visual Ratio Table (EVERY prompt input -> visual bar + score + share% + reason!)
  const segByIdx = new Map(segs.map((s) => [s.segmentIndex, s]));
  const ratioTableRowsHtml = visibleTurns.length
    ? visibleTurns.map((t, idx) => {
        const seg = segByIdx.get(t.segmentIndex);
        const prevTurn = idx > 0 ? visibleTurns[idx - 1] : null;
        const showSwitchBanner = t.switchedBeforeTurn || (prevTurn && prevTurn.segmentIndex !== t.segmentIndex);
        const switchRow = showSwitchBanner
          ? `
            <tr class="tr-switch-row ${seg?.switchFromPrev?.risk === 'high' ? 'high' : ''}">
              <td colspan="5">
                ⚡ 中途换模拐点（${esc(fmtClock(t.timestamp))} · 第 ${t.turnIndex} 次提问前）：
                <code>${esc(t.switchedBeforeTurn?.fromModel || prevTurn?.model || '-')}</code> → <code>${esc(t.model)}</code>
                ${seg?.switchFromPrev?.note ? ` · ${esc(seg.switchFromPrev.note)}` : ''}
              </td>
            </tr>
          `
          : '';

        const sc = t.downgradeScore ?? 100;
        const ded = t.deduction ?? (100 - sc);
        const col = t.downgradeColor || '#10b981';
        const sharePct = t.downgradeSharePct ?? 0;
        const reasonsText = (t.downgradeReasons || []).join(' · ');

        return `
          ${switchRow}
          <tr class="turn-ratio-row" id="turn-row-${t.turnIndex}">
            <td style="white-space:nowrap;width:86px;">
              <div><strong>#${t.turnIndex}</strong> <span class="turn-time" style="font-size:11.5px;">${esc(fmtClock(t.timestamp))}</span></div>
              ${t.reasoningRatioPct != null ? `<div class="hint" style="margin-top:3px;">🧠 思考 ${t.reasoningRatioPct}%</div>` : ''}
            </td>
            <td style="min-width:220px;">
              <div class="turn-prompt-excerpt" style="margin-bottom:4px;">「${esc(t.promptExcerpt || '(无文本)')}」</div>
              ${(t.keyPhrases?.length) ? `<div class="turn-keywords" style="margin-bottom:4px;">${t.keyPhrases.map((k) => `<span class="kw-chip">${esc(k)}</span>`).join('')}</div>` : ''}
              ${t.replyExcerpt ? `<div class="hint" style="font-size:11.5px;">🤖 ${esc(t.replyExcerpt.slice(0, 95))}${t.replyExcerpt.length > 95 ? '…' : ''}</div>` : ''}
              ${(t.promptFull && t.promptFull.length > (t.promptExcerpt || '').length + 10) || t.replyFull ? `
                <details class="turn-expand">
                  <summary>查看完整提示词与回复</summary>
                  <div class="raw-box"><strong>【完整提示词】</strong>\n${esc(t.promptFull || t.promptExcerpt || '')}${t.replyFull ? `\n\n<strong>【完整回复】</strong>\n${esc(t.replyFull)}` : ''}</div>
                </details>
              ` : ''}
            </td>
            <td style="white-space:nowrap;width:130px;">
              <code>${esc(t.model)}</code>
              ${t.effort && t.effort !== 'default' ? `<div class="hint" style="margin-top:3px;">effort=${esc(t.effort)}</div>` : ''}
              ${t.tokensDelta ? `<div class="hint">+${t.tokensDelta.toLocaleString()} tok</div>` : ''}
            </td>
            <td style="width:205px;">
              <div class="tr-bar-wrap">
                <div class="tr-bar-nums">
                  <strong style="color:${esc(col)};">${sc} / 100 · ${esc(t.downgradeShort || '正常')}</strong>
                  <span class="hint">${ded > 0 ? `扣${ded}分 (${sharePct}%)` : '满血未扣'}</span>
                </div>
                <div class="tr-bar-track">
                  <div class="tr-bar-fill" style="width:${Math.max(4, sc)}%;background:${esc(col)};"></div>
                </div>
              </div>
            </td>
            <td style="min-width:170px;font-size:12px;color:var(--text-muted);">
              ${esc(reasonsText || '未扣分')}
            </td>
          </tr>
        `;
      }).join('')
    : '<tr><td colspan="5"><div class="empty-state" style="padding:18px;">该项目暂无可解析的单次提示词记录。</div></td></tr>';

  host.innerHTML = `
    ${backHub ? `<div style="margin-bottom:8px;"><button class="inline-link-btn" id="btn-back-to-hub" style="font-size:13px;">${esc(backHub.label)}</button></div>` : ''}
    <div class="stage-head">
      <div style="min-width:0;flex:1;">
        <h1>${esc(p.title)}</h1>
        <div class="stage-sub">
          <span>📁 ${esc(p.workspaceName || p.projectName)}</span>
          ${p.cwd ? `<code>${esc(p.cwd)}</code>` : ''}
          <span>🕒 ${esc(fmtTime(p.startedAt))}</span>
          <span>💬 共 ${tgs.totalTurns} 次提问对话</span>
          ${p.totalTokens ? `<span>🪙 ${p.totalTokens.toLocaleString()} Tokens</span>` : ''}
        </div>
      </div>
      <div class="stage-actions">${actionsHtml}</div>
    </div>

    <div id="proj-extra-result"></div>

    <!-- BLOCK 1: OVERALL CONVERSATION DOWNGRADE SUMMARY & GRADE RATIO -->
    <div class="card downgrade-hero-card">
      <div class="dg-meter-box">
        <div><span class="dg-score-big" style="color:${esc(dg.color)};">${dg.score}</span><span class="dg-score-unit">/ 100</span></div>
        <div class="dg-grade-label" style="color:${esc(dg.color)};">${esc(dg.gradeLabel)}</div>
        <div class="dg-source-tag">${esc(dg.sourceLabel)}</div>
        <div class="dg-bar-track"><div class="dg-bar-fill" style="width:${Math.max(4, dg.score)}%;background:${esc(dg.color)};"></div></div>
        <div class="hint" style="margin-top:7px;">单次均分 ${tgs.avgScore} · 最低 ${tgs.lowestScore ?? dg.score}分${tgs.lowestTurnIndex ? ` (#${tgs.lowestTurnIndex})` : ''}</div>
        ${dg.verifiedDetectedModel ? `<div style="margin-top:5px;font-size:11.5px;">WASM 实测：<code>${esc(dg.verifiedDetectedModel)}</code></div>` : ''}
      </div>
      <div>
        <div style="font-size:15px;font-weight:800;margin-bottom:4px;">本对话总体智力评分与等级比例 <span class="hint" style="font-weight:500;">（100分 = 满血未降智，降智才扣分）</span></div>
        <div style="font-size:13px;color:var(--text-muted);line-height:1.55;">${esc(dg.summary)}</div>
        <div class="overall-ratio-bar">${overallRatioBarHtml}</div>
        <div class="overall-ratio-legend">${overallRatioLegendHtml}</div>
        <div class="dg-breakdown-grid">${breakdownHtml}</div>
      </div>
    </div>

    <!-- BLOCK 2: PER-PROMPT-TURN DOWNGRADE VISUALIZATION & RATIO TABLE -->
    <div class="card">
      <div class="card-header" style="margin-bottom:8px;">
        <div>
          <h2>📊 每次提示词对话智力评分比例表（共 ${visibleTurns.length} 次提问）</h2>
          <div class="viz-card-sub">点击上方彩色轮次块可快速定位；没降智即为 100 分，发生降智信号才逐项扣分并显示扣分占比</div>
        </div>
        ${state.focusedSegmentIndex ? '<button class="inline-link-btn" id="btn-clear-focus">显示全部子项轮次</button>' : ''}
      </div>

      ${p.isSplit ? `<div class="big-timeline-track" style="margin-bottom:10px;">${progressBarHtml}</div>` : ''}
      ${visibleTurns.length ? `<div class="turn-spectrum-strip">${spectrumHtml}</div>` : ''}

      <div style="overflow-x:auto;">
        <table class="turn-ratio-table">
          <thead>
            <tr>
              <th>轮次与时间</th>
              <th>输入提示词关键语段</th>
              <th>调用模型</th>
              <th>本次智力评分与扣分</th>
              <th>扣分依据说明</th>
            </tr>
          </thead>
          <tbody>${ratioTableRowsHtml}</tbody>
        </table>
      </div>
    </div>

    <!-- BLOCK 3: CLEAN CHART MORPH + AUTO-ONCE CHRONOLOGICAL DOWNGRADE RACE -->
    <div class="viz-studio-grid">
      <div class="card viz-card">
        <div class="card-header" style="margin-bottom:6px;">
          <div>
            <h2>🔄 本对话等级比例</h2>
            <div class="viz-card-sub">一键切换圆环占比与柱状对比</div>
          </div>
        </div>
        <div id="detail-morph-host"></div>
      </div>

      <div class="card viz-card">
        <div class="card-header" style="margin-bottom:6px;">
          <div>
            <h2>🏁 逐次对话 · 降智程度赛跑</h2>
            <div class="viz-card-sub">按对话时间顺序自动演绎一次，点击任意柱条定位到该轮</div>
          </div>
        </div>
        <div id="detail-race-host"></div>
      </div>
    </div>

    ${(p.abilityResults?.length) ? `
      <div class="card">
        <div class="card-header"><h2>🧩 能力快检判分结果</h2></div>
        <div class="check-list">
          ${p.abilityResults.map((a) => `<div class="check-item ${a.passed ? 'ok' : 'fail'}"><strong>${a.passed ? '✅' : '❌'} ${esc(a.title)}</strong>：得分 ${a.score}%（${a.passedConstraints}/${a.totalConstraints} 条约束通过）</div>`).join('')}
        </div>
      </div>
    ` : ''}
  `;

  if (backHub) {
    $('#btn-back-to-hub')?.addEventListener('click', () => backHub.fn());
  }

  const jumpToTurnRow = (turnIdx) => {
    const row = $(`#turn-row-${turnIdx}`);
    if (!row) return;
    host.querySelectorAll('.turn-ratio-row.highlight-turn').forEach((r) => r.classList.remove('highlight-turn'));
    row.classList.add('highlight-turn');
    row.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  // Bind spectrum tile quick-jump to exact turn row
  host.querySelectorAll('[data-jump-turn]').forEach((tile) => {
    tile.addEventListener('click', () => jumpToTurnRow(tile.dataset.jumpTurn));
  });

  // Bind segment focus clicks
  host.querySelectorAll('[data-focus-seg]').forEach((el) => {
    el.addEventListener('click', () => {
      const idx = Number(el.dataset.focusSeg);
      state.focusedSegmentIndex = state.focusedSegmentIndex === idx ? null : idx;
      renderCodexRail();
      renderProjectStage(p, { skipRaceReplay: true });
    });
  });

  $('#btn-clear-focus')?.addEventListener('click', () => {
    state.focusedSegmentIndex = null;
    renderCodexRail();
    renderProjectStage(p, { skipRaceReplay: true });
  });

  // Clean Per-Project Chart Morph (ONLY Grade Ratio Donut <-> Bar, zero redundant knobs)
  const m = p.morphMetrics || {};
  const gradeItems = (m.byTurnGradeRatio && m.byTurnGradeRatio.length)
    ? m.byTurnGradeRatio
    : [{ id: dg.grade || 'normal', name: dg.gradeLabel || '正常未降智', color: dg.color || '#10b981', value: Math.max(1, allTurns.length) }];
  state.detailMorph = new window.ModelDialCharts.ChartMorph('#detail-morph-host', {
    width: 520, height: 218, unit: '次', centerLabel: '智力总分'
  });
  state.detailMorph.setData(gradeItems, { unit: '次', centerLabel: '智力总分', centerValue: `${dg.score}分`, fixedMax: null });

  // Clean Auto-Once Chronological Downgrade Bar Chart Race (plays ONCE per opened project!)
  const shouldPlayOnce = !opts.skipRaceReplay && state.racePlayedForProjectId !== p.id && (p.raceFrames?.length || 0) > 1;
  if (shouldPlayOnce) state.racePlayedForProjectId = p.id;
  state.detailRace = new window.ModelDialCharts.BarChartRace('#detail-race-host', {
    unit: p.raceUnit || '分',
    maxBars: 6,
    frameDurationMs: 700,
    autoPlay: shouldPlayOnce,
    fixedMax: (p.raceUnit || '分') === '分' ? 100 : null,
    onSelect: (item) => {
      if (item?.turnIndex) jumpToTurnRow(item.turnIndex);
      else if (item?.id?.startsWith('turn_')) jumpToTurnRow(item.id.slice(5));
    }
  });
  state.detailRace.setFrames(p.raceFrames || [], { unit: p.raceUnit || '分', fixedMax: (p.raceUnit || '分') === '分' ? 100 : null });

  if (opts.jumpTurnIndex) {
    setTimeout(() => jumpToTurnRow(opts.jumpTurnIndex), 60);
  }

  // Action buttons
  $('#btn-fork-audit-proj')?.addEventListener('click', () => startInlineProjectAudit(p));
  $('#btn-agy-open-auto')?.addEventListener('click', () => switchView('auto'));

  $('#btn-retest-proj')?.addEventListener('click', () => {
    switchView('auto');
    setAutoSource('codex');
    if (p.primaryModel && p.primaryModel !== '未记录') {
      $('#codex-model').value = p.primaryModel;
      autoSelectReference(p.primaryModel, '#codex-ref');
    }
    if (p.effort && ['low', 'medium', 'high', 'xhigh'].includes(String(p.effort).toLowerCase())) {
      $('#codex-effort').value = String(p.effort).toLowerCase();
    }
    $('#codex-label').value = `复测：${p.title.slice(0, 26)}`;
    toast('已自动填入该项目对话的模型配置，正在启动一键指纹核验...');
    startRun('codex');
  });

  $('#btn-fp-proj-session')?.addEventListener('click', async () => {
    const box = $('#proj-extra-result');
    box.innerHTML = '<div class="verdict-banner none"><span class="spinner"></span> 正在对历史回复运行 WASM 指纹鉴定...</div>';
    try {
      const res = await api(`/api/codex/sessions/${encodeURIComponent(p.rawId)}/fingerprint`, {
        method: 'POST',
        body: JSON.stringify({ claimedModel: p.primaryModel || '' })
      });
      const fp = res.fingerprint;
      box.innerHTML = `
        <div class="verdict-banner ${riskClass(fp.downgradeRisk)}">
          <div class="verdict-title">${statusBadgeHtml(fp.status, fp.statusLabel)} <span>指纹识别：${esc(fp.detectedInfo?.display_name || '-')}</span></div>
          <div style="font-size:13px;">${esc(fp.summary)}</div>
        </div>
      `;
    } catch (err) {
      box.innerHTML = `<div class="verdict-banner high">${esc(err.message)}</div>`;
    }
  });

  $('#btn-delete-proj-run')?.addEventListener('click', async () => {
    if (!confirm('确定要删除该项目检测记录吗？')) return;
    await api(`/api/runs/${encodeURIComponent(p.rawId)}`, { method: 'DELETE' });
    state.selectedProjectId = null;
    toast('已删除项目检测记录');
    await loadProjectsList();
  });
}

async function startInlineProjectAudit(p) {
  const box = $('#proj-extra-result');
  if (!box) return;
  if (state.inlineAuditEs) { try { state.inlineAuditEs.close(); } catch {} }
  box.innerHTML = `
    <div class="inline-audit-box">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
        <strong><span class="spinner"></span> 正在通过 <code>codex exec fork --ephemeral</code> 带入本项目上下文进行零污染 WASM 指纹实测（共 2 轮，不会修改原对话）...</strong>
        <button class="btn btn-danger btn-sm" id="btn-cancel-inline-audit">停止</button>
      </div>
      <div id="inline-audit-log" style="margin-top:8px;font-size:12.5px;color:var(--text-muted);">正在准备隔离 Fork 采样...</div>
    </div>
  `;

  try {
    const { runId } = await api(`/api/projects/${encodeURIComponent(p.id)}/audit`, {
      method: 'POST',
      body: JSON.stringify({ useFork: true, mode: 'standard' })
    });
    state.inlineAuditRunId = runId;
    $('#btn-cancel-inline-audit')?.addEventListener('click', async () => {
      await api(`/api/runs/${encodeURIComponent(runId)}/cancel`, { method: 'POST' });
    });

    const es = new EventSource(`/api/runs/${encodeURIComponent(runId)}/stream`);
    state.inlineAuditEs = es;
    es.onmessage = (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      const logEl = $('#inline-audit-log');
      if (msg.type === 'dialog_start' && logEl) {
        logEl.textContent = `正在执行第 ${msg.index}/${msg.total} 轮上下文 Fork 指纹探针...`;
      } else if (msg.type === 'dialog_done' && logEl) {
        const d = msg.dialog;
        logEl.textContent = d.error
          ? `第 ${d.index} 轮失败：${d.error}`
          : `第 ${d.index} 轮完成 → 指纹识别：${d.fingerprint?.detectedInfo?.display_name || '-'}（${d.fingerprint?.statusLabel || '-'}）`;
      } else if (msg.type === 'run_done') {
        es.close();
        state.inlineAuditEs = null;
        toast('本项目 WASM 指纹实测完成！已直接更新该项目的降智程度评分。', 4500);
        loadProjectsList();
      } else if (msg.type === 'run_error') {
        es.close();
        state.inlineAuditEs = null;
        if (logEl) logEl.innerHTML = `<span style="color:var(--danger);">${esc(msg.error || '实测失败')}</span>`;
      }
    };
  } catch (err) {
    box.innerHTML = `<div class="verdict-banner high">${esc(err.message)}</div>`;
  }
}

function renderDowngradeHub() {
  state.stageMode = 'downgrade_hub';
  state.railTab = 'downgraded';
  state.racePlayedForProjectId = null;
  syncRailTabPills();
  hideAllStages();
  const host = $('#stage-downgrade-hub');
  host.classList.remove('hidden');
  renderCodexRail();

  const all = state.allProjects || [];
  const downgraded = all
    .filter((p) => (p.downgrade?.score ?? 100) < 80)
    .sort((a, b) => (a.downgrade?.score ?? 100) - (b.downgrade?.score ?? 100));

  // Aggregate deduction causes across ALL projects
  const causeMap = new Map([
    ['model_switch', { id: 'model_switch', name: '中途换模 / 降档', total: 0, projects: 0, color: '#f97316' }],
    ['thinking_drop', { id: 'thinking_drop', name: '思考深度缩水', total: 0, projects: 0, color: '#8b5cf6' }],
    ['friction', { id: 'friction', name: '纠错返工 / 报错', total: 0, projects: 0, color: '#f59e0b' }],
    ['context_load', { id: 'context_load', name: '长上下文负载', total: 0, projects: 0, color: '#3b82f6' }],
    ['fingerprint', { id: 'fingerprint', name: 'WASM 指纹偏移', total: 0, projects: 0, color: '#ef4444' }]
  ]);

  const worstTurns = [];
  let deductedTurnsTotal = 0;
  for (const p of all) {
    for (const b of (p.downgrade?.breakdown || [])) {
      if (b.value > 0 && causeMap.has(b.id)) {
        const entry = causeMap.get(b.id);
        entry.total += b.value;
        entry.projects += 1;
      }
    }
    for (const t of (p.turns || [])) {
      const sc = t.downgradeScore ?? 100;
      const ded = t.deduction ?? (100 - sc);
      if (ded > 0) {
        deductedTurnsTotal += 1;
        worstTurns.push({ project: p, turn: t, score: sc, deduction: ded });
      }
    }
  }
  worstTurns.sort((a, b) => a.score - b.score || b.deduction - a.deduction);
  const topWorstTurns = worstTurns.slice(0, 10);

  const causes = [...causeMap.values()].filter((c) => c.total > 0).sort((a, b) => b.total - a.total);
  const causeTotalPts = causes.reduce((s, c) => s + c.total, 0) || 1;
  const lowestTurn = topWorstTurns[0] || null;
  const verifiedCnt = downgraded.filter((p) => p.downgrade?.source === 'wasm_verified').length;

  host.innerHTML = `
    <div class="stage-head">
      <div>
        <h1>🔴 ${esc(vendorLabel())} · 降智诊断中心</h1>
        <div class="stage-sub">汇总所有被扣分的项目与最严重掉分轮次，快速定位降智诱因（100 分为满血未降智，分数低于 80 归入降智）。</div>
      </div>
    </div>

    <div class="kpi-grid-4">
      <div class="kpi-tile">
        <div class="kpi-label">降智项目数 (&lt;80分)</div>
        <div class="kpi-value" style="color:${downgraded.length ? '#ef4444' : '#10b981'};">${downgraded.length}</div>
        <div class="kpi-sub">占全部 ${all.length} 个项目的 ${all.length ? Math.round((downgraded.length / all.length) * 100) : 0}%</div>
      </div>
      <div class="kpi-tile">
        <div class="kpi-label">存在扣分的提问轮次</div>
        <div class="kpi-value" style="color:#f59e0b;">${deductedTurnsTotal}</div>
        <div class="kpi-sub">跨全部对话累计检出</div>
      </div>
      <div class="kpi-tile">
        <div class="kpi-label">最低单轮智力分</div>
        <div class="kpi-value" style="color:${lowestTurn ? esc(lowestTurn.turn.downgradeColor) : '#10b981'};">${lowestTurn ? `${lowestTurn.score}分` : '100分'}</div>
        <div class="kpi-sub">${lowestTurn ? esc(lowestTurn.project.title.slice(0, 16)) : '全库满血稳定'}</div>
      </div>
      <div class="kpi-tile">
        <div class="kpi-label">已 WASM 指纹实测</div>
        <div class="kpi-value" style="color:var(--primary);">${verifiedCnt}</div>
        <div class="kpi-sub">可点击下方按钮发起实测复核</div>
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <div>
          <h2>📌 降智诱因归因统计</h2>
          <div class="viz-card-sub">统计全部项目中各类降智信号累计扣掉的分数占比</div>
        </div>
      </div>
      ${causes.length
        ? causes.map((c) => {
            const pct = Math.round((c.total / causeTotalPts) * 100);
            return `
              <div class="hub-cause-row">
                <strong style="font-size:13px;">${esc(c.name)}</strong>
                <div class="hub-cause-track"><div class="hub-cause-fill" style="width:${Math.max(4, pct)}%;background:${esc(c.color)};"></div></div>
                <div style="text-align:right;font-size:12px;">
                  <strong style="color:${esc(c.color)};">-${c.total}分</strong>
                  <span class="hint">(${pct}% · ${c.projects}项)</span>
                </div>
              </div>
            `;
          }).join('')
        : '<div class="empty-state" style="padding:20px;">🎉 当前全部项目均为 100 分满血状态，未检出降智扣分！</div>'}
    </div>

    <div class="card">
      <div class="card-header">
        <div>
          <h2>🎯 全库最严重降智单轮 Top ${topWorstTurns.length}</h2>
          <div class="viz-card-sub">跨所有项目精准揪出掉分最狠的具体提问，点击直接跳进该轮次</div>
        </div>
      </div>
      ${topWorstTurns.length
        ? `<div class="overview-rank-list">
            ${topWorstTurns.map((item, idx) => `
              <div class="hub-turn-row" data-jump-proj="${esc(item.project.id)}" data-jump-turn-idx="${item.turn.turnIndex}">
                <strong style="text-align:center;color:${esc(item.turn.downgradeColor)};">#${idx + 1}</strong>
                <div style="min-width:0;">
                  <div style="font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">「${esc(item.turn.promptExcerpt || '(无文本)')}」</div>
                  <div class="hint" style="margin-top:2px;">${esc(item.project.title.slice(0, 32))} · 第 ${item.turn.turnIndex} 轮 · ${(item.turn.downgradeReasons || []).slice(0, 2).join(' / ')}</div>
                </div>
                <div style="font-size:12px;"><code>${esc(item.turn.model)}</code></div>
                <div style="text-align:right;">
                  <strong style="color:${esc(item.turn.downgradeColor)};">${item.score}分</strong>
                  <div class="hint">扣 ${item.deduction} 分</div>
                </div>
              </div>
            `).join('')}
          </div>`
        : '<div class="empty-state" style="padding:20px;">暂无被扣分的提问轮次。</div>'}
    </div>

    <div class="card">
      <div class="card-header">
        <div>
          <h2>📋 降智项目列表（${downgraded.length} 个）</h2>
          <div class="viz-card-sub">按得分从低到高排列，点击任意项目查看完整时间轴与降智赛跑</div>
        </div>
      </div>
      ${downgraded.length
        ? `<div class="overview-rank-list">
            ${downgraded.map((p, idx) => {
              const dg = p.downgrade;
              return `
                <div class="overview-rank-row" data-hub-open-proj="${esc(p.id)}">
                  <strong style="text-align:center;">#${idx + 1}</strong>
                  <div style="min-width:0;">
                    <div style="font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(p.title)}</div>
                    <div class="hint">${esc(p.workspaceName)} · <code>${esc(p.primaryModel)}</code> · ${p.totalTurns}轮${p.isSplit ? ` · ⚡${p.segmentCount}段` : ''}</div>
                  </div>
                  <span class="hint">${esc(dg.sourceLabel)}</span>
                  <div class="dg-bar-track" style="margin:0;"><div class="dg-bar-fill" style="width:${Math.max(4, dg.score)}%;background:${esc(dg.color)};"></div></div>
                  <strong style="text-align:right;color:${esc(dg.color)};">${dg.score}分 · ${esc(dg.shortLabel)}</strong>
                </div>
              `;
            }).join('')}
          </div>`
        : '<div class="empty-state" style="padding:24px;">✅ 全部项目均 ≥ 80 分，暂无降智项目。</div>'}
    </div>
  `;

  host.querySelectorAll('[data-jump-proj]').forEach((el) => {
    el.addEventListener('click', () => {
      selectProject(el.dataset.jumpProj, null, Number(el.dataset.jumpTurnIdx));
    });
  });
  host.querySelectorAll('[data-hub-open-proj]').forEach((el) => {
    el.addEventListener('click', () => selectProject(el.dataset.hubOpenProj, null));
  });
}

function renderSwitchHub() {
  state.stageMode = 'switch_hub';
  state.railTab = 'split';
  state.racePlayedForProjectId = null;
  syncRailTabPills();
  hideAllStages();
  const host = $('#stage-switch-hub');
  host.classList.remove('hidden');
  renderCodexRail();

  const all = state.allProjects || [];
  const switched = all.filter((p) => p.isSplit);

  // Collect switch flows and before/after deltas
  const flowCounts = new Map();
  let totalSwitches = 0;
  let highRiskSwitches = 0;
  const scoreDrops = [];

  for (const p of switched) {
    const segs = p.segments || [];
    for (let i = 1; i < segs.length; i++) {
      totalSwitches += 1;
      const prev = segs[i - 1];
      const cur = segs[i];
      const sw = cur.switchFromPrev || { badge: '中途换模', risk: 'medium' };
      if (sw.risk === 'high') highRiskSwitches += 1;
      const key = `${prev.detectedModel} → ${cur.detectedModel}`;
      if (!flowCounts.has(key)) flowCounts.set(key, { key, from: prev.detectedModel, to: cur.detectedModel, count: 0, badge: sw.badge, risk: sw.risk });
      flowCounts.get(key).count += 1;
      scoreDrops.push((cur.downgradeScore ?? 100) - (prev.downgradeScore ?? 100));
    }
  }

  const avgDelta = scoreDrops.length ? Math.round(scoreDrops.reduce((a, b) => a + b, 0) / scoreDrops.length) : 0;
  const flows = [...flowCounts.values()].sort((a, b) => b.count - a.count);

  const cardsHtml = switched.length
    ? switched.map((p) => {
        const segs = p.segments || [];
        const dg = p.downgrade || { score: 100, color: '#10b981', shortLabel: '正常' };
        const pivotTurn = (p.turns || []).find((t) => t.switchedBeforeTurn) || (p.turns || []).find((t) => t.segmentIndex > 1);
        const isHigh = segs.some((s) => s.switchFromPrev?.risk === 'high');

        const segBlocksHtml = segs.map((seg, i) => {
          const prev = i > 0 ? segs[i - 1] : null;
          const delta = prev ? (seg.downgradeScore ?? 100) - (prev.downgradeScore ?? 100) : 0;
          const sw = seg.switchFromPrev;
          const arrowHtml = i > 0
            ? `<div class="switch-seg-arrow ${sw?.risk === 'high' ? 'high' : ''}">
                 <span>${esc(sw?.badge || '换模')}</span>
                 <span style="font-size:16px;">→</span>
                 <span>${delta === 0 ? '持平' : delta < 0 ? `${delta}分` : `+${delta}分`}</span>
               </div>`
            : '';
          const reasRatio = seg.outputTokens > 0 ? `${Math.round(((seg.reasoningTokens || 0) / seg.outputTokens) * 100)}%` : '-';
          return `
            ${arrowHtml}
            <div class="switch-seg-box">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:5px;">
                <strong>子项 #${seg.segmentIndex} · <code>${esc(seg.detectedModel)}</code></strong>
                <strong style="color:${(seg.downgradeScore ?? 100) < 55 ? '#ef4444' : (seg.downgradeScore ?? 100) < 80 ? '#f59e0b' : '#10b981'};">${seg.downgradeScore ?? 100}分</strong>
              </div>
              <div class="hint">第 ${seg.startTurn}–${seg.endTurn} 轮（占 ${seg.sharePct}%）· effort=${esc(seg.effort || 'default')}</div>
              <div class="hint" style="margin-top:3px;">思考占比：${reasRatio} · 纠错 ${seg.frictionTurns || 0} 次 · 报错 ${seg.toolErrors || 0} 次</div>
            </div>
          `;
        }).join('');

        return `
          <div class="switch-compare-card" data-switch-open-proj="${esc(p.id)}" data-switch-turn="${pivotTurn?.turnIndex || ''}">
            <div class="switch-compare-head">
              <div style="min-width:0;flex:1;">
                <div style="font-size:15px;font-weight:800;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(p.title)}</div>
                <div class="hint" style="margin-top:2px;">📁 ${esc(p.workspaceName)} · 共 ${p.totalTurns} 轮 · 已自动拆分为 ${segs.length} 个连续子项</div>
              </div>
              <span class="rail-score-pill" style="background:${esc(dg.color)};font-size:12px;padding:3px 10px;">${dg.score}分 · ${esc(dg.shortLabel)}</span>
            </div>
            <div class="switch-seg-compare-grid">${segBlocksHtml}</div>
            ${pivotTurn ? `
              <div class="switch-pivot-bar ${isHigh ? 'high' : ''}">
                ⚡ 换模拐点（第 ${pivotTurn.turnIndex} 轮 · ${esc(fmtClock(pivotTurn.timestamp))}）：「${esc(pivotTurn.promptExcerpt || '(无文本)')}」 — 点击直达该拐点轮次
              </div>
            ` : ''}
          </div>
        `;
      }).join('')
    : `
      <div class="card">
        <div class="empty-state" style="padding:36px 20px;">
          <div class="empty-icon">✅</div>
          <div class="empty-title">${esc(vendorLabel())} 当前没有发生中途换模的项目</div>
          <div class="empty-sub">全部 ${all.length} 个扫描到的项目均从头到尾使用单一模型。点击左上角 <strong>🎬</strong> 可体验「中途换模前后对比」演示样例。</div>
        </div>
      </div>
    `;

  host.innerHTML = `
    <div class="stage-head">
      <div>
        <h1>⚡ ${esc(vendorLabel())} · 中途换模追踪台</h1>
        <div class="stage-sub">自动识别同一项目对话中途切换模型的拐点，并排对比换模前后的智力评分与思考深度落差。</div>
      </div>
    </div>

    <div class="kpi-grid-4">
      <div class="kpi-tile">
        <div class="kpi-label">中途换模项目</div>
        <div class="kpi-value" style="color:${switched.length ? '#f97316' : '#10b981'};">${switched.length}</div>
        <div class="kpi-sub">共扫描 ${all.length} 个项目</div>
      </div>
      <div class="kpi-tile">
        <div class="kpi-label">换模拐点总次数</div>
        <div class="kpi-value">${totalSwitches}</div>
        <div class="kpi-sub">自动拆分为连续子项</div>
      </div>
      <div class="kpi-tile">
        <div class="kpi-label">高危降档 / 跨家族</div>
        <div class="kpi-value" style="color:${highRiskSwitches ? '#ef4444' : '#10b981'};">${highRiskSwitches}</div>
        <div class="kpi-sub">显著降智风险切换</div>
      </div>
      <div class="kpi-tile">
        <div class="kpi-label">换模后平均分差</div>
        <div class="kpi-value" style="color:${avgDelta < 0 ? '#ef4444' : '#10b981'};">${avgDelta > 0 ? `+${avgDelta}` : avgDelta}分</div>
        <div class="kpi-sub">负值表示换模后智力下滑</div>
      </div>
    </div>

    ${flows.length ? `
      <div class="card">
        <div class="card-header" style="margin-bottom:10px;">
          <h2>🔀 换模流向汇总</h2>
        </div>
        <div class="switch-flow-chips">
          ${flows.map((f) => `
            <span class="switch-flow-chip">
              <code>${esc(f.from)}</code> → <code>${esc(f.to)}</code>
              <span class="badge ${f.risk === 'high' ? 'badge-danger' : 'badge-warn'}">${esc(f.badge)} ×${f.count}</span>
            </span>
          `).join('')}
        </div>
      </div>
    ` : ''}

    ${cardsHtml}
  `;

  host.querySelectorAll('[data-switch-open-proj]').forEach((el) => {
    el.addEventListener('click', () => {
      const turnIdx = el.dataset.switchTurn ? Number(el.dataset.switchTurn) : null;
      selectProject(el.dataset.switchOpenProj, null, turnIdx);
    });
  });
}

function renderOverviewStage() {
  state.stageMode = 'overview';
  state.railTab = 'ranking';
  state.racePlayedForProjectId = null;
  syncRailTabPills();
  hideAllStages();
  $('#stage-overview').classList.remove('hidden');
  renderCodexRail();

  const all = state.allProjects || [];
  const normalCnt = all.filter((p) => (p.downgrade?.score ?? 100) >= 80).length;
  const mildCnt = all.filter((p) => (p.downgrade?.score ?? 100) >= 55 && (p.downgrade?.score ?? 100) < 80).length;
  const severeCnt = all.filter((p) => (p.downgrade?.score ?? 100) < 55).length;
  const avgHealth = all.length
    ? Math.round(all.reduce((a, p) => a + (p.downgrade?.score ?? 100), 0) / all.length)
    : 100;

  $('#overview-heading').textContent = `📊 ${vendorLabel()} · 全部项目智力健康分排行`;
  $('#overview-sub-meta').textContent = `共 ${all.length} 个项目（均分 ${avgHealth}分 · 100分为满血未降智）；点进任意项目即可观看该项目的逐次对话降智程度赛跑。`;

  $('#overview-kpi-grid').innerHTML = `
    <div class="kpi-tile">
      <div class="kpi-label">全部项目</div>
      <div class="kpi-value">${all.length}</div>
      <div class="kpi-sub">平均智力分 ${avgHealth} / 100</div>
    </div>
    <div class="kpi-tile">
      <div class="kpi-label">正常未降智 (80-100分)</div>
      <div class="kpi-value" style="color:#10b981;">${normalCnt}</div>
      <div class="kpi-sub">占比 ${all.length ? Math.round((normalCnt / all.length) * 100) : 0}%</div>
    </div>
    <div class="kpi-tile">
      <div class="kpi-label">轻度降智 (55-79分)</div>
      <div class="kpi-value" style="color:#f59e0b;">${mildCnt}</div>
      <div class="kpi-sub">存在轻度扣分波动</div>
    </div>
    <div class="kpi-tile">
      <div class="kpi-label">中重度降智 (0-54分)</div>
      <div class="kpi-value" style="color:${severeCnt ? '#ef4444' : '#10b981'};">${severeCnt}</div>
      <div class="kpi-sub">建议重点排查或复测</div>
    </div>
  `;

  if (state.portfolioMorph) { state.portfolioMorph.destroy(); state.portfolioMorph = null; }
  state.portfolioMorph = new window.ModelDialCharts.ChartMorph('#portfolio-morph-host', {
    width: 520, height: 215, unit: '个', centerLabel: '平均智力分'
  });
  const vis = state.portfolioVisual || {};
  state.portfolioMorph.setData(vis.morphByHealth || [], {
    unit: '个', centerLabel: '平均智力分', centerValue: `${avgHealth}分`, fixedMax: null
  });

  renderOverviewTokenSection();
  renderOverviewRankList();
}

function renderOverviewTokenSection() {
  const ts = state.tokenStats || computeClientTokenStats(state.allProjects);
  const kpiHost = $('#token-kpi-grid');
  const chartHost = $('#token-trend-host');
  if (!kpiHost || !chartHost) return;

  $$('[data-token-period]').forEach((b) => b.classList.toggle('active', b.dataset.tokenPeriod === state.tokenPeriod));

  const isWeekly = state.tokenPeriod === 'weekly';
  const subEl = $('#token-card-sub');
  if (subEl) {
    subEl.textContent = isWeekly
      ? `${vendorLabel()} · 按自然周（周一至周日）统计近 8 周 Token 消耗趋势`
      : `${vendorLabel()} · 按日期统计近 14 天每日 Token 消耗趋势`;
  }

  kpiHost.innerHTML = `
    <div class="token-kpi-box" title="今日精确消耗：${ts.todayTokens.toLocaleString()} tokens">
      <div class="token-kpi-lbl">今日消耗</div>
      <div class="token-kpi-num" style="color:var(--primary);">${esc(fmtTokens(ts.todayTokens))}</div>
      <div class="token-kpi-sub">${ts.todayTurns} 次对话 · ${esc(fmtDeltaPct(ts.todayTokens, ts.yesterdayTokens))}</div>
    </div>
    <div class="token-kpi-box" title="本周精确消耗：${ts.thisWeekTokens.toLocaleString()} tokens">
      <div class="token-kpi-lbl">本周消耗 (周一至今)</div>
      <div class="token-kpi-num">${esc(fmtTokens(ts.thisWeekTokens))}</div>
      <div class="token-kpi-sub">${ts.thisWeekTurns} 次对话 · ${esc(fmtDeltaPct(ts.thisWeekTokens, ts.lastWeekTokens))}</div>
    </div>
    <div class="token-kpi-box" title="累计精确消耗：${ts.totalTokens.toLocaleString()} tokens">
      <div class="token-kpi-lbl">累计总消耗 (${esc(vendorLabel())})</div>
      <div class="token-kpi-num">${esc(fmtTokens(ts.totalTokens))}</div>
      <div class="token-kpi-sub">共 ${ts.projectCount} 个项目 · 项目均耗 ${esc(fmtTokens(ts.avgTokensPerProject))}</div>
    </div>
  `;

  const series = isWeekly ? (ts.weekly || []) : (ts.daily || []);
  const maxVal = Math.max(...series.map((s) => s.tokens || 0), 1);
  const W = 760;
  const H = 190;
  const padL = 16;
  const padR = 16;
  const padT = 26;
  const padB = 28;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const step = plotW / Math.max(1, series.length);
  const barW = Math.min(46, Math.max(16, step * 0.58));

  const gridLines = [0, 0.5, 1].map((f) => {
    const y = padT + plotH * (1 - f);
    return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" class="viz-grid-line" />`;
  }).join('');

  const bars = series.map((item, idx) => {
    const cx = padL + idx * step + step / 2;
    const h = item.tokens > 0 ? Math.max(5, (item.tokens / maxVal) * plotH) : 2;
    const x = cx - barW / 2;
    const y = padT + plotH - h;
    const fill = item.isCurrent ? '#2563eb' : (item.tokens > 0 ? '#60a5fa' : '#cbd5e1');
    const opacity = item.tokens > 0 ? (item.isCurrent ? '0.96' : '0.82') : '0.38';
    const valLbl = item.tokens > 0 ? fmtTokens(item.tokens) : '';
    return `
      <g class="tok-bar-group" data-tok-idx="${idx}">
        <rect class="tok-bar" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="5" fill="${fill}" style="opacity:${opacity};" />
        ${valLbl ? `<text x="${cx.toFixed(1)}" y="${(y - 6).toFixed(1)}" text-anchor="middle" class="tok-val-lbl ${item.isCurrent ? 'current' : ''}">${esc(valLbl)}</text>` : ''}
        <text x="${cx.toFixed(1)}" y="${(H - 8).toFixed(1)}" text-anchor="middle" class="tok-axis-lbl ${item.isCurrent ? 'current' : ''}">${esc(item.label)}</text>
      </g>
    `;
  }).join('');

  chartHost.innerHTML = `
    <svg class="token-chart-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">
      ${gridLines}
      ${bars}
    </svg>
    <div class="viz-tooltip hidden" id="token-chart-tip"></div>
  `;

  const tip = $('#token-chart-tip');
  chartHost.querySelectorAll('[data-tok-idx]').forEach((g) => {
    const item = series[Number(g.dataset.tokIdx)];
    if (!item || !tip) return;
    g.addEventListener('mouseenter', (ev) => {
      tip.innerHTML = `
        <div style="font-weight:700;">${esc(item.fullLabel)}</div>
        <div style="font-size:12px;opacity:0.92;">消耗：<strong>${item.tokens.toLocaleString()}</strong> tokens（${esc(fmtTokens(item.tokens))}）</div>
        <div style="font-size:11.5px;opacity:0.82;">${item.turns} 次提问 · 涉及 ${item.projectsCount} 个项目</div>
      `;
      tip.classList.remove('hidden');
      const rect = chartHost.getBoundingClientRect();
      tip.style.left = `${Math.min(rect.width - 210, Math.max(8, ev.clientX - rect.left + 12))}px`;
      tip.style.top = `${Math.max(8, ev.clientY - rect.top - 58)}px`;
    });
    g.addEventListener('mousemove', (ev) => {
      const rect = chartHost.getBoundingClientRect();
      tip.style.left = `${Math.min(rect.width - 210, Math.max(8, ev.clientX - rect.left + 12))}px`;
      tip.style.top = `${Math.max(8, ev.clientY - rect.top - 58)}px`;
    });
    g.addEventListener('mouseleave', () => tip.classList.add('hidden'));
  });
}

function renderOverviewRankList() {
  const rankHost = $('#overview-project-cards');
  if (!rankHost) return;
  const isDesc = state.overviewSort === 'desc';

  $$('[data-overview-sort]').forEach((b) => b.classList.toggle('active', b.dataset.overviewSort === state.overviewSort));
  const subEl = $('#overview-rank-sub');
  if (subEl) {
    subEl.textContent = isDesc
      ? '当前按分数从高到低排列（满血优先 · 100 分为未降智）'
      : '当前按分数从低到高排列（降智优先 · 100 分为满血未降智）';
  }

  const sorted = [...(state.allProjects || [])].sort((a, b) => {
    const sa = a.downgrade?.score ?? 100;
    const sb = b.downgrade?.score ?? 100;
    if (sa !== sb) return isDesc ? sb - sa : sa - sb;
    return (b.recencyAtMs || Date.parse(b.updatedAt || b.startedAt) || 0) - (a.recencyAtMs || Date.parse(a.updatedAt || a.startedAt) || 0);
  });

  rankHost.innerHTML = sorted.length
    ? sorted.map((p, idx) => {
        const dg = p.downgrade || { score: 100, deduction: 0, gradeLabel: '正常未降智', shortLabel: '正常', color: '#10b981', sourceLabel: '' };
        return `
          <div class="overview-rank-row" data-ov-proj="${esc(p.id)}">
            <strong style="text-align:center;">#${idx + 1}</strong>
            <div style="min-width:0;">
              <div style="font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(p.title)}</div>
              <div class="hint">${vendorMicroBadgeHtml(p)} ${esc(p.workspaceName)} · <code>${esc(p.primaryModel)}</code>${p.isSplit ? ` · ⚡拆${p.segmentCount}子项` : ''}</div>
            </div>
            <span class="hint">${esc(dg.sourceLabel)}</span>
            <div class="dg-bar-track" style="margin:0;"><div class="dg-bar-fill" style="width:${Math.max(4, dg.score)}%;background:${esc(dg.color)};"></div></div>
            <strong style="text-align:right;color:${esc(dg.color)};">${dg.score}分 · ${esc(dg.shortLabel || dg.gradeLabel)}</strong>
          </div>
        `;
      }).join('')
    : '<div class="empty-state">暂无本地项目</div>';

  rankHost.querySelectorAll('[data-ov-proj]').forEach((el) => {
    el.addEventListener('click', () => {
      selectProject(el.dataset.ovProj, null);
    });
  });
}

/* =========================================================================
 * AUTO DETECTION, MANUAL ASSISTANT & 90-MODEL LIBRARY
 * ========================================================================= */
function setAutoSource(src) {
  state.activeSource = src;
  $$('[data-auto-source]').forEach((b) => b.classList.toggle('active', b.dataset.autoSource === src));
  $('#panel-source-codex').classList.toggle('hidden', src !== 'codex');
  $('#panel-source-api').classList.toggle('hidden', src !== 'api');
}

function setRunningUi(running) {
  $('#btn-start-codex').disabled = running;
  $('#btn-start-api').disabled = running;
  $('#btn-cancel-codex').classList.toggle('hidden', !running || state.activeSource !== 'codex');
  $('#btn-cancel-api').classList.toggle('hidden', !running || state.activeSource !== 'api');
  if (running) {
    $('#live-run-badge').className = 'badge badge-info';
    $('#live-run-badge').innerHTML = '<span class="spinner"></span> 正在自动执行...';
  }
}

async function startRun(source) {
  let payload;
  if (source === 'codex') {
    payload = {
      source: 'codex',
      label: $('#codex-label').value.trim(),
      model: $('#codex-model').value.trim(),
      claimedModel: $('#codex-model').value.trim() || state.codex?.config?.model || '',
      referenceModel: $('#codex-ref').value,
      effort: $('#codex-effort').value,
      mode: $('#codex-mode').value,
      includeAbility: $('#codex-ability').checked
    };
  } else {
    const baseUrl = $('#api-url').value.trim();
    const apiKey = $('#api-key').value.trim();
    const model = $('#api-model').value.trim();
    if (!baseUrl || !apiKey || !model) { toast('请填写完整的 API 地址、API Key 和待测模型 ID'); return; }
    payload = {
      source: 'api',
      label: $('#api-label').value.trim(),
      baseUrl, apiKey, model, claimedModel: model,
      referenceModel: $('#api-ref').value,
      protocol: $('#api-protocol').value,
      effort: $('#api-effort').value,
      mode: $('#api-mode').value,
      includeAbility: $('#api-ability').checked
    };
  }

  try {
    setRunningUi(true);
    $('#live-empty').classList.add('hidden');
    $('#live-verdict-box').classList.add('hidden');
    $('#live-dialogs-list').innerHTML = '';
    state.liveDialogs = [];
    const { runId } = await api('/api/runs/start', { method: 'POST', body: JSON.stringify(payload) });
    state.currentRunId = runId;
    subscribeToRun(runId);
  } catch (err) {
    setRunningUi(false);
    toast(`启动失败：${err.message}`, 4500);
  }
}

function subscribeToRun(runId) {
  if (state.eventSource) { try { state.eventSource.close(); } catch {} }
  const es = new EventSource(`/api/runs/${encodeURIComponent(runId)}/stream`);
  state.eventSource = es;

  es.onmessage = (ev) => {
    let msg;
    try { msg = JSON.parse(ev.data); } catch { return; }
    if (msg.type === 'run_start') {
      state.liveDialogs = (msg.planSummary || []).map((p) => ({ index: p.index, title: p.title, kind: p.kind, state: 'queued', data: null }));
      renderLiveDialogs();
    } else if (msg.type === 'dialog_start') {
      const slot = state.liveDialogs.find((d) => d.index === msg.index);
      if (slot) slot.state = 'running';
      renderLiveDialogs();
    } else if (msg.type === 'dialog_done') {
      const d = msg.dialog;
      const slot = state.liveDialogs.find((x) => x.index === d.index);
      if (slot) { slot.state = d.error ? 'error' : 'done'; slot.data = d; }
      renderLiveDialogs();
    } else if (msg.type === 'run_done') {
      es.close(); state.eventSource = null; state.currentRunId = null;
      setRunningUi(false);
      renderLiveVerdict(msg.run);
      $('#live-run-badge').className = 'badge badge-ok';
      $('#live-run-badge').textContent = '检测完成';
      state.demoMode = false;
      state.selectedProjectId = `proj_run_${msg.run.id}`;
      toast('检测完成！已归档至左侧「本地项目对话」。', 4000);
      loadProjectsList();
    } else if (msg.type === 'run_error') {
      es.close(); state.eventSource = null; state.currentRunId = null;
      setRunningUi(false);
      $('#live-run-badge').className = 'badge badge-danger';
      $('#live-run-badge').textContent = msg.cancelled ? '已取消' : '检测中断';
      toast(msg.error || '检测失败', 5000);
    }
  };
  es.onerror = () => { es.close(); setRunningUi(false); };
}

function renderLiveDialogs() {
  $('#live-dialogs-list').innerHTML = state.liveDialogs.map((slot) => {
    if (slot.state === 'queued') return `<div class="live-dialog-item"><div class="live-dialog-top"><span class="live-dialog-title">${esc(slot.title)}</span><span class="badge badge-neutral">排队等待</span></div></div>`;
    if (slot.state === 'running') return `<div class="live-dialog-item" style="border-color:var(--primary);"><div class="live-dialog-top"><span class="live-dialog-title">${esc(slot.title)}</span><span class="badge badge-info"><span class="spinner"></span> 采样中...</span></div></div>`;
    const d = slot.data;
    if (!d) return '';
    if (d.error) return `<div class="live-dialog-item"><div class="live-dialog-top"><span class="live-dialog-title">${esc(d.title)}</span>${statusBadgeHtml('error', '失败')}</div><div style="color:var(--danger);font-size:12px;">${esc(d.error)}</div></div>`;
    if (d.kind === 'ability' && d.ability) return `<div class="live-dialog-item"><div class="live-dialog-top"><span class="live-dialog-title">${esc(d.title)}</span>${statusBadgeHtml(d.ability.passed ? 'ability_pass' : 'ability_fail', `得分 ${d.ability.score}%`)}</div></div>`;
    const fp = d.fingerprint;
    return `
      <div class="live-dialog-item">
        <div class="live-dialog-top"><span class="live-dialog-title">${esc(d.title)}</span>${statusBadgeHtml(fp?.status, fp?.statusLabel)}</div>
        <div class="live-dialog-meta">标称：<code>${esc(d.claimedModel || '默认')}</code> → 指纹识别：<strong>${esc(fp?.detectedInfo?.display_name || '-')}</strong> (${esc(fp?.detectedInfo?.family_name || '-')})</div>
      </div>
    `;
  }).join('');
}

function renderLiveVerdict(run) {
  const box = $('#live-verdict-box');
  const v = run?.verdict;
  if (!v) return;
  box.className = `verdict-banner ${riskClass(v.downgradeLevel)}`;
  box.innerHTML = `
    <div class="verdict-title">${statusBadgeHtml(v.overallStatus, v.overallTitle)}<span>${esc(v.claimedModel || '默认')} → <strong>${esc(v.detectedModel || '-')}</strong></span></div>
    <ul class="verdict-findings">${(v.findings || []).map((f) => `<li>${esc(f)}</li>`).join('')}</ul>
    <div style="margin-top:10px;"><button class="btn btn-primary btn-sm" id="btn-jump-proj">📂 在项目时间轴中查看完整记录 →</button></div>
  `;
  box.classList.remove('hidden');
  $('#btn-jump-proj')?.addEventListener('click', () => {
    state.selectedProjectId = `proj_run_${run.id}`;
    state.stageMode = 'project';
    switchView('projects');
  });
}

function populateProfiles() {
  $('#api-profile-select').innerHTML = '<option value="">-- 选择已保存的配置 --</option>' +
    state.profiles.map((p) => `<option value="${esc(p.id)}">${esc(p.name)} (${esc(p.model || p.baseUrl)})</option>`).join('');
}

async function saveCurrentApiProfile() {
  const name = prompt('给这份 API 配置起个名字：', $('#api-label').value || $('#api-model').value || '我的 API 配置');
  if (!name) return;
  try {
    await api('/api/profiles', {
      method: 'POST',
      body: JSON.stringify({
        name, source: 'api', baseUrl: $('#api-url').value.trim(), apiKey: $('#api-key').value.trim(),
        model: $('#api-model').value.trim(), referenceModel: $('#api-ref').value,
        protocol: $('#api-protocol').value, effort: $('#api-effort').value
      })
    });
    state.profiles = (await api('/api/profiles')).profiles || [];
    populateProfiles();
    toast('配置预设已保存');
  } catch (err) { toast(`保存失败：${err.message}`); }
}

async function regenerateManualProbes() {
  try {
    const data = await api('/api/probes/generate', {
      method: 'POST',
      body: JSON.stringify({ count: 3, preferLang: $('#manual-lang').value || 'auto', includeAbility: true })
    });
    state.manualProbes = data.probes || [];
    state.manualAbility = data.ability || [];
    renderManualProbes();
  } catch (err) { toast(`生成探针失败：${err.message}`); }
}

function countQuickInts(text) {
  return (String(text || '').match(/\d+/g) || []).map(Number).filter((n) => n >= 1 && n <= 355).length;
}

function renderManualProbes() {
  const container = $('#manual-probes-container');
  container.innerHTML = state.manualProbes.map((p, idx) => `
    <div class="probe-box">
      <strong>探针 ${idx + 1}（${esc(p.langName)} · ${p.expected_count} 整数）</strong>
      <div class="probe-preview">${esc(p.prompt)}</div>
      <div class="probe-actions">
        <button class="btn btn-primary btn-sm" data-copy-probe="${idx}">📋 复制探针</button>
        <button class="btn btn-ghost btn-sm" data-paste-probe="${idx}">📥 读取剪贴板</button>
      </div>
      <textarea id="manual-reply-${idx}" placeholder="粘贴探针 ${idx + 1} 完整回答..."></textarea>
      <div class="probe-count-info" id="manual-count-${idx}">已识别 0 个有效整数</div>
    </div>
  `).join('');

  container.querySelectorAll('[data-copy-probe]').forEach((btn) => btn.addEventListener('click', async () => {
    await navigator.clipboard.writeText(state.manualProbes[Number(btn.dataset.copyProbe)].prompt);
    toast('已复制探针');
  }));
  container.querySelectorAll('[data-paste-probe]').forEach((btn) => btn.addEventListener('click', async () => {
    const idx = Number(btn.dataset.pasteProbe);
    try {
      const res = await api('/api/clipboard');
      $(`#manual-reply-${idx}`).value = res.text || '';
      updateManualCount(idx);
    } catch (err) { toast(err.message); }
  }));
  state.manualProbes.forEach((_, idx) => $(`#manual-reply-${idx}`)?.addEventListener('input', () => updateManualCount(idx)));

  const abContainer = $('#manual-ability-container');
  abContainer.innerHTML = state.manualAbility.map((task, idx) => `
    <div class="probe-box">
      <strong>能力题 ${idx + 1} · ${esc(task.title)}</strong>
      <div class="probe-preview">${esc(task.prompt)}</div>
      <div class="probe-actions">
        <button class="btn btn-primary btn-sm" data-copy-ability="${idx}">📋 复制</button>
        <button class="btn btn-ghost btn-sm" data-paste-ability="${idx}">📥 读取剪贴板</button>
      </div>
      <textarea id="manual-ability-reply-${idx}" placeholder="粘贴 JSON 答案..."></textarea>
    </div>
  `).join('');
  abContainer.querySelectorAll('[data-copy-ability]').forEach((btn) => btn.addEventListener('click', async () => {
    await navigator.clipboard.writeText(state.manualAbility[Number(btn.dataset.copyAbility)].prompt);
    toast('已复制能力题');
  }));
  abContainer.querySelectorAll('[data-paste-ability]').forEach((btn) => btn.addEventListener('click', async () => {
    try { $(`#manual-ability-reply-${Number(btn.dataset.pasteAbility)}`).value = (await api('/api/clipboard')).text || ''; }
    catch (err) { toast(err.message); }
  }));
}

function updateManualCount(idx) {
  const n = countQuickInts($(`#manual-reply-${idx}`).value);
  const min = Math.max(80, Math.ceil(state.manualProbes[idx].expected_count * 0.55));
  const el = $(`#manual-count-${idx}`);
  el.textContent = `已识别 ${n} 个 1~355 整数（最低 ${min}）${n >= min ? ' ✅' : ''}`;
  el.style.color = n >= min ? 'var(--ok)' : 'var(--text-muted)';
}

async function runManualAnalyze() {
  const dialogs = state.manualProbes.map((p, idx) => ({
    title: `探针 #${idx + 1} (${p.langName})`, prompt: p.prompt, expectedCount: p.expected_count, langName: p.langName,
    responseText: $(`#manual-reply-${idx}`)?.value || ''
  }));
  const abilityItems = $('#manual-include-ability').checked
    ? state.manualAbility.map((task, idx) => ({ task, responseText: $(`#manual-ability-reply-${idx}`)?.value || '' }))
    : [];
  try {
    $('#btn-run-manual').disabled = true;
    const { run } = await api('/api/manual/analyze', {
      method: 'POST',
      body: JSON.stringify({
        referenceModel: $('#manual-ref').value,
        claimedModel: $('#manual-claimed').value.trim() || $('#manual-ref').value,
        dialogs, abilityItems
      })
    });
    state.demoMode = false;
    state.selectedProjectId = `proj_run_${run.id}`;
    state.stageMode = 'project';
    switchView('projects');
    toast('分析完成！已加入左侧项目对话时间轴。');
  } catch (err) { toast(`分析失败：${err.message}`, 4500); }
  finally { $('#btn-run-manual').disabled = false; }
}

function renderLibraryView() {
  if (!state.catalog) return;
  $('#lib-count').textContent = `${state.catalog.familyCount} 家族 · ${state.catalog.modelCount} 型号`;
  const q = ($('#lib-search').value || '').trim().toLowerCase();
  const fams = (state.catalog.families || []).filter((f) =>
    !q || f.family_name.toLowerCase().includes(q) || f.models.some((m) => m.id.toLowerCase().includes(q))
  );
  $('#lib-families-grid').innerHTML = fams.map((f) => `
    <div class="family-card">
      <h3><span>${esc(f.family_name)}</span><span class="hint">${f.models.length} 型号</span></h3>
      <div class="model-tags">${f.models.filter((m) => !q || m.id.toLowerCase().includes(q) || f.family_name.toLowerCase().includes(q)).map((m) => `<span class="model-tag">${esc(m.display_name)}</span>`).join('')}</div>
    </div>
  `).join('');
  renderLiveStatusCards(state.statusSummary);
}

function renderLiveStatusCards(summary) {
  const wrap = $('#live-status-cards');
  if (!summary || (!summary.officialStatus && !summary.cliReleases)) {
    wrap.innerHTML = '<div class="card"><div class="hint">点击「刷新全网状态」获取实时降智监测摘要。</div></div>';
    return;
  }
  const products = [
    { key: 'codex', name: 'OpenAI Codex' },
    { key: 'claude_code', name: 'Claude Code' },
    { key: 'gemini', name: 'Gemini CLI' }
  ];
  const healthMap = { operational: ['badge-ok', '官方服务正常'], degraded: ['badge-warn', '性能下降'], outage: ['badge-danger', '官方故障'] };
  const fpMap = { normal: '正常', elevated: '⚠️ 偏离升高', alert: '🚨 显著异常', insufficient: '样本偏少' };
  wrap.innerHTML = products.map(({ key, name }) => {
    const off = summary.officialStatus?.[key] || {};
    const rel = summary.cliReleases?.[key] || {};
    const fp = summary.fingerprintSignal?.products?.[key] || {};
    const [badgeCls, badgeTxt] = healthMap[off.health] || ['badge-neutral', off.health || '未知'];
    const rate24h = typeof fp.last24h?.rate === 'number' ? `${(fp.last24h.rate * 100).toFixed(1)}%` : '暂无';
    return `
      <div class="card" style="margin-bottom:0;">
        <div class="card-header" style="margin-bottom:8px;"><h2>${esc(name)}</h2><span class="badge ${badgeCls}">${esc(badgeTxt)}</span></div>
        <div style="font-size:12.5px;color:var(--text-muted);line-height:1.7;">
          <div>最新 CLI：<code>${esc(rel.tag || '-')}</code></div>
          <div>众包指纹异常率 (24h)：<strong>${esc(rate24h)}</strong> · ${esc(fpMap[fp.currentWindow?.status] || '-')}</div>
        </div>
      </div>
    `;
  }).join('');
}

async function syncBankAction() {
  toast('正在同步最新 90 模型指纹库...', 6000);
  $('#btn-sync-bank').disabled = true;
  $('#btn-sync-bank-2').disabled = true;
  try {
    const res = await api('/api/sync-bank', { method: 'POST' });
    toast(`指纹库已同步（${res.meta?.modelCount || 90} 模型）`);
    await bootstrap();
  } catch (err) { toast(`同步失败：${err.message}`, 4500); }
  finally { $('#btn-sync-bank').disabled = false; $('#btn-sync-bank-2').disabled = false; }
}

async function openDbModal() {
  const modal = $('#db-modal');
  if (!modal) return;
  modal.classList.remove('hidden');
  $('#db-modal-body').innerHTML = '<div class="empty-state"><div class="spinner"></div><div class="hint" style="margin-top:8px;">正在读取本地建表状态...</div></div>';
  try {
    const overview = await api('/api/vendors');
    renderDbModal(overview);
  } catch (err) {
    $('#db-modal-body').innerHTML = `<div class="verdict-banner high">加载失败：${esc(err.message)}</div>`;
  }
}

function renderDbModal(overview) {
  state.vendorsList = overview.vendors || state.vendorsList;
  state.dbTables = overview.tables || state.dbTables;
  state.dbPath = overview.dbPath || state.dbPath;
  renderVendorSwitcherOptions();

  $('#db-modal-path').textContent = `本地统一库：${overview.dbPath || 'data/modeldial-cache.sqlite'}`;
  const t = overview.tables || { conversations: 0, segments: 0, turns: 0, audits: 0 };
  const vendors = overview.vendors || [];
  const exportVendor = state.vendor || 'all';

  $('#db-modal-body').innerHTML = `
    <div class="kpi-grid-4" style="margin-bottom:14px;">
      <div class="kpi-tile">
        <div class="kpi-label">已入库项目 (conversations)</div>
        <div class="kpi-value" style="font-size:22px;">${t.conversations}</div>
      </div>
      <div class="kpi-tile">
        <div class="kpi-label">换模子段 (segments)</div>
        <div class="kpi-value" style="font-size:22px;">${t.segments}</div>
      </div>
      <div class="kpi-tile">
        <div class="kpi-label">逐轮提问 (turns)</div>
        <div class="kpi-value" style="font-size:22px;">${t.turns}</div>
      </div>
      <div class="kpi-tile">
        <div class="kpi-label">WASM 实测 (audits)</div>
        <div class="kpi-value" style="font-size:22px;color:var(--primary);">${t.audits}</div>
      </div>
    </div>

    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px;flex-wrap:wrap;">
      <strong>本机 AI 客户端自动探测与增量同步状态</strong>
      <div style="display:flex;gap:7px;">
        <button class="btn btn-primary btn-sm" id="btn-db-sync-inc">⚡ 增量快速同步</button>
        <button class="btn btn-ghost btn-sm" id="btn-db-sync-force">🔄 强制全量重建表</button>
      </div>
    </div>

    <div>
      ${vendors.map((v) => `
        <div class="db-vendor-row">
          <div>
            <strong>${esc(v.displayName)}</strong>
            <div style="margin-top:2px;">
              ${v.convCount > 0
                ? `<span class="badge badge-ok">✅ ${v.convCount} 条对话</span>`
                : '<span class="badge badge-neutral">未发现记录</span>'}
            </div>
          </div>
          <div style="min-width:0;">
            <input type="text" data-vendor-dir="${esc(v.id)}" value="${esc(v.customPath || '')}" placeholder="${esc(v.detectedPath || v.defaultHint)}" style="font-size:12px;padding:5px 8px;" />
            <div class="hint" style="margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${esc(v.detectedPath || '')}">自动路径：${esc(v.detectedPath || '-')}</div>
          </div>
          <div class="hint" style="font-size:11.5px;">
            ${v.lastSyncMs ? `耗时 ${v.lastSyncDurationMs}ms<br/>+${v.lastAdded} / 改${v.lastUpdated} / 跳${v.lastSkipped}` : '待同步'}
          </div>
          <div style="text-align:right;">
            <button class="btn btn-ghost btn-sm" data-save-vendor-dir="${esc(v.id)}">应用目录并扫描</button>
          </div>
        </div>
      `).join('')}
    </div>

    <div class="db-export-bar">
      <a class="btn btn-primary btn-sm" href="/api/export/csv?type=conversations&vendor=${encodeURIComponent(exportVendor)}" download>📊 导出项目降智总表 (CSV/Excel)</a>
      <a class="btn btn-ghost btn-sm" href="/api/export/csv?type=turns&vendor=${encodeURIComponent(exportVendor)}" download>📑 导出逐轮提问明细 (CSV/Excel)</a>
      <a class="btn btn-ghost btn-sm" href="/api/export/sqlite" download>💾 备份整库 (.sqlite)</a>
      <label class="btn btn-ghost btn-sm" style="cursor:pointer;">
        📂 导入合并整库 (.sqlite)
        <input type="file" id="input-import-sqlite" accept=".sqlite,.db" hidden />
      </label>
    </div>
  `;

  $('#btn-db-sync-inc')?.addEventListener('click', async () => {
    $('#btn-db-sync-inc').disabled = true;
    try {
      const res = await api('/api/sync/all', { method: 'POST', body: JSON.stringify({ force: false }) });
      const s = res.summary;
      toast(`⚡ 增量同步完成（${s.totalDurationMs}ms）：新增 ${s.totalAdded} · 更新 ${s.totalUpdated} · 跳过未变动 ${s.totalSkipped}`, 4000);
      renderDbModal(res.overview);
      loadProjectsList();
    } catch (err) { toast(`同步失败：${err.message}`, 4500); }
    finally { if ($('#btn-db-sync-inc')) $('#btn-db-sync-inc').disabled = false; }
  });

  $('#btn-db-sync-force')?.addEventListener('click', async () => {
    $('#btn-db-sync-force').disabled = true;
    try {
      const res = await api('/api/sync/all', { method: 'POST', body: JSON.stringify({ force: true }) });
      const s = res.summary;
      toast(`🔄 全量重建表完成（${s.totalDurationMs}ms）：共入库 ${s.totalConversations} 条对话`, 4200);
      renderDbModal(res.overview);
      loadProjectsList();
    } catch (err) { toast(`重建失败：${err.message}`, 4500); }
    finally { if ($('#btn-db-sync-force')) $('#btn-db-sync-force').disabled = false; }
  });

  $('#db-modal-body').querySelectorAll('[data-save-vendor-dir]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const vid = btn.dataset.saveVendorDir;
      const input = $(`[data-vendor-dir="${vid}"]`);
      btn.disabled = true;
      try {
        const res = await api(`/api/vendors/${encodeURIComponent(vid)}/path`, {
          method: 'POST',
          body: JSON.stringify({ customPath: input?.value || '' })
        });
        toast(`已重新扫描 ${res.result.displayName}：共 ${res.result.convCount} 条对话（${res.result.durationMs}ms）`);
        renderDbModal(res.overview);
        loadProjectsList();
      } catch (err) { toast(`扫描失败：${err.message}`, 4500); }
      finally { btn.disabled = false; }
    });
  });

  $('#input-import-sqlite')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const ab = await file.arrayBuffer();
      const res = await fetch('/api/import/sqlite', {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: ab
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || '导入失败');
      toast(`✅ 已成功合并导入 ${json.imported} 条对话（当前库共 ${json.totalConversations} 条）`, 4500);
      renderDbModal(json.overview);
      loadProjectsList();
    } catch (err) { toast(`导入失败：${err.message}`, 4500); }
    finally { e.target.value = ''; }
  });
}

async function openUpdateModal() {
  const modal = $('#update-modal');
  if (!modal) return;
  modal.classList.remove('hidden');
  $('#update-modal-body').innerHTML = '<div class="empty-state"><div class="spinner"></div><div class="hint" style="margin-top:8px;">正在获取版本与更新状态...</div></div>';
  try {
    const u = await api('/api/update/status');
    applyUpdateStateUi(u);
    renderUpdateModal(u);
  } catch (err) {
    $('#update-modal-body').innerHTML = `<div class="verdict-banner high">加载失败：${esc(err.message)}</div>`;
  }
}

function renderUpdateModal(u) {
  const body = $('#update-modal-body');
  if (!body) return;
  const curVer = u.currentVersion || state.appVersion;
  const s = u.settings || {};
  const lat = u.latest || null;
  const job = u.applyJob || null;

  const statusBannerHtml = u.hasUpdate && lat
    ? `
      <div class="verdict-banner low" style="margin-bottom:14px;">
        <div class="verdict-title">
          <span class="badge badge-ok">🎉 发现新版本 v${esc(lat.version)}</span>
          <span>${esc(lat.title || '')}</span>
          ${lat.mandatory ? '<span class="badge badge-danger">重要更新</span>' : ''}
        </div>
        <div class="hint">当前版本：<code>v${esc(curVer)}</code> → 最新版本：<code>v${esc(lat.version)}</code>${lat.releasedAt ? ` · 发布时间 ${esc(fmtTime(lat.releasedAt))}` : ''}${lat.sha256 ? ' · 🔒 支持 SHA-256 完整性校验' : ''}</div>
        ${lat.notes?.length ? `<ul class="update-notes-list">${lat.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}
        <div class="action-bar" style="margin-top:12px;">
          ${lat.downloadUrl && !lat.requiresInstaller ? '<button class="btn btn-primary btn-sm" id="btn-apply-hot-update">🚀 一键下载并热更新（保留本地数据）</button>' : ''}
          ${lat.requiresInstaller && (lat.installerUrl || lat.releasePageUrl) ? `<a class="btn btn-primary btn-sm" href="${esc(lat.installerUrl || lat.releasePageUrl)}" target="_blank" rel="noopener">📦 下载新版安装包覆盖升级</a>` : ''}
          ${lat.releasePageUrl ? `<a class="btn btn-ghost btn-sm" href="${esc(lat.releasePageUrl)}" target="_blank" rel="noopener">🌐 打开下载页</a>` : ''}
          ${!lat.mandatory ? '<button class="btn btn-ghost btn-sm" id="btn-skip-this-ver">暂不提醒此版本</button>' : ''}
        </div>
        <div id="update-apply-progress" class="${job && job.state === 'running' ? '' : 'hidden'}" style="margin-top:10px;">
          <div style="font-size:12.5px;font-weight:700;" id="update-apply-msg">${esc(job?.message || '')}</div>
          <div class="update-progress-track"><div class="update-progress-fill" id="update-apply-bar" style="width:${job?.progressPct || 0}%;"></div></div>
        </div>
      </div>
    `
    : u.status === 'error'
      ? `<div class="verdict-banner medium" style="margin-bottom:14px;"><strong>⚠️ 检查更新失败：</strong>${esc(u.error || u.message)}</div>`
      : u.configured
        ? `<div class="verdict-banner low" style="margin-bottom:14px;"><strong>✅ 当前已是最新版本（v${esc(curVer)}）</strong>${u.checkedAt ? `<div class="hint" style="margin-top:4px;">上次检查：${esc(fmtTime(u.checkedAt))}</div>` : ''}</div>`
        : `<div class="verdict-banner none" style="margin-bottom:14px;"><strong>📦 当前版本：v${esc(curVer)}</strong><div class="hint" style="margin-top:4px;">尚未绑定远程更新源。分发给其他电脑前，在下方填写你的 <code>latest.json</code> 地址或 GitHub 仓库（<code>owner/repo</code>）即可自动检测并提醒新版本。</div></div>`;

  body.innerHTML = `
    ${statusBannerHtml}

    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:14px;flex-wrap:wrap;">
      <span class="hint">热更新仅更新程序与指纹引擎，<strong>不会改动</strong> <code>data/</code> 目录中的 SQLite 记录与个人配置。</span>
      <button class="btn btn-primary btn-sm" id="btn-check-update-now">🔍 立即检查更新</button>
    </div>

    <details ${!u.configured ? 'open' : ''} style="border:1px solid var(--border);border-radius:11px;padding:12px 14px;background:var(--surface-2);">
      <summary style="cursor:pointer;font-weight:700;font-size:13.5px;user-select:none;">⚙️ 更新源配置（支持自定义 latest.json 或 GitHub Releases）</summary>
      <div style="margin-top:12px;">
        <div class="form-row">
          <label>方式 1：自定义更新清单 URL（<code>latest.json</code>）<span class="hint">支持 OSS / Gitee / Cloudflare / 局域网</span></label>
          <input type="text" id="upd-manifest-url" value="${esc(s.manifestUrl || '')}" placeholder="https://example.com/modeldial/latest.json" />
        </div>
        <div class="form-row">
          <label>方式 2：GitHub Releases 仓库 <span class="hint">若未填方式 1，自动查该仓库最新 Release</span></label>
          <input type="text" id="upd-github-repo" value="${esc(s.githubRepo || '')}" placeholder="例如：kokilathotamahadeva-tech/mitaaita" />
        </div>
        <div class="form-row">
          <label>私有仓库只读 Token（可选）<span class="hint">${s.hasGithubToken ? '已保存（留空保持不变）' : '公开仓库无需填写；私有仓库填 Fine-grained 只读 Token'}</span></label>
          <input type="password" id="upd-github-token" value="" placeholder="${s.hasGithubToken ? '已配置，如需替换请重新输入' : 'github_pat_...（仅存在本机 data/）'}" />
        </div>
        <label class="checkbox-row" style="margin-bottom:10px;">
          <input type="checkbox" id="upd-auto-check" ${s.autoCheckOnStartup !== false ? 'checked' : ''} />
          <span>每次启动软件时在后台静默检查新版本并在顶部提醒</span>
        </label>
        <div class="action-bar">
          <button class="btn btn-primary btn-sm" id="btn-save-upd-settings">💾 保存配置并立即检查</button>
        </div>
      </div>
    </details>
  `;

  $('#btn-check-update-now')?.addEventListener('click', async () => {
    $('#btn-check-update-now').disabled = true;
    try {
      const next = await api('/api/update/check', { method: 'POST', body: JSON.stringify({}) });
      applyUpdateStateUi(next);
      renderUpdateModal(next);
      toast(next.message || '检查完成');
    } catch (err) { toast(`检查更新失败：${err.message}`, 4500); }
    finally { if ($('#btn-check-update-now')) $('#btn-check-update-now').disabled = false; }
  });

  $('#btn-save-upd-settings')?.addEventListener('click', async () => {
    $('#btn-save-upd-settings').disabled = true;
    try {
      const payload = {
        manifestUrl: $('#upd-manifest-url')?.value || '',
        githubRepo: $('#upd-github-repo')?.value || '',
        autoCheckOnStartup: Boolean($('#upd-auto-check')?.checked),
        skippedVersion: '',
        checkNow: true
      };
      const tokVal = ($('#upd-github-token')?.value || '').trim();
      if (tokVal) payload.githubToken = tokVal;
      const res = await api('/api/update/settings', {
        method: 'POST',
        body: JSON.stringify(payload)
      });
      applyUpdateStateUi(res.state);
      renderUpdateModal(res.state);
      toast(res.state?.message || '更新源已保存');
    } catch (err) { toast(`保存失败：${err.message}`, 4500); }
    finally { if ($('#btn-save-upd-settings')) $('#btn-save-upd-settings').disabled = false; }
  });

  $('#btn-skip-this-ver')?.addEventListener('click', async () => {
    if (!lat?.version) return;
    const res = await api('/api/update/skip', { method: 'POST', body: JSON.stringify({ version: lat.version }) });
    applyUpdateStateUi(res.state);
    $('#update-modal')?.classList.add('hidden');
    toast(`已暂不提醒 v${lat.version}`);
  });

  $('#btn-apply-hot-update')?.addEventListener('click', async () => {
    if (!lat?.downloadUrl) return;
    $('#btn-apply-hot-update').disabled = true;
    $('#update-apply-progress')?.classList.remove('hidden');
    try {
      await api('/api/update/apply', {
        method: 'POST',
        body: JSON.stringify({ downloadUrl: lat.downloadUrl, sha256: lat.sha256 || '', targetVersion: lat.version })
      });
      pollHotUpdateProgress(lat.version);
    } catch (err) {
      toast(`启动更新失败：${err.message}`, 5000);
      if ($('#btn-apply-hot-update')) $('#btn-apply-hot-update').disabled = false;
    }
  });
}

function pollHotUpdateProgress(targetVersion) {
  let sawRestart = false;
  const timer = setInterval(async () => {
    try {
      const u = await api('/api/update/status');
      if (sawRestart) {
        clearInterval(timer);
        toast(`✅ 已成功升级至 v${u.currentVersion}，正在刷新界面...`, 3500);
        setTimeout(() => location.reload(), 600);
        return;
      }
      const j = u.applyJob;
      if (j) {
        if ($('#update-apply-msg')) $('#update-apply-msg').textContent = j.message || '';
        if ($('#update-apply-bar')) $('#update-apply-bar').style.width = `${j.progressPct || 0}%`;
        if (j.state === 'restarting') {
          sawRestart = true;
        } else if (j.state === 'error') {
          clearInterval(timer);
          toast(j.message || '更新失败', 5000);
          if ($('#btn-apply-hot-update')) $('#btn-apply-hot-update').disabled = false;
        }
      }
    } catch {
      // Connection dropped during server restart (exit code 42) — keep polling until new server is up!
      sawRestart = true;
      if ($('#update-apply-msg')) $('#update-apply-msg').textContent = `正在自动重启本地服务至 v${targetVersion}...`;
      if ($('#update-apply-bar')) $('#update-apply-bar').style.width = '100%';
    }
  }, 550);
}

const WELCOME_DISMISS_KEY = 'mita_welcome_dismissed_v1';

function maybeShowWelcomeModal(force = false) {
  const modal = $('#welcome-modal');
  if (!modal) return;
  if (force || localStorage.getItem(WELCOME_DISMISS_KEY) !== '1') {
    modal.classList.remove('hidden');
  }
}

function closeWelcomeModal(neverAgain = false) {
  if (neverAgain) {
    localStorage.setItem(WELCOME_DISMISS_KEY, '1');
    toast('已设为不再自动弹出，随时可点顶部「📢 公告」查看');
  }
  $('#welcome-modal')?.classList.add('hidden');
}

function bindEvents() {
  $$('.top-tab').forEach((btn) => btn.addEventListener('click', () => switchView(btn.dataset.view)));
  $$('[data-auto-source]').forEach((btn) => btn.addEventListener('click', () => setAutoSource(btn.dataset.autoSource)));

  $('#btn-open-welcome')?.addEventListener('click', () => maybeShowWelcomeModal(true));
  $('#btn-close-welcome-x')?.addEventListener('click', () => closeWelcomeModal(false));
  $('#btn-welcome-ok')?.addEventListener('click', () => closeWelcomeModal(false));
  $('#btn-welcome-never')?.addEventListener('click', () => closeWelcomeModal(true));
  $('#welcome-modal')?.addEventListener('click', (e) => {
    if (e.target === $('#welcome-modal')) closeWelcomeModal(false);
  });

  $('#btn-open-db-modal')?.addEventListener('click', () => openDbModal());
  $('#btn-close-db-modal')?.addEventListener('click', () => $('#db-modal')?.classList.add('hidden'));
  $('#db-modal')?.addEventListener('click', (e) => {
    if (e.target === $('#db-modal')) $('#db-modal').classList.add('hidden');
  });

  $('#btn-open-update-modal')?.addEventListener('click', () => openUpdateModal());
  $('#btn-close-update-modal')?.addEventListener('click', () => $('#update-modal')?.classList.add('hidden'));
  $('#update-modal')?.addEventListener('click', (e) => {
    if (e.target === $('#update-modal')) $('#update-modal').classList.add('hidden');
  });
  $('#btn-banner-upgrade')?.addEventListener('click', () => openUpdateModal());
  $('#btn-banner-close')?.addEventListener('click', () => $('#update-banner')?.classList.add('hidden'));
  $('#btn-banner-skip')?.addEventListener('click', async () => {
    const v = state.updateState?.latest?.version;
    if (v) {
      const res = await api('/api/update/skip', { method: 'POST', body: JSON.stringify({ version: v }) });
      applyUpdateStateUi(res.state);
      toast(`已暂不提醒 v${v}`);
    }
  });

  // Global keyboard shortcuts: Ctrl+K focuses search, Esc closes modals
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      switchView('projects');
      $('#project-search')?.focus();
      $('#project-search')?.select();
    } else if (e.key === 'Escape') {
      $('#welcome-modal')?.classList.add('hidden');
      $('#db-modal')?.classList.add('hidden');
      $('#update-modal')?.classList.add('hidden');
    }
  });

  // Top-left Vendor Switcher (All / Codex / Antigravity / Claude / Cursor / Gemini / Cline)
  $('#vendor-switcher')?.addEventListener('change', (e) => {
    state.vendor = e.target.value || 'codex';
    localStorage.setItem('md_vendor', state.vendor);
    state.demoMode = false;
    $('#btn-demo-toggle').classList.remove('active');
    state.selectedProjectId = null;
    state.focusedSegmentIndex = null;
    state.racePlayedForProjectId = null;
    state.customCodexDir = '';
    if ($('#codex-custom-dir')) $('#codex-custom-dir').value = '';
    if (state.railTab === 'all') state.stageMode = 'project';
    loadProjectsList();
  });

  // Left Rail 4-Mode Mutually Exclusive Tabs (全部 | 🔴 降智 | ⚡ 换模 | 📊 排行)
  $$('[data-rail-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.railTab;
      state.railTab = tab;
      syncRailTabPills();
      if (tab === 'downgraded') {
        renderDowngradeHub();
      } else if (tab === 'split') {
        renderSwitchHub();
      } else if (tab === 'ranking') {
        renderOverviewStage();
      } else {
        state.stageMode = 'project';
        renderCodexRail();
        const pool = state.projects.length ? state.projects : state.allProjects;
        if (state.selectedProjectId && state.allProjects.some((p) => p.id === state.selectedProjectId)) {
          selectProject(state.selectedProjectId, null);
        } else if (pool.length) {
          selectProject(pool[0].id, null);
        } else {
          renderEmptyStage();
        }
      }
    });
  });

  $$('[data-overview-sort]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.overviewSort = btn.dataset.overviewSort === 'desc' ? 'desc' : 'asc';
      renderOverviewRankList();
    });
  });

  $$('[data-token-period]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.tokenPeriod = btn.dataset.tokenPeriod === 'weekly' ? 'weekly' : 'daily';
      renderOverviewTokenSection();
    });
  });

  $('#rail-token-card')?.addEventListener('click', () => {
    renderOverviewStage();
    setTimeout(() => $('#overview-token-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 40);
  });

  $('#btn-demo-toggle').addEventListener('click', () => {
    state.demoMode = !state.demoMode;
    state.selectedProjectId = null;
    state.focusedSegmentIndex = null;
    state.stageMode = 'project';
    $('#btn-demo-toggle').classList.toggle('active', state.demoMode);
    loadProjectsList();
  });
  $('#btn-exit-demo').addEventListener('click', () => {
    state.demoMode = false;
    state.selectedProjectId = null;
    $('#btn-demo-toggle').classList.remove('active');
    loadProjectsList();
  });

  $('#project-search').addEventListener('input', (e) => {
    state.projectSearch = e.target.value;
    clearTimeout(bindEvents._st);
    bindEvents._st = setTimeout(() => loadProjectsList(), 180);
  });
  $('#codex-custom-dir').addEventListener('change', (e) => {
    state.customCodexDir = e.target.value.trim();
    loadProjectsList();
  });
  $('#btn-refresh-projects').addEventListener('click', () => loadProjectsList(false, { refresh: true }));

  $('#input-import-json').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const raw = await file.text();
      const res = await api('/api/history/import', { method: 'POST', body: JSON.stringify({ raw }) });
      state.demoMode = false;
      state.selectedProjectId = `proj_run_${res.run.id}`;
      state.stageMode = 'project';
      toast('已导入检测记录！');
      await loadProjectsList();
    } catch (err) { toast(`导入失败：${err.message}`, 4500); }
    finally { e.target.value = ''; }
  });

  // Auto run
  $('#codex-model').addEventListener('change', (e) => autoSelectReference(e.target.value, '#codex-ref'));
  $('#api-model').addEventListener('change', (e) => autoSelectReference(e.target.value, '#api-ref'));
  $('#btn-start-codex').addEventListener('click', () => startRun('codex'));
  $('#btn-start-api').addEventListener('click', () => startRun('api'));
  const cancelHandler = async () => {
    if (!state.currentRunId) return;
    await api(`/api/runs/${encodeURIComponent(state.currentRunId)}/cancel`, { method: 'POST' });
    toast('已发送停止指令');
  };
  $('#btn-cancel-codex').addEventListener('click', cancelHandler);
  $('#btn-cancel-api').addEventListener('click', cancelHandler);

  $$('[data-provider]').forEach((chip) => chip.addEventListener('click', () => {
    $$('[data-provider]').forEach((c) => c.classList.remove('active'));
    chip.classList.add('active');
    if (chip.dataset.url) $('#api-url').value = chip.dataset.url;
    $('#api-protocol').value = chip.dataset.provider === 'anthropic' ? 'anthropic' : 'auto';
  }));
  $('#btn-fetch-models').addEventListener('click', async () => {
    const baseUrl = $('#api-url').value.trim(), apiKey = $('#api-key').value.trim();
    if (!baseUrl || !apiKey) { toast('请先填写 API 地址和 API Key'); return; }
    try {
      const { models } = await api('/api/api-models', { method: 'POST', body: JSON.stringify({ baseUrl, apiKey, protocol: $('#api-protocol').value }) });
      $('#api-model-datalist').innerHTML = models.map((m) => `<option value="${esc(m)}"></option>`).join('');
      if (models.length && !$('#api-model').value) { $('#api-model').value = models[0]; autoSelectReference(models[0], '#api-ref'); }
      toast(`已获取 ${models.length} 个模型`);
    } catch (err) { toast(err.message, 4500); }
  });
  $('#btn-save-profile').addEventListener('click', saveCurrentApiProfile);
  $('#api-profile-select').addEventListener('change', (e) => {
    const p = state.profiles.find((x) => x.id === e.target.value);
    if (!p) return;
    $('#api-url').value = p.baseUrl || ''; $('#api-key').value = p.apiKey || '';
    $('#api-model').value = p.model || ''; $('#api-ref').value = p.referenceModel || '';
    $('#api-protocol').value = p.protocol || 'auto'; $('#api-effort').value = p.effort || 'auto';
    $('#api-label').value = p.name || '';
  });
  $('#btn-delete-profile').addEventListener('click', async () => {
    const id = $('#api-profile-select').value;
    if (!id) return;
    await api(`/api/profiles/${encodeURIComponent(id)}`, { method: 'DELETE' });
    state.profiles = (await api('/api/profiles')).profiles || [];
    populateProfiles();
  });

  // Manual
  $('#btn-regen-probes').addEventListener('click', regenerateManualProbes);
  $('#manual-lang').addEventListener('change', regenerateManualProbes);
  $('#manual-include-ability').addEventListener('change', (e) => $('#manual-ability-container').classList.toggle('hidden', !e.target.checked));
  $$('[data-quick-ref]').forEach((btn) => btn.addEventListener('click', () => {
    $('#manual-ref').value = btn.dataset.quickRef;
    if (!$('#manual-claimed').value) $('#manual-claimed').value = btn.textContent.trim();
  }));
  $('#btn-run-manual').addEventListener('click', runManualAnalyze);

  // Sync & Library
  $('#btn-sync-bank').addEventListener('click', syncBankAction);
  $('#btn-sync-bank-2').addEventListener('click', syncBankAction);
  $('#lib-search').addEventListener('input', renderLibraryView);
  $('#btn-refresh-live-status').addEventListener('click', async () => {
    try {
      const res = await api('/api/status-live');
      state.statusSummary = res.data;
      renderLiveStatusCards(res.data);
      toast(res.live ? '已获取 ModelDial 实时全网状态' : '当前离线，显示最近缓存状态');
    } catch (err) { toast(err.message); }
  });

  // Auto-sync silently with Codex whenever the app window regains focus (debounced 3s)
  let lastFocusSync = 0;
  window.addEventListener('focus', () => {
    const now = Date.now();
    if (now - lastFocusSync < 3000 || state.demoMode) return;
    lastFocusSync = now;
    if ($('#view-projects')?.classList.contains('active')) {
      loadProjectsList(true);
    }
  });
}

initTheme();
bindEvents();
waitForStartupReadyAndBootstrap();
