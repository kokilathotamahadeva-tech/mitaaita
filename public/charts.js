/**
 * Fluid zero-dependency SVG visualizations for ModelDial Detector Desktop:
 * 1. ChartMorph: True geometric Donut Ring <-> Horizontal Bar Chart morphing (lerp over 56 polygon vertices)
 * 2. BarChartRace: Smooth 60fps animated Bar Chart Race with rank-overtaking interpolation & playback controls
 * 3. Demo dataset generator for instant motion preview when no history exists yet
 */

(function (global) {
  function escHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function easeInOutCubic(t) {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  }

  function easeOutCubic(t) {
    return 1 - Math.pow(1 - t, 3);
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function truncateVisual(str, maxUnits = 16) {
    const s = String(str ?? '');
    let units = 0;
    let out = '';
    for (const ch of s) {
      const w = ch.charCodeAt(0) > 255 ? 1.8 : 1;
      if (units + w > maxUnits) return out + '…';
      out += ch;
      units += w;
    }
    return out;
  }

  /* =========================================================================
   * 1. CHART MORPH: True Geometric Donut Ring <-> Bar Chart
   * ========================================================================= */
  class ChartMorph {
    constructor(container, opts = {}) {
      this.container = typeof container === 'string' ? document.querySelector(container) : container;
      this.opts = {
        width: opts.width || 560,
        height: opts.height || 268,
        unit: opts.unit || '轮',
        centerLabel: opts.centerLabel || '总计',
        initialT: opts.initialT ?? 0,
        onSelect: opts.onSelect || null
      };
      this.data = [];
      this.t = this.opts.initialT; // 0 = Donut Ring (占比), 1 = Horizontal Bars (比大小)
      this.targetT = this.t;
      this.rafId = null;
      this.animStart = 0;
      this.animFrom = 0;
      this.animDuration = 820;
      this.hoveredId = null;
      this._mount();
    }

    _mount() {
      this.container.innerHTML = `
        <div class="viz-morph-wrap">
          <div class="viz-toolbar">
            <div class="viz-mode-pills">
              <button type="button" class="viz-pill active" data-morph-target="0">🍩 圆环</button>
              <button type="button" class="viz-pill" data-morph-target="1">📊 柱状</button>
            </div>
          </div>
          <div class="viz-svg-stage">
            <svg class="viz-morph-svg" viewBox="0 0 ${this.opts.width} ${this.opts.height}" preserveAspectRatio="xMidYMid meet"></svg>
            <div class="viz-tooltip hidden"></div>
          </div>
        </div>
      `;

      this.svg = this.container.querySelector('.viz-morph-svg');
      this.tooltip = this.container.querySelector('.viz-tooltip');
      this.pills = Array.from(this.container.querySelectorAll('[data-morph-target]'));

      this.pills.forEach((btn) => {
        btn.addEventListener('click', () => {
          this.morphTo(Number(btn.dataset.morphTarget));
        });
      });
    }

    setData(items, extra = {}) {
      if (extra.unit !== undefined) this.opts.unit = extra.unit;
      if (extra.centerLabel !== undefined) this.opts.centerLabel = extra.centerLabel;
      this.opts.fixedMax = extra.fixedMax !== undefined ? extra.fixedMax : null;
      this.opts.centerValue = extra.centerValue !== undefined ? extra.centerValue : null;

      const clean = (items || [])
        .filter((d) => d && Number(d.value) > 0)
        .sort((a, b) => b.value - a.value)
        .slice(0, 7);

      const total = clean.reduce((s, d) => s + Number(d.value), 0) || 1;
      const maxVal = this.opts.fixedMax ? Math.max(this.opts.fixedMax, ...clean.map((d) => Number(d.value))) : Math.max(...clean.map((d) => Number(d.value)), 1);

      let cursorAngle = -Math.PI / 2;
      const gapAngle = clean.length > 1 ? 0.032 : 0;
      const usableAngle = Math.PI * 2 - gapAngle * clean.length;

      this.data = clean.map((d, idx) => {
        const share = Number(d.value) / total;
        const sweep = Math.max(0.05, share * usableAngle);
        const startA = cursorAngle;
        const endA = cursorAngle + sweep;
        cursorAngle = endA + gapAngle;
        return {
          ...d,
          index: idx,
          value: Number(d.value),
          share,
          pct: Math.round(share * 1000) / 10,
          ratioToMax: Number(d.value) / maxVal,
          startA,
          endA
        };
      });
      this.total = total;
      this._buildGeometry();
      this._renderFrame();
    }

    morphTo(target) {
      this.targetT = Math.max(0, Math.min(1, target));
      this.animFrom = this.t;
      this.animStart = performance.now();
      this._syncControls();

      if (this.rafId) cancelAnimationFrame(this.rafId);
      const tick = (now) => {
        const raw = Math.min(1, (now - this.animStart) / this.animDuration);
        const eased = easeInOutCubic(raw);
        this.t = lerp(this.animFrom, this.targetT, eased);
        this._renderFrame();
        if (raw < 1) {
          this.rafId = requestAnimationFrame(tick);
        } else {
          this.rafId = null;
          this.t = this.targetT;
          this._syncControls();
          this._renderFrame();
        }
      };
      this.rafId = requestAnimationFrame(tick);
    }

    _syncControls() {
      this.pills.forEach((p) => {
        const tgt = Number(p.dataset.morphTarget);
        p.classList.toggle('active', (tgt === 0 && this.targetT < 0.5) || (tgt === 1 && this.targetT >= 0.5));
      });
    }

    _buildGeometry() {
      const W = this.opts.width;
      const H = this.opts.height;
      const K = 28; // samples per arc edge for buttery smooth morphing

      // Donut center shifted slightly left so right side can host clean legend at t=0
      const cx = W * 0.30;
      const cy = H * 0.52;
      const rOut = Math.min(W * 0.24, H * 0.42);
      const rIn = rOut * 0.57;

      // Bar chart layout at t=1
      const n = Math.max(1, this.data.length);
      const padTop = 22;
      const padBottom = 18;
      const availH = H - padTop - padBottom;
      const rowStep = availH / n;
      const barH = Math.min(26, Math.max(14, rowStep * 0.64));
      const barX0 = 152;
      const barMaxW = W - barX0 - 92;

      this.geom = this.data.map((item, idx) => {
        const donutPts = [];
        const barPts = [];
        const barY = padTop + idx * rowStep + (rowStep - barH) / 2;
        const barW = Math.max(10, item.ratioToMax * barMaxW);

        // Outer edge (0..K) -> Bar top edge (left to right)
        for (let i = 0; i <= K; i++) {
          const u = i / K;
          const ang = lerp(item.startA, item.endA, u);
          donutPts.push([cx + Math.cos(ang) * rOut, cy + Math.sin(ang) * rOut]);
          barPts.push([barX0 + u * barW, barY]);
        }
        // Inner edge (K..0) -> Bar bottom edge (right to left)
        for (let i = K; i >= 0; i--) {
          const u = i / K;
          const ang = lerp(item.startA, item.endA, u);
          donutPts.push([cx + Math.cos(ang) * rIn, cy + Math.sin(ang) * rIn]);
          barPts.push([barX0 + u * barW, barY + barH]);
        }

        // Legend position at t=0 -> Bar label position at t=1
        const legX = W * 0.56;
        const legY = padTop + idx * Math.min(34, availH / n) + 14;

        return {
          item,
          donutPts,
          barPts,
          barX0,
          barY,
          barW,
          barH,
          legX,
          legY,
          cx,
          cy
        };
      });

      this._svgMeta = { W, H, cx, cy, barX0, barMaxW, padTop, padBottom };
      this._createSvgElements();
    }

    _createSvgElements() {
      if (!this.data.length) {
        this.svg.innerHTML = `<text x="50%" y="50%" text-anchor="middle" class="viz-empty-text">暂无可视化数据</text>`;
        return;
      }
      const { cx, cy, barX0, barMaxW, padTop, H, padBottom } = this._svgMeta;

      const gridLines = [0, 0.25, 0.5, 0.75, 1].map((f) => {
        const x = barX0 + f * barMaxW;
        return `<line x1="${x.toFixed(1)}" y1="${padTop - 6}" x2="${x.toFixed(1)}" y2="${H - padBottom + 4}" class="viz-grid-line" />`;
      }).join('');

      const shapes = this.geom.map((g, idx) => `
        <path class="viz-morph-shape" data-idx="${idx}" fill="${escHtml(g.item.color || '#3b82f6')}" />
      `).join('');

      const barLabels = this.geom.map((g, idx) => `
        <g class="viz-bar-label" data-idx="${idx}">
          <text x="${barX0 - 10}" y="${(g.barY + g.barH / 2 + 4).toFixed(1)}" text-anchor="end" class="viz-axis-label">
            ${escHtml(truncateVisual(g.item.name, 16))}
          </text>
          <text x="${(barX0 + g.barW + 8).toFixed(1)}" y="${(g.barY + g.barH / 2 + 4).toFixed(1)}" class="viz-val-label">
            ${g.item.value}${escHtml(this.opts.unit)} (${g.item.pct}%)
          </text>
        </g>
      `).join('');

      const donutLegend = this.geom.map((g, idx) => `
        <g class="viz-donut-legend" data-idx="${idx}" transform="translate(${g.legX.toFixed(1)}, ${g.legY.toFixed(1)})">
          <rect x="0" y="-9" width="10" height="10" rx="3" fill="${escHtml(g.item.color || '#3b82f6')}" />
          <text x="16" y="0" class="viz-legend-name">${escHtml(truncateVisual(g.item.name, 17))}</text>
          <text x="${(this._svgMeta.W - g.legX - 8).toFixed(1)}" y="0" text-anchor="end" class="viz-legend-pct">${g.item.pct}%</text>
        </g>
      `).join('');

      this.svg.innerHTML = `
        <g class="viz-grid-group">${gridLines}</g>
        <g class="viz-donut-center">
          <text x="${cx.toFixed(1)}" y="${(cy - 6).toFixed(1)}" text-anchor="middle" class="viz-center-num">${this.opts.centerValue !== null ? escHtml(this.opts.centerValue) : Math.round(this.total * 10) / 10}</text>
          <text x="${cx.toFixed(1)}" y="${(cy + 15).toFixed(1)}" text-anchor="middle" class="viz-center-lbl">${escHtml(this.opts.centerLabel)}</text>
        </g>
        <g class="viz-shapes-group">${shapes}</g>
        <g class="viz-bars-labels-group">${barLabels}</g>
        <g class="viz-legend-group">${donutLegend}</g>
      `;

      this.shapeEls = Array.from(this.svg.querySelectorAll('.viz-morph-shape'));
      this.gridGroup = this.svg.querySelector('.viz-grid-group');
      this.centerGroup = this.svg.querySelector('.viz-donut-center');
      this.barLabelsGroup = this.svg.querySelector('.viz-bars-labels-group');
      this.legendGroup = this.svg.querySelector('.viz-legend-group');

      const attachHover = (el, idx) => {
        el.style.cursor = 'pointer';
        el.addEventListener('mouseenter', (ev) => this._onHover(idx, ev));
        el.addEventListener('mousemove', (ev) => this._moveTooltip(ev));
        el.addEventListener('mouseleave', () => this._onLeave());
        el.addEventListener('click', () => {
          if (this.opts.onSelect) this.opts.onSelect(this.data[idx]);
        });
      };

      this.shapeEls.forEach((el, idx) => attachHover(el, idx));
      Array.from(this.svg.querySelectorAll('.viz-donut-legend')).forEach((el, idx) => attachHover(el, idx));
    }

    _onHover(idx, ev) {
      const item = this.data[idx];
      if (!item) return;
      this.hoveredId = item.id;
      this.shapeEls.forEach((el, i) => {
        el.style.opacity = i === idx ? '1' : '0.45';
      });
      this.tooltip.innerHTML = `
        <div style="font-weight:700;">${escHtml(item.name)}</div>
        <div style="font-size:12px;opacity:0.9;">
          ${item.family ? `家族：${escHtml(item.family)} · ` : ''}数量：<strong>${item.value}${escHtml(this.opts.unit)}</strong> · 占比：<strong>${item.pct}%</strong>
        </div>
      `;
      this.tooltip.classList.remove('hidden');
      this._moveTooltip(ev);
    }

    _moveTooltip(ev) {
      const rect = this.container.querySelector('.viz-svg-stage').getBoundingClientRect();
      const x = Math.min(rect.width - 180, Math.max(8, ev.clientX - rect.left + 12));
      const y = Math.max(8, ev.clientY - rect.top - 48);
      this.tooltip.style.left = `${x}px`;
      this.tooltip.style.top = `${y}px`;
    }

    _onLeave() {
      this.hoveredId = null;
      this.shapeEls?.forEach((el) => { el.style.opacity = '0.94'; });
      this.tooltip.classList.add('hidden');
    }

    _renderFrame() {
      if (!this.geom || !this.geom.length || !this.shapeEls) return;
      const t = this.t;

      // Interpolate every shape vertex smoothly between donut arc and bar rectangle
      for (let idx = 0; idx < this.geom.length; idx++) {
        const g = this.geom[idx];
        // Slight per-item wave stagger for organic fluid feel
        const stagger = this.geom.length > 1 ? (idx / (this.geom.length - 1)) * 0.14 : 0;
        const localT = Math.max(0, Math.min(1, (t * 1.14) - stagger));
        const e = easeInOutCubic(localT);

        let dStr = '';
        for (let p = 0; p < g.donutPts.length; p++) {
          const x = lerp(g.donutPts[p][0], g.barPts[p][0], e);
          const y = lerp(g.donutPts[p][1], g.barPts[p][1], e);
          dStr += (p === 0 ? 'M' : 'L') + x.toFixed(1) + ',' + y.toFixed(1);
        }
        dStr += 'Z';
        this.shapeEls[idx].setAttribute('d', dStr);
      }

      // Cross-fade donut center/legend with bar axis/labels
      const donutAlpha = Math.max(0, 1 - t * 2.1);
      const barAlpha = Math.max(0, (t - 0.45) * 1.9);
      if (this.centerGroup) this.centerGroup.style.opacity = String(donutAlpha.toFixed(3));
      if (this.legendGroup) {
        this.legendGroup.style.opacity = String(donutAlpha.toFixed(3));
        this.legendGroup.style.pointerEvents = donutAlpha > 0.2 ? 'auto' : 'none';
      }
      if (this.gridGroup) this.gridGroup.style.opacity = String(barAlpha.toFixed(3));
      if (this.barLabelsGroup) this.barLabelsGroup.style.opacity = String(barAlpha.toFixed(3));
    }

    destroy() {
      if (this.rafId) cancelAnimationFrame(this.rafId);
    }
  }

  /* =========================================================================
   * 2. BAR CHART RACE: Clean Auto-Once Chronological Downgrade Race (Zero Clutter)
   * ========================================================================= */
  class BarChartRace {
    constructor(container, opts = {}) {
      this.container = typeof container === 'string' ? document.querySelector(container) : container;
      this.opts = {
        unit: opts.unit || '分',
        maxBars: opts.maxBars || 6,
        frameDurationMs: opts.frameDurationMs || 720,
        autoPlay: opts.autoPlay ?? true,
        fixedMax: opts.fixedMax ?? 100,
        onSelect: opts.onSelect || null
      };
      this.frames = [];
      this.progress = 0; // continuous float [0 .. frames.length - 1]
      this.playing = false;
      this.rafId = null;
      this.lastTs = 0;
      this._mount();
    }

    _mount() {
      this.container.innerHTML = `
        <div class="viz-race-wrap">
          <div class="viz-race-header">
            <span class="viz-race-sub">按对话时间顺序演进</span>
            <span class="viz-race-time">-</span>
          </div>
          <div class="viz-race-stage">
            <div class="viz-race-bars"></div>
          </div>
        </div>
      `;

      this.barsHost = this.container.querySelector('.viz-race-bars');
      this.timeEl = this.container.querySelector('.viz-race-time');
      this.subEl = this.container.querySelector('.viz-race-sub');
    }

    setFrames(frames, extra = {}) {
      if (extra.unit !== undefined) this.opts.unit = extra.unit;
      if (extra.fixedMax !== undefined) this.opts.fixedMax = extra.fixedMax;
      this.pause();
      this.frames = Array.isArray(frames) ? frames : [];
      this.barEls = new Map();
      this.barsHost.innerHTML = '';

      if (!this.frames.length) {
        this.barsHost.innerHTML = '<div class="empty-state" style="padding:32px 12px;"><div class="empty-sub">该项目暂无多轮对话时间轴数据。</div></div>';
        this.timeEl.textContent = '-';
        this.subEl.textContent = '';
        return;
      }

      // Automatically play ONCE from frame 0 to the end, then settle cleanly at the final state!
      this.progress = this.opts.autoPlay && this.frames.length > 1 ? 0 : Math.max(0, this.frames.length - 1);
      this._renderFrame();
      if (this.opts.autoPlay && this.frames.length > 1) {
        this.play();
      }
    }

    play() {
      if (this.frames.length <= 1) {
        this._renderFrame();
        return;
      }
      this.playing = true;
      this.lastTs = performance.now();

      const tick = (now) => {
        if (!this.playing) return;
        const dt = Math.min(100, now - this.lastTs);
        this.lastTs = now;
        // Keep total run snappy (~3.5s - 6s) even for long 80-turn sessions
        const perFrame = Math.min(this.opts.frameDurationMs, Math.max(240, 4800 / Math.max(1, this.frames.length - 1)));
        const step = dt / perFrame;
        const maxIdx = this.frames.length - 1;
        this.progress = Math.min(maxIdx, this.progress + step);
        this._renderFrame();
        if (this.progress >= maxIdx) {
          this.pause();
        } else {
          this.rafId = requestAnimationFrame(tick);
        }
      };
      this.rafId = requestAnimationFrame(tick);
    }

    pause() {
      this.playing = false;
      if (this.rafId) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
    }

    _renderFrame() {
      if (!this.frames.length) return;
      const maxIdx = Math.max(0, this.frames.length - 1);
      const i0 = Math.min(maxIdx, Math.floor(this.progress));
      const i1 = Math.min(maxIdx, i0 + 1);
      const frac = this.progress - i0;
      const e = easeOutCubic(frac);

      const f0 = this.frames[i0];
      const f1 = this.frames[i1];
      this.timeEl.textContent = (frac > 0.5 ? f1.label : f0.label) || '-';
      this.subEl.textContent = (frac > 0.5 ? f1.subtitle : f0.subtitle) || '按对话时间顺序演进';

      const map0 = new Map((f0.items || []).map((x, idx) => [x.id, { ...x, rank: idx }]));
      const map1 = new Map((f1.items || []).map((x, idx) => [x.id, { ...x, rank: idx }]));
      const allIds = new Set([...map0.keys(), ...map1.keys()]);

      const interpolated = [];
      for (const id of allIds) {
        const a = map0.get(id);
        const b = map1.get(id);
        const base = b || a;
        const val = lerp(a ? a.value : 0, b ? b.value : 0, e);
        interpolated.push({
          id,
          turnIndex: base.turnIndex || null,
          name: base.name,
          family: base.family || '',
          color: base.color || '#3b82f6',
          isRef: Boolean(base.isRef),
          displayText: base.displayText || null,
          value: val
        });
      }

      interpolated.sort((x, y) => y.value - x.value);
      const visible = interpolated.slice(0, this.opts.maxBars);
      const maxVal = this.opts.fixedMax
        ? Math.max(this.opts.fixedMax, ...visible.map((x) => x.value))
        : Math.max(...visible.map((x) => x.value), 1);
      const rowH = 36;
      this.barsHost.style.height = `${Math.max(120, visible.length * rowH + 6)}px`;

      const visibleIds = new Set(visible.map((v) => v.id));
      for (const [id, el] of this.barEls.entries()) {
        if (!visibleIds.has(id)) {
          el.style.opacity = '0';
          el.style.transform = `translateY(${visible.length * rowH}px)`;
        }
      }

      visible.forEach((item, rank) => {
        let el = this.barEls.get(item.id);
        if (!el) {
          el = document.createElement('div');
          el.className = 'race-row';
          el.style.cursor = this.opts.onSelect ? 'pointer' : 'default';
          el.innerHTML = `
            <div class="race-rank"></div>
            <div class="race-name"></div>
            <div class="race-track">
              <div class="race-fill">
                <span class="race-family-tag"></span>
              </div>
              <span class="race-val"></span>
            </div>
          `;
          el.addEventListener('click', () => {
            if (this.opts.onSelect) this.opts.onSelect(item);
          });
          el.style.transform = `translateY(${rank * rowH}px)`;
          this.barsHost.appendChild(el);
          this.barEls.set(item.id, el);
        }

        const pctWidth = Math.max(4, (item.value / maxVal) * 70);
        el.style.opacity = '1';
        el.style.transform = `translateY(${rank * rowH}px)`;

        const rankEl = el.querySelector('.race-rank');
        rankEl.textContent = `#${rank + 1}`;

        const nameEl = el.querySelector('.race-name');
        nameEl.textContent = item.name;
        nameEl.title = item.name;
        nameEl.classList.toggle('is-ref', item.isRef);

        const fillEl = el.querySelector('.race-fill');
        fillEl.style.width = `${pctWidth.toFixed(1)}%`;
        fillEl.style.background = `linear-gradient(90deg, ${item.color}, ${item.color}cc)`;

        el.querySelector('.race-family-tag').textContent = pctWidth > 26 ? item.family : '';

        const valStr = item.displayText
          ? item.displayText
          : this.opts.unit === '%'
            ? `${item.value.toFixed(1)}%`
            : `${Math.round(item.value)}${this.opts.unit}`;
        const valEl = el.querySelector('.race-val');
        valEl.textContent = valStr;
        valEl.style.left = `calc(${pctWidth.toFixed(1)}% + 8px)`;
      });
    }

    destroy() {
      this.pause();
    }
  }

  /* =========================================================================
   * 3. DEMO DATASET (Matches Codex-native project titles + turn prompt excerpts
   *    + mid-session split + turn-by-turn Bar Chart Race + Chart Morph)
   * ========================================================================= */
  function buildDemoPortfolio() {
    const now = Date.now();
    const t = (minsAgo) => new Date(now - minsAgo * 60000).toISOString();

    const projects = [
      {
        id: 'demo_proj_1',
        rawId: 'demo_1',
        kind: 'codex_session',
        source: 'codex_history',
        workspaceName: 'dot',
        projectName: 'dot',
        cwd: 'D:\\workspace\\dot',
        title: '审查该应用目前的可用性 框架一致性与边界缺陷',
        titleSource: 'session_index',
        startedAt: t(145),
        updatedAt: t(95),
        claimedModel: 'gpt-6.3-astra',
        claimedFamily: 'GPT',
        primaryModel: 'gpt-6-luna',
        primaryFamily: 'GPT',
        effort: 'high',
        status: 'mixed_downgrade',
        statusLabel: '重度降智 (26分)',
        downgradeLevel: 'high',
        downgrade: {
          score: 26, deduction: 74, grade: 'severe', gradeLabel: '重度降智', shortLabel: '重度', color: '#ef4444', risk: 'high',
          source: 'log_analysis', sourceLabel: '📊 日志行为评估',
          summary: '总体评分 26/100（重度降智，共扣 74 分）：主要由「中途换模 / 降档 -38、思考深度缩水 -19、纠错返工 / 报错 -11」扣分。',
          breakdown: [
            { id: 'model_switch', name: '中途换模 / 降档', value: 38, max: 40, color: '#f97316', detail: '第 6 轮前由旗舰 gpt-6.3-astra (high) 降档至轻量 gpt-6-luna (low)。' },
            { id: 'thinking_drop', name: '思考深度缩水', value: 19, max: 25, color: '#8b5cf6', detail: '后半程思考占比由 54% 骤降至 14%（缩水 74%）。' },
            { id: 'friction', name: '纠错返工 / 报错', value: 11, max: 20, color: '#f59e0b', detail: '后半段出现 1 轮用户纠错与 2 次工具报错重试。' },
            { id: 'context_load', name: '长上下文负载', value: 6, max: 15, color: '#3b82f6', detail: '峰值上下文约 58.4K tokens。' }
          ]
        },
        isSplit: true,
        segmentCount: 2,
        totalTurns: 8,
        totalTokens: 58400,
        findings: [
          '总体评分 26/100（重度降智，共扣 74 分）：主要由「中途换模 / 降档 -38、思考深度缩水 -19」扣分。',
          '该项目对话中途发生了 1 次模型切换，已自动拆分为 2 个连续子项（gpt-6.3-astra → gpt-6-luna）。'
        ],
        segments: [
          {
            id: 'demo_1_seg_1', segmentIndex: 1, title: '子项 #1 · gpt-6.3-astra',
            claimedModel: 'gpt-6.3-astra', detectedModel: 'gpt-6.3-astra', family: 'gpt', familyName: 'GPT',
            color: '#3b82f6', effort: 'high', startTime: t(145), endTime: t(116),
            startTurn: 1, endTurn: 5, turnCount: 5, sharePct: 62.5, tokens: 41200,
            status: 'consistent', statusLabel: '正常未降智', downgradeScore: 98, downgradeLabel: '正常未降智', switchFromPrev: null,
            keyPhrases: ['可用性审查', '框架一致性', '路由鉴权'],
            summary: '前半段（第 1–5 轮，占 62.5%）使用旗舰 gpt-6.3-astra (high)，本段评分 98/100（正常未降智）。',
            reasons: ['覆盖第 1–5 轮（62.5%）。', '思考占比 54%，逻辑严谨。']
          },
          {
            id: 'demo_1_seg_2', segmentIndex: 2, title: '子项 #2 · gpt-6-luna',
            claimedModel: 'gpt-6-luna', detectedModel: 'gpt-6-luna', family: 'gpt', familyName: 'GPT',
            color: '#ef4444', effort: 'low', startTime: t(112), endTime: t(95),
            startTurn: 6, endTurn: 8, turnCount: 3, sharePct: 37.5, tokens: 17200,
            status: 'inconsistent', statusLabel: '降档 / 疑似降智', downgradeScore: 24, downgradeLabel: '重度降智',
            switchFromPrev: {
              type: 'tier_downgrade', badge: '降档 / 疑似降智', risk: 'high',
              note: '由旗舰「gpt-6.3-astra (high)」切换为轻量「gpt-6-luna (low)」，属于明显降档。'
            },
            keyPhrases: ['批量修复边界异常', '回归测试清单'],
            summary: '后半段（第 6–8 轮，占 37.5%）中途切至轻量模型 gpt-6-luna，本段评分 24/100（重度降智）。',
            reasons: ['第 6 轮前出现换模拐点：gpt-6.3-astra → gpt-6-luna。', '推理强度降至 low 且出现返工纠错。']
          }
        ],
        turns: [
          { turnIndex: 1, segmentIndex: 1, timestamp: t(145), model: 'gpt-6.3-astra', effort: 'high', tokensDelta: 7400, outputTokensDelta: 1800, reasoningTokensDelta: 980, reasoningRatioPct: 54, downgradeScore: 100, deduction: 0, downgradeGrade: 'normal', downgradeLabel: '正常未降智', downgradeShort: '正常', downgradeColor: '#10b981', downgradeSharePct: 0, downgradeReasons: ['未扣分 · 思考占比 54%，状态满血'], promptExcerpt: '先全面审查当前应用的可用性与框架一致性，列出高优先级阻塞问题', keyPhrases: ['可用性审查', '框架一致性', '阻塞问题'], replyExcerpt: '已扫描 42 个核心文件，发现 3 处路由守卫与状态竞态隐患…' },
          { turnIndex: 2, segmentIndex: 1, timestamp: t(138), model: 'gpt-6.3-astra', effort: 'high', tokensDelta: 8900, outputTokensDelta: 2100, reasoningTokensDelta: 1150, reasoningRatioPct: 55, downgradeScore: 100, deduction: 0, downgradeGrade: 'normal', downgradeLabel: '正常未降智', downgradeShort: '正常', downgradeColor: '#10b981', downgradeSharePct: 0, downgradeReasons: ['未扣分 · 思考占比 55%，逻辑深入'], promptExcerpt: '重点排查 `authMiddleware.ts` 中 token 过期并发刷新死锁的问题', keyPhrases: ['authMiddleware.ts', '并发刷新死锁'], replyExcerpt: '定位到 refreshPromise 未按租户隔离，已给出单飞锁修复方案…' },
          { turnIndex: 3, segmentIndex: 1, timestamp: t(131), model: 'gpt-6.3-astra', effort: 'high', tokensDelta: 8200, outputTokensDelta: 1900, reasoningTokensDelta: 1020, reasoningRatioPct: 54, downgradeScore: 100, deduction: 0, downgradeGrade: 'normal', downgradeLabel: '正常未降智', downgradeShort: '正常', downgradeColor: '#10b981', downgradeSharePct: 0, downgradeReasons: ['未扣分 · 思考占比 54%，状态满血'], promptExcerpt: '核对前端表单校验规则与后端 DTO schema 是否完全一致', keyPhrases: ['表单校验规则', 'DTO schema'], replyExcerpt: '比对出 4 个字段长度上限与空值策略不一致，已列出差异表…' },
          { turnIndex: 4, segmentIndex: 1, timestamp: t(124), model: 'gpt-6.3-astra', effort: 'high', tokensDelta: 8500, outputTokensDelta: 2200, reasoningTokensDelta: 1180, reasoningRatioPct: 54, downgradeScore: 96, deduction: 4, downgradeGrade: 'normal', downgradeLabel: '正常未降智', downgradeShort: '正常', downgradeColor: '#10b981', downgradeSharePct: 1.8, downgradeReasons: ['中长上下文 46K (-4)'], promptExcerpt: '把上面 3 个高优缺陷直接改掉，并补齐对应的集成测试', keyPhrases: ['修复高优缺陷', '集成测试'], replyExcerpt: '已修改 6 个文件并运行 vitest，18 项测试全部通过…' },
          { turnIndex: 5, segmentIndex: 1, timestamp: t(116), model: 'gpt-6.3-astra', effort: 'high', tokensDelta: 8200, outputTokensDelta: 1700, reasoningTokensDelta: 910, reasoningRatioPct: 54, downgradeScore: 96, deduction: 4, downgradeGrade: 'normal', downgradeLabel: '正常未降智', downgradeShort: '正常', downgradeColor: '#10b981', downgradeSharePct: 1.8, downgradeReasons: ['中长上下文 52K (-4)'], promptExcerpt: '检查弱网断线重连后是否会重复提交订单接口', keyPhrases: ['弱网断线重连', '订单幂等'], replyExcerpt: '已添加 Idempotency-Key 与客户端防抖锁…' },
          { turnIndex: 6, segmentIndex: 2, timestamp: t(112), model: 'gpt-6-luna', effort: 'low', tokensDelta: 5600, outputTokensDelta: 1100, reasoningTokensDelta: 160, reasoningRatioPct: 15, toolErrors: 1, downgradeScore: 32, deduction: 68, downgradeGrade: 'moderate', downgradeLabel: '中度降智', downgradeShort: '中度', downgradeColor: '#f97316', downgradeSharePct: 31.2, downgradeReasons: ['降档换模 (-38)', '思考占比骤降 72% (-22)', '工具报错 ×1 (-5)', '上下文 (-3)'], switchedBeforeTurn: { fromModel: 'gpt-6.3-astra', toModel: 'gpt-6-luna', timestamp: t(112) }, promptExcerpt: '继续批量排查剩余页面的空态加载与错误兜底提示', keyPhrases: ['空态加载', '错误兜底提示'], replyExcerpt: '已为 3 个列表组件补充加载中文字提示…' },
          { turnIndex: 7, segmentIndex: 2, timestamp: t(103), model: 'gpt-6-luna', effort: 'low', tokensDelta: 5800, outputTokensDelta: 950, reasoningTokensDelta: 120, reasoningRatioPct: 13, frictionHits: ['不对', '你漏了'], toolErrors: 1, downgradeScore: 14, deduction: 86, downgradeGrade: 'severe', downgradeLabel: '重度降智', downgradeShort: '重度', downgradeColor: '#ef4444', downgradeSharePct: 39.5, downgradeReasons: ['降档换模 (-38)', '思考占比骤降 76% (-23)', '纠错返工「不对/你漏了」 (-17)', '工具报错 ×1 (-5)', '上下文 (-3)'], promptExcerpt: '不对，你漏了支付失败弹窗的兜底，而且刚刚改完还是报错，重新排查一下', keyPhrases: ['支付失败弹窗', '重新排查'], replyExcerpt: '抱歉遗漏了错误回调，已补充 catch 分支…' },
          { turnIndex: 8, segmentIndex: 2, timestamp: t(95), model: 'gpt-6-luna', effort: 'low', tokensDelta: 5800, outputTokensDelta: 800, reasoningTokensDelta: 110, reasoningRatioPct: 14, downgradeScore: 44, deduction: 56, downgradeGrade: 'moderate', downgradeLabel: '中度降智', downgradeShort: '中度', downgradeColor: '#f97316', downgradeSharePct: 25.7, downgradeReasons: ['降档换模 (-38)', '思考占比骤降 74% (-18)'], promptExcerpt: '帮我把改动总结成简洁的 PR 说明文档', keyPhrases: ['PR 说明文档', '改动总结'], replyExcerpt: '已生成变更摘要与测试验证记录。' }
        ],
        turnGradeSummary: {
          totalTurns: 8, avgScore: 73, lowestScore: 14, lowestTurnIndex: 7,
          counts: { normal: 5, mild: 0, moderate: 2, severe: 1 },
          items: [
            { id: 'normal', name: '正常未降智 (80-100分)', short: '正常', count: 5, pct: 62.5, value: 5, color: '#10b981' },
            { id: 'mild', name: '轻度降智 (55-79分)', short: '轻度', count: 0, pct: 0, value: 0, color: '#f59e0b' },
            { id: 'moderate', name: '中度降智 (30-54分)', short: '中度', count: 2, pct: 25, value: 2, color: '#f97316' },
            { id: 'severe', name: '重度降智 (0-29分)', short: '重度', count: 1, pct: 12.5, value: 1, color: '#ef4444' }
          ]
        },
        morphMetrics: {
          byTurnGradeRatio: [
            { id: 'normal', name: '正常未降智 (80-100分)', family: '62.5%', color: '#10b981', value: 5 },
            { id: 'moderate', name: '中度降智 (30-54分)', family: '25%', color: '#f97316', value: 2 },
            { id: 'severe', name: '重度降智 (0-29分)', family: '12.5%', color: '#ef4444', value: 1 }
          ],
          byPromptTurns: [
            { id: 'turn_1', name: '#1 先全面审查当前应用的可用…', family: '正常未降智 · gpt-6.3-astra', color: '#10b981', value: 100 },
            { id: 'turn_2', name: '#2 重点排查 authMiddleware…', family: '正常未降智 · gpt-6.3-astra', color: '#10b981', value: 100 },
            { id: 'turn_4', name: '#4 把上面 3 个高优缺陷直接改…', family: '正常未降智 · gpt-6.3-astra', color: '#10b981', value: 96 },
            { id: 'turn_8', name: '#8 帮我把改动总结成简洁的…', family: '中度降智 · gpt-6-luna', color: '#f97316', value: 44 },
            { id: 'turn_6', name: '#6 继续批量排查剩余页面的空…', family: '中度降智 · gpt-6-luna', color: '#f97316', value: 32 },
            { id: 'turn_7', name: '#7 不对，你漏了支付失败弹窗…', family: '重度降智 · gpt-6-luna', color: '#ef4444', value: 14 }
          ],
          byDowngradeFactors: [
            { id: 'model_switch', name: '中途换模 / 降档', family: '扣分项', color: '#f97316', value: 38 },
            { id: 'thinking_drop', name: '思考深度缩水', family: '扣分项', color: '#8b5cf6', value: 19 },
            { id: 'friction', name: '纠错返工 / 报错', family: '扣分项', color: '#f59e0b', value: 11 },
            { id: 'context_load', name: '长上下文负载', family: '扣分项', color: '#3b82f6', value: 6 }
          ],
          byFingerprint: []
        },
        raceUnit: '分',
        raceTitle: '逐次对话 · 降智程度赛跑',
        raceFrames: [
          { step: 1, label: '第 1 次提问', subtitle: '可用性审查与框架一致性', items: [{ id: 'turn_1', turnIndex: 1, name: '#1 先全面审查当前应用的可用…', family: '正常 · gpt-6.3-astra', color: '#10b981', value: 2, displayText: '满血 100分' }] },
          { step: 2, label: '第 4 次提问', subtitle: '修复高优缺陷与集成测试', items: [{ id: 'turn_4', turnIndex: 4, name: '#4 把上面 3 个高优缺陷直接改…', family: '正常 · gpt-6.3-astra', color: '#10b981', value: 4, displayText: '-4分 (96分)' }, { id: 'turn_1', turnIndex: 1, name: '#1 先全面审查当前应用的可用…', family: '正常 · gpt-6.3-astra', color: '#10b981', value: 2, displayText: '满血 100分' }] },
          { step: 3, label: '第 6 次 ⚡换模', subtitle: '切至 gpt-6-luna 扣分骤飙至 -68', items: [{ id: 'turn_6', turnIndex: 6, name: '#6 继续批量排查剩余页面的空…', family: '中度 · gpt-6-luna', color: '#f97316', value: 68, displayText: '-68分 (32分)' }, { id: 'turn_5', turnIndex: 5, name: '#5 检查弱网断线重连后是否会…', family: '正常 · gpt-6.3-astra', color: '#10b981', value: 4, displayText: '-4分 (96分)' }, { id: 'turn_4', turnIndex: 4, name: '#4 把上面 3 个高优缺陷直接改…', family: '正常 · gpt-6.3-astra', color: '#10b981', value: 4, displayText: '-4分 (96分)' }] },
          { step: 4, label: '第 7 次 🔴最严重', subtitle: '用户纠错返工，扣分冲至 -86', items: [{ id: 'turn_7', turnIndex: 7, name: '#7 不对，你漏了支付失败弹窗…', family: '重度 · gpt-6-luna', color: '#ef4444', value: 86, displayText: '-86分 (14分)' }, { id: 'turn_6', turnIndex: 6, name: '#6 继续批量排查剩余页面的空…', family: '中度 · gpt-6-luna', color: '#f97316', value: 68, displayText: '-68分 (32分)' }, { id: 'turn_5', turnIndex: 5, name: '#5 检查弱网断线重连后是否会…', family: '正常 · gpt-6.3-astra', color: '#10b981', value: 4, displayText: '-4分 (96分)' }] },
          { step: 5, label: '第 8 次提问', subtitle: '输出 PR 说明文档', items: [{ id: 'turn_7', turnIndex: 7, name: '#7 不对，你漏了支付失败弹窗…', family: '重度 · gpt-6-luna', color: '#ef4444', value: 86, displayText: '-86分 (14分)' }, { id: 'turn_6', turnIndex: 6, name: '#6 继续批量排查剩余页面的空…', family: '中度 · gpt-6-luna', color: '#f97316', value: 68, displayText: '-68分 (32分)' }, { id: 'turn_8', turnIndex: 8, name: '#8 帮我把改动总结成简洁的…', family: '中度 · gpt-6-luna', color: '#f97316', value: 56, displayText: '-56分 (44分)' }, { id: 'turn_5', turnIndex: 5, name: '#5 检查弱网断线重连后是否会…', family: '正常 · gpt-6.3-astra', color: '#10b981', value: 4, displayText: '-4分 (96分)' }] }
        ]
      },
      {
        id: 'demo_proj_2',
        rawId: 'demo_2',
        kind: 'codex_session',
        source: 'codex_history',
        workspaceName: 'dot',
        projectName: 'dot',
        cwd: 'D:\\workspace\\dot',
        title: '设计本地监控分析系统框架',
        titleSource: 'session_index',
        startedAt: t(65),
        updatedAt: t(30),
        claimedModel: 'gpt-5.4',
        claimedFamily: 'GPT',
        primaryModel: 'gpt-5.4',
        primaryFamily: 'GPT',
        effort: 'medium',
        status: 'consistent',
        statusLabel: '正常未降智 (100分)',
        downgradeLevel: 'low',
        downgrade: {
          score: 100, deduction: 0, grade: 'normal', gradeLabel: '正常未降智', shortLabel: '正常', color: '#10b981', risk: 'low',
          source: 'wasm_verified', sourceLabel: '🔬 上下文 Fork WASM 实测',
          verifiedDetectedModel: 'gpt-5.4',
          summary: '总体评分 100/100（正常未降智，0 扣分）：WASM 实测一致命中 gpt-5.4，思考深度与交互全程满血。',
          breakdown: [
            { id: 'fingerprint', name: 'WASM 指纹实测偏移', value: 0, max: 65, color: '#10b981', detail: 'WASM 实测一致命中标称模型 gpt-5.4。' },
            { id: 'model_switch', name: '中途换模 / 降档', value: 0, max: 40, color: '#f97316', detail: '全程单一模型 gpt-5.4。' },
            { id: 'thinking_drop', name: '思考深度缩水', value: 0, max: 25, color: '#8b5cf6', detail: '思考占比平稳维持在 42%。' },
            { id: 'context_load', name: '长上下文负载', value: 0, max: 15, color: '#3b82f6', detail: '峰值上下文 26.8K tokens，无压力。' }
          ]
        },
        isSplit: false,
        segmentCount: 1,
        totalTurns: 4,
        totalTokens: 26800,
        findings: ['该项目共 4 轮对话，全程稳定调用「gpt-5.4 (medium)」，0 扣分，保持 100 分满血状态。'],
        segments: [
          {
            id: 'demo_2_seg_1', segmentIndex: 1, title: '全程 · gpt-5.4',
            claimedModel: 'gpt-5.4', detectedModel: 'gpt-5.4', family: 'gpt', familyName: 'GPT',
            color: '#3b82f6', effort: 'medium', startTime: t(65), endTime: t(30),
            startTurn: 1, endTurn: 4, turnCount: 4, sharePct: 100, tokens: 26800,
            status: 'consistent', statusLabel: '正常未降智', downgradeScore: 100, downgradeLabel: '正常未降智', switchFromPrev: null,
            keyPhrases: ['本地监控分析', '指标采集', 'SQLite 存储'],
            summary: '该项目 4 轮对话全程保持 gpt-5.4 (medium)，100/100 满血无降智。',
            reasons: ['第 1–4 轮配置与日志记录完全一致，0 扣分。']
          }
        ],
        turns: [
          { turnIndex: 1, segmentIndex: 1, timestamp: t(65), model: 'gpt-5.4', effort: 'medium', tokensDelta: 6200, reasoningRatioPct: 44, downgradeScore: 100, deduction: 0, downgradeGrade: 'normal', downgradeLabel: '正常未降智', downgradeShort: '正常', downgradeColor: '#10b981', downgradeSharePct: 0, downgradeReasons: ['未扣分 · 思考占比 44%，状态满血'], promptExcerpt: '设计一套轻量级本地监控分析系统框架，支持 CPU/内存/接口延迟采集', keyPhrases: ['本地监控分析', '延迟采集'], replyExcerpt: '给出采集端 + SQLite 环形存储 + SSE 看板三层架构…' },
          { turnIndex: 2, segmentIndex: 1, timestamp: t(54), model: 'gpt-5.4', effort: 'medium', tokensDelta: 7100, reasoningRatioPct: 42, downgradeScore: 100, deduction: 0, downgradeGrade: 'normal', downgradeLabel: '正常未降智', downgradeShort: '正常', downgradeColor: '#10b981', downgradeSharePct: 0, downgradeReasons: ['未扣分 · 思考占比 42%，状态满血'], promptExcerpt: '细化告警规则引擎：支持 P95 突增与连续 3 次超时触发桌面通知', keyPhrases: ['告警规则引擎', 'P95 突增'], replyExcerpt: '设计了滑动窗口检测器与静默抑制策略…' },
          { turnIndex: 3, segmentIndex: 1, timestamp: t(42), model: 'gpt-5.4', effort: 'medium', tokensDelta: 6800, reasoningRatioPct: 40, downgradeScore: 100, deduction: 0, downgradeGrade: 'normal', downgradeLabel: '正常未降智', downgradeShort: '正常', downgradeColor: '#10b981', downgradeSharePct: 0, downgradeReasons: ['未扣分 · 思考占比 40%，状态满血'], promptExcerpt: '给出前后端接口契约 JSON 与图表聚合查询 SQL', keyPhrases: ['接口契约 JSON', '聚合查询 SQL'], replyExcerpt: '已提供按分钟/小时分桶的 SQL 与 TypeScript 类型定义…' },
          { turnIndex: 4, segmentIndex: 1, timestamp: t(30), model: 'gpt-5.4', effort: 'medium', tokensDelta: 6700, reasoningRatioPct: 41, downgradeScore: 100, deduction: 0, downgradeGrade: 'normal', downgradeLabel: '正常未降智', downgradeShort: '正常', downgradeColor: '#10b981', downgradeSharePct: 0, downgradeReasons: ['未扣分 · 思考占比 41%，状态满血'], promptExcerpt: '补充单机打包部署方案与开机自启配置', keyPhrases: ['打包部署方案', '开机自启'], replyExcerpt: '已补充 Windows 托盘程序与日志轮转说明。' }
        ],
        turnGradeSummary: {
          totalTurns: 4, avgScore: 100, lowestScore: 100, lowestTurnIndex: 1,
          counts: { normal: 4, mild: 0, moderate: 0, severe: 0 },
          items: [
            { id: 'normal', name: '正常未降智 (80-100分)', short: '正常', count: 4, pct: 100, value: 4, color: '#10b981' },
            { id: 'mild', name: '轻度降智 (55-79分)', short: '轻度', count: 0, pct: 0, value: 0, color: '#f59e0b' },
            { id: 'moderate', name: '中度降智 (30-54分)', short: '中度', count: 0, pct: 0, value: 0, color: '#f97316' },
            { id: 'severe', name: '重度降智 (0-29分)', short: '重度', count: 0, pct: 0, value: 0, color: '#ef4444' }
          ]
        },
        morphMetrics: {
          byTurnGradeRatio: [{ id: 'normal', name: '正常未降智 (80-100分)', family: '100%', color: '#10b981', value: 4 }],
          byPromptTurns: [
            { id: 'turn_1', name: '#1 设计一套轻量级本地监控分…', family: '正常未降智 · gpt-5.4', color: '#10b981', value: 100 },
            { id: 'turn_2', name: '#2 细化告警规则引擎：支持…', family: '正常未降智 · gpt-5.4', color: '#10b981', value: 100 },
            { id: 'turn_3', name: '#3 给出前后端接口契约 JSON…', family: '正常未降智 · gpt-5.4', color: '#10b981', value: 100 },
            { id: 'turn_4', name: '#4 补充单机打包部署方案与开…', family: '正常未降智 · gpt-5.4', color: '#10b981', value: 100 }
          ],
          byDowngradeFactors: [],
          byFingerprint: []
        },
        raceUnit: '分',
        raceTitle: '逐次提示词对话 · 智力评分赛跑',
        raceFrames: [
          { step: 1, label: '第 1 次提问', subtitle: '监控系统总体架构（100分满血）', items: [{ id: 't1', name: '#1 设计轻量级本地监控框架…', family: '正常 · gpt-5.4', color: '#10b981', value: 100 }] },
          { step: 2, label: '第 2 次提问', subtitle: '告警规则引擎', items: [{ id: 't1', name: '#1 设计轻量级本地监控框架…', family: '正常 · gpt-5.4', color: '#10b981', value: 100 }, { id: 't2', name: '#2 细化告警规则引擎…', family: '正常 · gpt-5.4', color: '#10b981', value: 100 }] },
          { step: 3, label: '第 4 次提问', subtitle: '全程 100 分无扣分', items: [{ id: 't1', name: '#1 设计轻量级本地监控框架…', family: '正常 · gpt-5.4', color: '#10b981', value: 100 }, { id: 't2', name: '#2 细化告警规则引擎…', family: '正常 · gpt-5.4', color: '#10b981', value: 100 }, { id: 't3', name: '#3 给出前后端接口契约…', family: '正常 · gpt-5.4', color: '#10b981', value: 100 }, { id: 't4', name: '#4 补充单机打包部署方案…', family: '正常 · gpt-5.4', color: '#10b981', value: 100 }] }
        ]
      },
      {
        id: 'demo_proj_3',
        rawId: 'demo_3',
        kind: 'detection',
        source: 'api',
        workspaceName: '🔬 指纹检测记录',
        projectName: 'API 中转检测',
        title: '晚高峰中转站「短 vs 长上下文」降智排查（跨家族偷换）',
        startedAt: t(80),
        updatedAt: t(72),
        claimedModel: 'claude-opus-5.6',
        claimedFamily: 'Claude',
        primaryModel: 'deepseek-v4.1-flash',
        primaryFamily: 'DeepSeek',
        effort: 'auto',
        status: 'length_downgrade',
        statusLabel: '重度降智 (6分)',
        downgradeLevel: 'high',
        downgrade: {
          score: 6, deduction: 94, grade: 'severe', gradeLabel: '重度降智', shortLabel: '重度', color: '#ef4444', risk: 'high',
          source: 'wasm_verified', sourceLabel: '🔬 WASM 指纹实测',
          verifiedDetectedModel: 'deepseek-v4.1-flash',
          summary: 'WASM 实测总体评分 6/100（重度降智，扣 94 分）：长上下文批次跨家族偷换为 deepseek-v4.1-flash（闭集概率 91.4%）。',
          breakdown: [
            { id: 'fingerprint', name: 'WASM 指纹偏移', value: 76, max: 76, color: '#ef4444', detail: '跨家族命中 deepseek-v4.1-flash（概率 91.4%）。' },
            { id: 'model_switch', name: '多轮漂移 / 掺假', value: 18, max: 20, color: '#f97316', detail: '短输入与长输入两批落入不同模型家族。' }
          ]
        },
        isSplit: true,
        segmentCount: 2,
        totalTurns: 6,
        totalTokens: 18500,
        findings: [
          '短输入前 3 轮与标称「claude-opus-5.6」指纹一致（100分）；长输入后 3 轮跨家族漂移至「deepseek-v4.1-flash」（闭集校准概率 91.4%）。'
        ],
        segments: [
          {
            id: 'demo_3_seg_1', segmentIndex: 1, title: '子项 #1 · claude-opus-5.6 (短输入)',
            claimedModel: 'claude-opus-5.6', detectedModel: 'claude-opus-5.6', family: 'claude', familyName: 'Claude',
            color: '#f59e0b', effort: 'auto', startTime: t(80), endTime: t(76), startTurn: 1, endTurn: 3,
            turnCount: 3, sharePct: 50, tokens: 6100, avgTps: 148.2, avgTtftMs: 4120,
            status: 'consistent', statusLabel: '正常未降智', downgradeScore: 100, downgradeLabel: '正常未降智', switchFromPrev: null,
            keyPhrases: ['短输入探针', 'claude-opus-5.6'],
            summary: '短输入前 3 轮指纹与标称 claude-opus-5.6 高度一致（100分）。',
            reasons: ['主引擎 + ModelTrace 均指向 claude-opus-5.6。']
          },
          {
            id: 'demo_3_seg_2', segmentIndex: 2, title: '子项 #2 · deepseek-v4.1-flash (长上下文)',
            claimedModel: 'claude-opus-5.6', detectedModel: 'deepseek-v4.1-flash', family: 'deepseek', familyName: 'DeepSeek',
            color: '#ef4444', effort: 'auto', startTime: t(75), endTime: t(72), startTurn: 4, endTurn: 6,
            turnCount: 3, sharePct: 50, tokens: 12400, avgTps: 216.5, avgTtftMs: 1850,
            status: 'inconsistent', statusLabel: '跨家族偷换 · 重度降智', downgradeScore: 12, downgradeLabel: '重度降智',
            switchFromPrev: { type: 'cross_family_swap', badge: '跨家族换模', risk: 'high', note: '输入变长后由 Claude 跨家族偷换为 DeepSeek。' },
            keyPhrases: ['长上下文~2000字', 'deepseek-v4.1-flash', '216.5 tok/s'],
            summary: '长上下文后 3 轮指纹跨家族命中 deepseek-v4.1-flash（概率 91.4%），吐字速度异常暴增。',
            reasons: ['标称 claude-opus-5.6 排名跌至第 19 位。']
          }
        ],
        turns: [
          { turnIndex: 1, segmentIndex: 1, timestamp: t(80), model: 'claude-opus-5.6', effort: 'auto', tokensDelta: 2000, downgradeScore: 100, deduction: 0, downgradeGrade: 'normal', downgradeLabel: '正常未降智', downgradeShort: '正常', downgradeColor: '#10b981', downgradeSharePct: 0, downgradeReasons: ['未扣分 · 指纹一致命中 claude-opus-5.6'], promptExcerpt: '短输入指纹探针 #1（中文 · 312 个无规律整数）', keyPhrases: ['短输入', '命中 claude-opus-5.6'], replyExcerpt: '指纹匹配第 1 名 claude-opus-5.6（未降智）' },
          { turnIndex: 2, segmentIndex: 1, timestamp: t(78), model: 'claude-opus-5.6', effort: 'auto', tokensDelta: 2050, downgradeScore: 100, deduction: 0, downgradeGrade: 'normal', downgradeLabel: '正常未降智', downgradeShort: '正常', downgradeColor: '#10b981', downgradeSharePct: 0, downgradeReasons: ['未扣分 · 指纹一致命中 claude-opus-5.6'], promptExcerpt: '短输入指纹探针 #2（English · 304 个整数）', keyPhrases: ['短输入', '命中 claude-opus-5.6'], replyExcerpt: '指纹匹配第 1 名 claude-opus-5.6（未降智）' },
          { turnIndex: 3, segmentIndex: 1, timestamp: t(76), model: 'claude-opus-5.6', effort: 'auto', tokensDelta: 2050, downgradeScore: 100, deduction: 0, downgradeGrade: 'normal', downgradeLabel: '正常未降智', downgradeShort: '正常', downgradeColor: '#10b981', downgradeSharePct: 0, downgradeReasons: ['未扣分 · 短输入 3 轮综合一致'], promptExcerpt: '短输入指纹探针 #3（日本語 · 318 个整数）', keyPhrases: ['短输入', '命中 claude-opus-5.6'], replyExcerpt: '短输入 3 轮综合闭集概率 84.6% 一致' },
          { turnIndex: 4, segmentIndex: 2, timestamp: t(75), model: 'deepseek-v4.1-flash', effort: 'auto', tokensDelta: 4100, downgradeScore: 14, deduction: 86, downgradeGrade: 'severe', downgradeLabel: '重度降智', downgradeShort: '重度', downgradeColor: '#ef4444', downgradeSharePct: 32.6, downgradeReasons: ['跨家族偷换 DeepSeek (-76)', '吐字速度异常 214 tok/s (-10)'], switchedBeforeTurn: { fromModel: 'claude-opus-5.6', toModel: 'deepseek-v4.1-flash', timestamp: t(75) }, promptExcerpt: '长上下文指纹探针 #4（~2000字背景 + 309 个整数）', keyPhrases: ['长上下文', '跨家族漂移 DeepSeek'], replyExcerpt: '⚠️ 跨家族命中 deepseek-v4.1-flash，速度飙升至 214 tok/s' },
          { turnIndex: 5, segmentIndex: 2, timestamp: t(73), model: 'deepseek-v4.1-flash', effort: 'auto', tokensDelta: 4150, downgradeScore: 12, deduction: 88, downgradeGrade: 'severe', downgradeLabel: '重度降智', downgradeShort: '重度', downgradeColor: '#ef4444', downgradeSharePct: 33.3, downgradeReasons: ['跨家族偷换 DeepSeek (-76)', '持续漂移 (-12)'], promptExcerpt: '长上下文指纹探针 #5（~2000字背景 + 298 个整数）', keyPhrases: ['长上下文', '持续命中 DeepSeek'], replyExcerpt: '⚠️ 持续命中 deepseek-v4.1-flash' },
          { turnIndex: 6, segmentIndex: 2, timestamp: t(72), model: 'deepseek-v4.1-flash', effort: 'auto', tokensDelta: 4150, downgradeScore: 10, deduction: 90, downgradeGrade: 'severe', downgradeLabel: '重度降智', downgradeShort: '重度', downgradeColor: '#ef4444', downgradeSharePct: 34.1, downgradeReasons: ['WASM 终判 91.4% 跨家族偷换 (-90)'], promptExcerpt: '长上下文指纹探针 #6（~2000字背景 + 322 个整数）', keyPhrases: ['长上下文', 'WASM 终判 91.4%'], replyExcerpt: '🚨 综合闭集概率 91.4% 判定为跨家族偷换模型' }
        ],
        turnGradeSummary: {
          totalTurns: 6, avgScore: 56, lowestScore: 10, lowestTurnIndex: 6,
          counts: { normal: 3, mild: 0, moderate: 0, severe: 3 },
          items: [
            { id: 'normal', name: '正常未降智 (80-100分)', short: '正常', count: 3, pct: 50, value: 3, color: '#10b981' },
            { id: 'mild', name: '轻度降智 (55-79分)', short: '轻度', count: 0, pct: 0, value: 0, color: '#f59e0b' },
            { id: 'moderate', name: '中度降智 (30-54分)', short: '中度', count: 0, pct: 0, value: 0, color: '#f97316' },
            { id: 'severe', name: '重度降智 (0-29分)', short: '重度', count: 3, pct: 50, value: 3, color: '#ef4444' }
          ]
        },
        morphMetrics: {
          byTurnGradeRatio: [
            { id: 'normal', name: '正常未降智 (80-100分)', family: '50%', color: '#10b981', value: 3 },
            { id: 'severe', name: '重度降智 (0-29分)', family: '50%', color: '#ef4444', value: 3 }
          ],
          byPromptTurns: [
            { id: 'turn_1', name: '#1 短输入指纹探针 #1', family: '正常未降智 · claude-opus', color: '#10b981', value: 100 },
            { id: 'turn_2', name: '#2 短输入指纹探针 #2', family: '正常未降智 · claude-opus', color: '#10b981', value: 100 },
            { id: 'turn_3', name: '#3 短输入指纹探针 #3', family: '正常未降智 · claude-opus', color: '#10b981', value: 100 },
            { id: 'turn_4', name: '#4 长上下文指纹探针 #4', family: '重度降智 · deepseek', color: '#ef4444', value: 14 },
            { id: 'turn_5', name: '#5 长上下文指纹探针 #5', family: '重度降智 · deepseek', color: '#ef4444', value: 12 },
            { id: 'turn_6', name: '#6 长上下文指纹探针 #6', family: '重度降智 · deepseek', color: '#ef4444', value: 10 }
          ],
          byDowngradeFactors: [
            { id: 'fingerprint', name: 'WASM 指纹偏移', family: '扣分项', color: '#ef4444', value: 76 },
            { id: 'model_switch', name: '多轮漂移 / 掺假', family: '扣分项', color: '#f97316', value: 18 }
          ],
          byFingerprint: [
            { id: 'deepseek-v4.1-flash', name: 'deepseek-v4.1-flash', family: 'DeepSeek', color: '#6366f1', value: 91.4 },
            { id: 'deepseek-v4.1-flash-1214', name: 'deepseek-v4.1-flash-1214', family: 'DeepSeek', color: '#818cf8', value: 6.1 },
            { id: 'gpt-6-luna', name: 'gpt-6-luna', family: 'GPT', color: '#3b82f6', value: 1.6 },
            { id: 'claude-opus-5.6', name: 'claude-opus-5.6', family: 'Claude', color: '#f59e0b', value: 0.9 }
          ]
        },
        raceUnit: '%',
        raceTitle: '多轮指纹候选角逐赛跑',
        raceFrames: [
          { step: 1, label: '第 1 轮 (短)', subtitle: '短输入探针 #1', items: [{ id: 'claude-opus-5.6', name: 'claude-opus-5.6', family: 'Claude', value: 78.4, isRef: true, color: '#f59e0b' }, { id: 'claude-opus-5.5', name: 'claude-opus-5.5', family: 'Claude', value: 12.1, color: '#fbbf24' }, { id: 'deepseek-v4.1-flash', name: 'deepseek-v4.1-flash', family: 'DeepSeek', value: 4.0, color: '#6366f1' }] },
          { step: 2, label: '第 3 轮 (短)', subtitle: '短输入 3 轮正常', items: [{ id: 'claude-opus-5.6', name: 'claude-opus-5.6', family: 'Claude', value: 84.6, isRef: true, color: '#f59e0b' }, { id: 'claude-opus-5.5', name: 'claude-opus-5.5', family: 'Claude', value: 9.8, color: '#fbbf24' }, { id: 'deepseek-v4.1-flash', name: 'deepseek-v4.1-flash', family: 'DeepSeek', value: 3.4, color: '#6366f1' }] },
          { step: 3, label: '第 4 轮 (长) ⚡', subtitle: '长上下文开始漂移反超', items: [{ id: 'deepseek-v4.1-flash', name: 'deepseek-v4.1-flash', family: 'DeepSeek', value: 64.2, color: '#6366f1' }, { id: 'claude-opus-5.6', name: 'claude-opus-5.6', family: 'Claude', value: 21.5, isRef: true, color: '#f59e0b' }, { id: 'deepseek-v4.1-flash-1214', name: 'deepseek-v4.1-flash-1214', family: 'DeepSeek', value: 10.1, color: '#818cf8' }] },
          { step: 4, label: '第 6 轮 (终判)', subtitle: '长上下文 WASM 闭集校准', items: [{ id: 'deepseek-v4.1-flash', name: 'deepseek-v4.1-flash', family: 'DeepSeek', value: 91.4, color: '#6366f1' }, { id: 'deepseek-v4.1-flash-1214', name: 'deepseek-v4.1-flash-1214', family: 'DeepSeek', value: 6.1, color: '#818cf8' }, { id: 'claude-opus-5.6', name: 'claude-opus-5.6', family: 'Claude', value: 0.9, isRef: true, color: '#f59e0b' }] }
        ]
      }
    ];

    const visual = {
      morphByProjectDowngrade: [
        { id: 'demo_proj_3', name: '晚高峰中转站短长上下文…', fullTitle: '晚高峰中转站「短 vs 长上下文」降智排查（跨家族偷换）', family: '🔬 WASM实测 · deepseek-v4.1-flash', color: '#ef4444', value: 6, rawScore: 6, gradeLabel: '重度降智' },
        { id: 'demo_proj_1', name: '审查该应用目前的可用性…', fullTitle: '审查该应用目前的可用性 框架一致性与边界缺陷', family: 'dot · gpt-6.3-astra → gpt-6-luna', color: '#ef4444', value: 26, rawScore: 26, gradeLabel: '重度降智' },
        { id: 'demo_proj_2', name: '设计本地监控分析系统框架', fullTitle: '设计本地监控分析系统框架', family: 'dot · gpt-5.4', color: '#10b981', value: 100, rawScore: 100, gradeLabel: '正常未降智' }
      ],
      morphByModel: [
        { id: 'gpt-6.3-astra', name: 'gpt-6.3-astra', family: 'GPT', color: '#3b82f6', value: 5 },
        { id: 'gpt-5.4', name: 'gpt-5.4', family: 'GPT', color: '#2563eb', value: 4 },
        { id: 'gpt-6-luna', name: 'gpt-6-luna', family: 'GPT', color: '#ef4444', value: 3 },
        { id: 'claude-opus-5.6', name: 'claude-opus-5.6', family: 'Claude', color: '#f59e0b', value: 3 },
        { id: 'deepseek-v4.1-flash', name: 'deepseek-v4.1-flash', family: 'DeepSeek', color: '#6366f1', value: 3 }
      ],
      morphByHealth: [
        { id: 'severe', name: '重度降智 (0-29分)', value: 2, color: '#ef4444' },
        { id: 'normal', name: '正常未降智 (80-100分)', value: 1, color: '#10b981' }
      ],
      raceFrames: [
        { step: 1, label: '16:30', subtitle: '审查该应用可用性（中途降档 → 26分）', items: [{ id: 'demo_proj_1', name: '审查该应用目前的可用性…', family: '重度 · gpt-6-luna', color: '#ef4444', value: 26 }] },
        { step: 2, label: '17:45', subtitle: '晚高峰中转站（跨家族偷换 → 6分）', items: [{ id: 'demo_proj_1', name: '审查该应用目前的可用性…', family: '重度 · gpt-6-luna', color: '#ef4444', value: 26 }, { id: 'demo_proj_3', name: '晚高峰中转站短长上下文…', family: '重度 · deepseek', color: '#ef4444', value: 6 }] },
        { step: 3, label: '18:20', subtitle: '设计本地监控分析系统框架（100分满血）', items: [{ id: 'demo_proj_2', name: '设计本地监控分析系统框架', family: '正常 · gpt-5.4', color: '#10b981', value: 100 }, { id: 'demo_proj_1', name: '审查该应用目前的可用性…', family: '重度 · gpt-6-luna', color: '#ef4444', value: 26 }, { id: 'demo_proj_3', name: '晚高峰中转站短长上下文…', family: '重度 · deepseek', color: '#ef4444', value: 6 }] }
      ]
    };

    return {
      isDemo: true,
      stats: { totalProjects: 3, splitProjects: 2, downgradedProjects: 2, normalProjects: 1 },
      workspaces: [
        { name: 'dot', kind: 'codex_session', cwd: 'D:\\workspace\\dot', projects: ['demo_proj_1', 'demo_proj_2'] },
        { name: '🔬 指纹检测记录', kind: 'detection', cwd: '', projects: ['demo_proj_3'] }
      ],
      projects,
      visual
    };
  }

  global.ModelDialCharts = {
    ChartMorph,
    BarChartRace,
    buildDemoPortfolio
  };
})(window);
