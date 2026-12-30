import { listRuns, getRunById, listProjectAudits } from './store.mjs';
import { listCodexSessions, getCodexSessionDetail } from './codex-sessions.mjs';
import { listAntigravitySessions, getAntigravitySessionDetail } from './antigravity-sessions.mjs';
import { getEngine, resolveReferenceModel } from './engine.mjs';

const MODEL_FAMILY_COLORS = {
  gpt: '#3b82f6',
  claude: '#f59e0b',
  gemini: '#10b981',
  deepseek: '#6366f1',
  grok: '#ec4899',
  qwen: '#8b5cf6',
  glm: '#06b6d4',
  kimi: '#14b8a6',
  minimax: '#f97316',
  mimo: '#a855f7',
  seed: '#22c55e',
  step: '#0ea5e9',
  hunyuan: '#ef4444',
  muse: '#d946ef',
  mistral: '#ea580c',
  swe: '#64748b',
  ergo: '#84cc16',
  unknown: '#94a3b8'
};

const DISTINCT_MODEL_PALETTE = [
  '#3b82f6', '#f59e0b', '#10b981', '#8b5cf6', '#ec4899', '#06b6d4', '#f97316', '#6366f1'
];

/**
 * 100-point deduction scale: 100 = completely healthy (没降智), deductions lower the score (最低 0).
 * Accepts total `deduction` (0..100) and returns health `score` (100..0), `deduction`, and grade.
 */
export function deductionToGrade(deduction) {
  const ded = Math.max(0, Math.min(100, Math.round(deduction || 0)));
  const s = 100 - ded;
  if (s < 30) return { score: s, deduction: ded, grade: 'severe', gradeLabel: '重度降智', shortLabel: '重度', color: '#ef4444', risk: 'high' };
  if (s < 55) return { score: s, deduction: ded, grade: 'moderate', gradeLabel: '中度降智', shortLabel: '中度', color: '#f97316', risk: 'high' };
  if (s < 80) return { score: s, deduction: ded, grade: 'mild', gradeLabel: '轻度降智', shortLabel: '轻度', color: '#f59e0b', risk: 'medium' };
  return { score: s, deduction: ded, grade: 'normal', gradeLabel: '正常未降智', shortLabel: '正常', color: '#10b981', risk: 'low' };
}

export function inferModelMeta(modelStr, engine) {
  const raw = String(modelStr || '').trim();
  if (!raw || raw === '未记录模型') {
    return { model: raw || '未知模型', family: 'unknown', familyName: '未知', tier: 0, color: MODEL_FAMILY_COLORS.unknown };
  }
  const ref = engine ? resolveReferenceModel(raw, engine) : null;
  const entry = ref ? engine.primary.models.find((m) => m.id === ref) : null;
  const low = (ref || raw).toLowerCase();

  let family = entry?.family || 'unknown';
  let familyName = entry?.family_name || '其他';
  if (family === 'unknown') {
    if (/gpt|o1|o3|o4|codex/.test(low)) { family = 'gpt'; familyName = 'GPT'; }
    else if (/claude|opus|sonnet|haiku|fable/.test(low)) { family = 'claude'; familyName = 'Claude'; }
    else if (/gemini/.test(low)) { family = 'gemini'; familyName = 'Gemini'; }
    else if (/deepseek/.test(low)) { family = 'deepseek'; familyName = 'DeepSeek'; }
    else if (/grok/.test(low)) { family = 'grok'; familyName = 'Grok'; }
    else if (/qwen/.test(low)) { family = 'qwen'; familyName = 'Qwen'; }
    else if (/glm/.test(low)) { family = 'glm'; familyName = 'GLM'; }
    else if (/kimi/.test(low)) { family = 'kimi'; familyName = 'Kimi'; }
    else if (/minimax/.test(low)) { family = 'minimax'; familyName = 'MiniMax'; }
    else if (/mistral/.test(low)) { family = 'mistral'; familyName = 'Mistral'; }
  }

  let tier = 50;
  if (/6\.3|opus-5\.6|neon|qwen4-max|glm-5\.4|m4/.test(low)) tier = 95;
  else if (/6\.2-astra|opus-5\.5|sonnet-5\.6|carbon|grok-4\.7|5\.5|5\.4/.test(low)) tier = 86;
  else if (/helium/.test(low)) tier = 82;
  else if (/6\.2-sol|6\.1-sol|6-astra|opus-5|sonnet-5\.5|argon|deepseek-v4\.1|kimi-k3\.1-pro|pro/.test(low)) tier = 78;
  else if (/hydrogen|6-sol|6\.1-terra|sonnet|5\.6-sol|deepseek-v4|max|turbo/.test(low)) tier = 68;
  else if (/luna|terra|flash|haiku|mini|lite|nano|4o|v3\.2|27b/.test(low)) tier = 42;

  return { model: raw, resolvedRef: ref || null, family, familyName, tier, color: MODEL_FAMILY_COLORS[family] || MODEL_FAMILY_COLORS.unknown };
}

function compareSwitchDirection(prevMeta, nextMeta) {
  if (!prevMeta || !nextMeta) return { type: 'switched', badge: '中途换模', risk: 'medium', penalty: 18, note: '对话中途切换了调用模型。' };
  if (prevMeta.family !== nextMeta.family && prevMeta.family !== 'unknown' && nextMeta.family !== 'unknown') {
    return {
      type: 'cross_family_swap', badge: '跨家族换模', risk: 'high', penalty: 40,
      note: `由「${prevMeta.familyName} · ${prevMeta.model}」跨家族切换为「${nextMeta.familyName} · ${nextMeta.model}」，属于明显底层换模。`
    };
  }
  if (nextMeta.tier < prevMeta.tier - 8) {
    return {
      type: 'tier_downgrade', badge: '降档 / 疑似降智', risk: 'high', penalty: 38,
      note: `同系内由更高档位「${prevMeta.model}」降档切换至轻量/旧版「${nextMeta.model}」，存在显著降智特征。`
    };
  }
  if (nextMeta.tier > prevMeta.tier + 8) {
    return {
      type: 'tier_upgrade', badge: '升档切模', risk: 'low', penalty: 4,
      note: `由「${prevMeta.model}」升级切换为更高档位「${nextMeta.model}」。`
    };
  }
  return {
    type: 'sibling_switch', badge: '同级换模', risk: 'medium', penalty: 16,
    note: `由「${prevMeta.model}」切换为同级相近型号「${nextMeta.model}」。`
  };
}

/**
 * Score EVERY SINGLE prompt turn inside a Codex project so the user can see
 * each prompt's individual downgrade degree (0-100), reason, and overall turn ratio!
 */
function enrichCodexTurnsWithDowngrade(turns, segments, boundAudit, engine) {
  if (!Array.isArray(turns) || !turns.length) {
    return { turns: [], turnGradeSummary: buildTurnGradeRatio([]) };
  }

  // Establish early baseline reasoning ratio from first half of turns with non-trivial output
  const earlyTurns = turns.slice(0, Math.max(1, Math.ceil(turns.length / 2))).filter((t) => (t.outputTokensDelta || 0) > 120);
  let baselineReasoningRatio = null;
  if (earlyTurns.length) {
    const rSum = earlyTurns.reduce((a, t) => a + (t.reasoningTokensDelta || 0), 0);
    const oSum = earlyTurns.reduce((a, t) => a + Math.max(1, t.outputTokensDelta || 0), 0);
    if (oSum > 0) baselineReasoningRatio = rSum / oSum;
  }

  const firstSegModel = segments[0]?.detectedModel || turns[0]?.model || '';
  const firstMeta = inferModelMeta(firstSegModel, engine);
  const segByIndex = new Map(segments.map((s) => [s.segmentIndex, s]));

  // Optional bound WASM audit baseline adjustment
  const auditStatus = boundAudit?.verdict?.overallStatus || null;
  const auditBump = auditStatus === 'inconsistent' || auditStatus === 'mixed_downgrade' || auditStatus === 'length_downgrade'
    ? 22
    : auditStatus === 'similar'
      ? 10
      : 0;

  const scoredTurns = turns.map((t) => {
    const seg = segByIndex.get(t.segmentIndex);
    const curMeta = inferModelMeta(t.model, engine);
    let deduction = 0;
    const reasons = [];

    // 1. Model downgrade / switch relative to initial project model (0..40 deduction)
    if (t.segmentIndex > 1 && seg?.switchFromPrev) {
      const p = seg.switchFromPrev.penalty || 16;
      deduction += p;
      reasons.push(`${seg.switchFromPrev.badge} (-${p})`);
    } else if (curMeta.model !== firstMeta.model && curMeta.tier < firstMeta.tier - 8) {
      deduction += 36;
      reasons.push(`低于初始模型档位 (-36)`);
    }

    // Effort downgrade relative to first turn
    const effOrder = { xhigh: 4, high: 3, medium: 2, low: 1, none: 0 };
    const e0 = effOrder[String(turns[0]?.effort || '').toLowerCase()];
    const eCur = effOrder[String(t.effort || '').toLowerCase()];
    if (e0 != null && eCur != null && eCur < e0) {
      const ep = Math.min(16, (e0 - eCur) * 8);
      deduction += ep;
      reasons.push(`思考档位降至 ${t.effort} (-${ep})`);
    }

    // 2. Per-turn reasoning depth shrinkage (0..26 deduction)
    const outTok = Number(t.outputTokensDelta || 0);
    const reasTok = Number(t.reasoningTokensDelta || 0);
    const reasRatio = outTok > 120 ? reasTok / outTok : null;
    if (reasRatio !== null && baselineReasoningRatio !== null && baselineReasoningRatio >= 0.25 && reasRatio < baselineReasoningRatio * 0.55) {
      const dropPct = Math.round((1 - reasRatio / baselineReasoningRatio) * 100);
      const pts = Math.min(26, Math.max(8, Math.round(dropPct * 0.3)));
      deduction += pts;
      reasons.push(`思考占比骤降 ${dropPct}% (-${pts})`);
    } else if (outTok > 400 && reasTok === 0 && /5\.4|6\.|opus|o3|o4|pro|neon/i.test(t.model || '')) {
      deduction += 12;
      reasons.push(`未触发深度思考 (-12)`);
    }

    // 3. Per-turn user correction friction & tool failures (0..28 deduction)
    const fric = t.frictionHits || [];
    if (fric.length) {
      const fp = Math.min(22, 12 + (fric.length - 1) * 5);
      deduction += fp;
      reasons.push(`纠错返工「${fric.slice(0, 2).join('/')}」 (-${fp})`);
    }
    const toolErrs = Number(t.toolErrors || 0);
    if (toolErrs > 0) {
      const tp = Math.min(14, toolErrs * 5);
      deduction += tp;
      reasons.push(`工具报错 ×${toolErrs} (-${tp})`);
    }

    // 4. Per-turn context pressure (0..15 deduction)
    const ctx = Number(t.contextTokens || 0);
    if (ctx >= 150000) {
      deduction += 15;
      reasons.push(`超长上下文 ${(ctx / 1000).toFixed(0)}K (-15)`);
    } else if (ctx >= 90000) {
      deduction += 9;
      reasons.push(`较长上下文 ${(ctx / 1000).toFixed(0)}K (-9)`);
    } else if (ctx >= 45000) {
      deduction += 4;
      reasons.push(`中长上下文 ${(ctx / 1000).toFixed(0)}K (-4)`);
    }

    // 5. Bound WASM fingerprint confirmation deduction
    if (auditBump > 0) {
      deduction += auditBump;
      reasons.push(`WASM实测偏离 (-${auditBump})`);
    }

    if (!reasons.length) {
      reasons.push(reasRatio !== null ? `未扣分 · 思考占比 ${Math.round(reasRatio * 100)}%，状态满血` : '未扣分 · 模型与交互状态正常');
    }

    const g = deductionToGrade(deduction);
    return {
      ...t,
      reasoningRatioPct: reasRatio !== null ? Math.round(reasRatio * 100) : null,
      downgradeScore: g.score,       // 100 = healthy, lower = more downgraded
      deduction: g.deduction,        // points deducted (0..100)
      downgradeGrade: g.grade,
      downgradeLabel: g.gradeLabel,
      downgradeShort: g.shortLabel,
      downgradeColor: g.color,
      downgradeReasons: reasons
    };
  });

  // Compute each turn's share of total deductions (or equal share if 0 deductions across the whole conversation)
  const sumDed = scoredTurns.reduce((a, t) => a + (t.deduction || 0), 0);
  scoredTurns.forEach((t) => {
    t.downgradeSharePct = sumDed > 0
      ? Math.round(((t.deduction || 0) / sumDed) * 1000) / 10
      : 0;
  });

  return {
    turns: scoredTurns,
    turnGradeSummary: buildTurnGradeRatio(scoredTurns)
  };
}

function buildTurnGradeRatio(turns) {
  const total = turns.length || 0;
  const counts = { normal: 0, mild: 0, moderate: 0, severe: 0 };
  for (const t of turns) {
    const g = t.downgradeGrade || 'normal';
    if (counts[g] !== undefined) counts[g] += 1;
  }
  const pct = (n) => (total > 0 ? Math.round((n / total) * 1000) / 10 : 0);
  const items = [
    { id: 'normal', name: '正常未降智 (80-100分)', short: '正常', count: counts.normal, pct: pct(counts.normal), value: counts.normal, color: '#10b981' },
    { id: 'mild', name: '轻度降智 (55-79分)', short: '轻度', count: counts.mild, pct: pct(counts.mild), value: counts.mild, color: '#f59e0b' },
    { id: 'moderate', name: '中度降智 (30-54分)', short: '中度', count: counts.moderate, pct: pct(counts.moderate), value: counts.moderate, color: '#f97316' },
    { id: 'severe', name: '重度降智 (0-29分)', short: '重度', count: counts.severe, pct: pct(counts.severe), value: counts.severe, color: '#ef4444' }
  ];
  const avgScore = total > 0 ? Math.round(turns.reduce((a, t) => a + (t.downgradeScore ?? 100), 0) / total) : 100;
  const lowestTurn = turns.reduce((worst, t) => (!worst || (t.downgradeScore ?? 100) < (worst.downgradeScore ?? 100) ? t : worst), null);
  return {
    totalTurns: total,
    avgScore,
    lowestScore: lowestTurn?.downgradeScore ?? 100,
    lowestTurnIndex: lowestTurn?.turnIndex || null,
    counts,
    items
  };
}

function computeCodexProjectDowngrade(s, segments, turns, boundAudit) {
  let switchScore = 0;
  let switchDetail = '全程保持单一模型，未发生中途换模。';
  const worstSwitch = segments
    .map((seg) => seg.switchFromPrev)
    .filter(Boolean)
    .sort((a, b) => (b.penalty || 0) - (a.penalty || 0))[0];

  if (worstSwitch) {
    switchScore = worstSwitch.penalty || 16;
    switchDetail = worstSwitch.note;
  } else if ((s.effortsUsed || []).length > 1) {
    const order = { xhigh: 4, high: 3, medium: 2, low: 1, none: 0 };
    const e0 = order[String(s.effortsUsed[0]).toLowerCase()];
    const eLast = order[String(s.effortsUsed[s.effortsUsed.length - 1]).toLowerCase()];
    if (e0 != null && eLast != null && eLast < e0) {
      switchScore = 20;
      switchDetail = `推理强度由 ${s.effortsUsed[0]} 降至 ${s.effortsUsed[s.effortsUsed.length - 1]}。`;
    }
  }

  let thinkingScore = 0;
  let thinkingDetail = '未检测到明显思考缩水。';
  const totOut = Number(s.usage?.outputTokens || 0);
  const totReas = Number(s.usage?.reasoningTokens || 0);
  const turnsWithOut = turns.filter((t) => (t.outputTokensDelta || 0) > 150);

  if (turnsWithOut.length >= 2) {
    const half = Math.ceil(turnsWithOut.length / 2);
    const early = turnsWithOut.slice(0, half);
    const late = turnsWithOut.slice(half);
    const avgRatio = (arr) => {
      const rSum = arr.reduce((a, t) => a + (t.reasoningTokensDelta || 0), 0);
      const oSum = arr.reduce((a, t) => a + Math.max(1, t.outputTokensDelta || 0), 0);
      return rSum / oSum;
    };
    const rEarly = avgRatio(early);
    const rLate = avgRatio(late);
    if (rEarly >= 0.25 && rLate < rEarly * 0.5) {
      const dropPct = Math.round((1 - rLate / rEarly) * 100);
      thinkingScore = Math.min(25, Math.round(dropPct * 0.32));
      thinkingDetail = `后半程思考占比由 ${(rEarly * 100).toFixed(0)}% 骤降至 ${(rLate * 100).toFixed(0)}%（缩水 ${dropPct}%）。`;
    } else if (totOut > 800 && totReas === 0 && /5\.4|6\.|opus|o3|o4|pro|neon/i.test(s.primaryModel || '')) {
      thinkingScore = 14;
      thinkingDetail = `高阶推理模型全程未记录 reasoning tokens（输出 ${totOut.toLocaleString()} tok）。`;
    } else if (totOut > 0) {
      const overallPct = Math.round((totReas / totOut) * 100);
      thinkingDetail = `全程思考占比约 ${overallPct}%（${totReas.toLocaleString()} / ${totOut.toLocaleString()} tok），表现平稳。`;
    }
  } else if (totOut > 600 && totReas > 0) {
    const overallPct = Math.round((totReas / totOut) * 100);
    if (overallPct < 8 && /5\.4|6\.|opus|o3|o4|neon/i.test(s.primaryModel || '')) {
      thinkingScore = 12;
      thinkingDetail = `思考占比偏低（仅 ${overallPct}%）。`;
    } else {
      thinkingDetail = `思考占比约 ${overallPct}%，表现正常。`;
    }
  }

  const frictionTurns = turns.filter((t) => (t.frictionHits?.length || 0) > 0);
  const toolErrs = Number(s.totalToolErrors || 0);
  const frictionScore = Math.min(20, Math.round(frictionTurns.length * 7 + Math.min(8, toolErrs * 2)));
  const frictionDetail = frictionTurns.length || toolErrs
    ? `检测到 ${frictionTurns.length} 次用户纠错返工信号及 ${toolErrs} 次工具报错重试。`
    : '全程交互顺畅，无明显纠错返工或工具报错。';

  const maxCtx = Number(s.maxContextTokens || s.usage?.inputTokens || 0);
  let contextScore = 0;
  let contextDetail = maxCtx > 0 ? `峰值上下文约 ${(maxCtx / 1000).toFixed(1)}K tokens。` : '上下文长度正常。';
  if (maxCtx >= 160000) { contextScore = 15; contextDetail = `峰值上下文高达 ${(maxCtx / 1000).toFixed(0)}K tokens，长对话后期衰减明显。`; }
  else if (maxCtx >= 90000) { contextScore = 9; contextDetail = `峰值上下文约 ${(maxCtx / 1000).toFixed(0)}K tokens，存在中长上下文衰减风险。`; }
  else if (maxCtx >= 45000) { contextScore = 4; }

  let fpScore = 0;
  let fpDetail = '尚未运行 WASM 指纹实测（当前为本地日志行为评估）。';
  let source = 'log_analysis';
  let sourceLabel = '📊 日志行为评估';

  if (boundAudit?.verdict) {
    source = 'wasm_verified';
    sourceLabel = boundAudit.mode === 'fork' ? '🔬 上下文 Fork WASM 实测' : '🔬 WASM 指纹实测';
    const v = boundAudit.verdict;
    const comb = boundAudit.combinedFingerprint;
    if (v.overallStatus === 'inconsistent' || v.overallStatus === 'mixed_downgrade' || v.overallStatus === 'length_downgrade') {
      fpScore = 62;
      fpDetail = `WASM 实测【不一致】：标称 ${v.claimedModel || '默认'}，实测指纹命中 ${comb?.detectedInfo?.display_name || v.detectedModel || '其他模型'}！`;
    } else if (v.overallStatus === 'similar') {
      fpScore = 28;
      fpDetail = `WASM 实测【相近/波动】：实测指纹偏向 ${comb?.detectedInfo?.display_name || v.detectedModel}。`;
    } else if (v.overallStatus === 'consistent') {
      fpScore = 0;
      fpDetail = `WASM 实测【一致未降智】：实测指纹命中标称模型 ${comb?.detectedInfo?.display_name || v.claimedModel}。`;
    }
  }

  const logRaw = switchScore + thinkingScore + frictionScore + contextScore;
  const totalDeduction = boundAudit?.verdict
    ? (fpScore >= 60
        ? Math.min(100, Math.round(fpScore + Math.min(38, logRaw * 0.6)))
        : fpScore === 0
          ? Math.min(45, Math.round(logRaw * 0.55))
          : Math.min(85, Math.round(fpScore + logRaw * 0.55)))
    : Math.min(100, logRaw);

  const g = deductionToGrade(totalDeduction);
  const breakdown = [
    ...(boundAudit?.verdict ? [{ id: 'fingerprint', name: 'WASM 指纹实测偏移', value: fpScore, max: 65, color: '#ef4444', detail: fpDetail }] : []),
    { id: 'model_switch', name: '中途换模 / 降档', value: switchScore, max: 40, color: '#f97316', detail: switchDetail },
    { id: 'thinking_drop', name: '思考深度缩水', value: thinkingScore, max: 25, color: '#8b5cf6', detail: thinkingDetail },
    { id: 'friction', name: '纠错返工 / 报错', value: frictionScore, max: 20, color: '#f59e0b', detail: frictionDetail },
    { id: 'context_load', name: '长上下文负载', value: contextScore, max: 15, color: '#3b82f6', detail: contextDetail }
  ];

  const topDrivers = breakdown.filter((b) => b.value > 0).sort((a, b) => b.value - a.value);
  const summary = g.deduction > 0
    ? `总体评分 ${g.score}/100（${g.gradeLabel}，共扣 ${g.deduction} 分）：主要由「${topDrivers.slice(0, 3).map((d) => `${d.name} -${d.value}`).join('、')}」扣分。`
    : `总体评分 100/100（正常未降智，0 扣分）：整场对话模型调用、思考深度与交互过程均保持满血状态。`;

  return {
    ...g,
    source,
    sourceLabel,
    verifiedAt: boundAudit?.updatedAt || null,
    verifiedDetectedModel: boundAudit?.combinedFingerprint?.detectedInfo?.display_name || boundAudit?.verdict?.detectedModel || null,
    verifiedSummary: boundAudit?.combinedFingerprint?.summary || null,
    auditRunId: boundAudit?.runId || null,
    breakdown,
    summary
  };
}

function computeDetectionDowngrade(run, segments) {
  const comb = run.combinedFingerprint;
  const v = run.verdict || {};
  let fpScore = 0;
  let fpDetail = '指纹与标称模型一致。';
  if (v.overallStatus === 'inconsistent' || v.overallStatus === 'length_downgrade' || v.overallStatus === 'mixed_downgrade') {
    fpScore = comb && !comb.sameFamily ? 76 : 62;
    fpDetail = comb?.summary || '指纹偏离标称模型。';
  } else if (v.overallStatus === 'similar') {
    fpScore = 34;
    fpDetail = comb?.summary || '指纹落入同系相近模型。';
  } else if (v.overallStatus === 'not_model') {
    fpScore = 68;
    fpDetail = comb?.summary || '输出不像自然语言模型生成。';
  }

  const switchScore = segments.length > 1 ? 18 : 0;
  const switchDetail = segments.length > 1 ? `多轮检测识别出 ${segments.length} 个不同模型阶段。` : '多轮检测指纹指向同一模型。';
  let abilityScore = 0;
  let abilityDetail = '未运行能力快检。';
  if (run.abilityResults?.length) {
    const avgPct = run.abilityResults.reduce((a, b) => a + (b.score || 0), 0) / run.abilityResults.length;
    abilityScore = Math.round(((100 - avgPct) / 100) * 20);
    abilityDetail = `能力快检平均得分 ${Math.round(avgPct)}%。`;
  }
  const speedScore = comb?.telemetryCheck?.speedStatus === 'suspicious_fast' ? 12 : 0;
  const speedDetail = comb?.telemetryCheck?.notes?.[0] || '响应速度处于常规基线附近。';

  const g = deductionToGrade(Math.min(100, fpScore + switchScore + abilityScore + speedScore));
  return {
    ...g,
    source: 'wasm_verified',
    sourceLabel: '🔬 WASM 指纹实测',
    verifiedAt: run.completedAt || run.createdAt,
    verifiedDetectedModel: comb?.detectedInfo?.display_name || v.detectedModel || null,
    verifiedSummary: comb?.summary || null,
    breakdown: [
      { id: 'fingerprint', name: 'WASM 指纹偏移', value: fpScore, max: 76, color: '#ef4444', detail: fpDetail },
      { id: 'model_switch', name: '多轮漂移 / 掺假', value: switchScore, max: 20, color: '#f97316', detail: switchDetail },
      { id: 'ability', name: '能力快检折损', value: abilityScore, max: 20, color: '#8b5cf6', detail: abilityDetail },
      { id: 'speed', name: '速度异常信号', value: speedScore, max: 12, color: '#f59e0b', detail: speedDetail }
    ],
    summary: g.deduction > 0
      ? `WASM 实测总体评分 ${g.score}/100（${g.gradeLabel}，扣 ${g.deduction} 分）：${fpDetail}`
      : `WASM 实测总体评分 100/100（正常未降智，0 扣分）：${fpDetail}`
  };
}

/**
 * Chronological turn-by-turn Bar Chart Race inside an opened project:
 * - When deductions exist, bar length = deduction points (highest downgrade surges to #1!) while showing remaining score.
 * - When all turns are 100分 full health, shows clean 100分 green progression.
 */
function buildPerPromptDowngradeRaceFrames(turns) {
  if (!Array.isArray(turns) || !turns.length) return [];
  const hasAnyDeduction = turns.some((t) => (t.deduction || 0) > 0);
  const seen = [];
  const frames = [];
  const step = Math.max(1, Math.ceil(turns.length / 16));

  for (let i = 0; i < turns.length; i++) {
    const t = turns[i];
    const shortPrompt = (t.promptExcerpt || `第 ${t.turnIndex} 次提问`).slice(0, 14);
    const ded = t.deduction ?? Math.max(0, 100 - (t.downgradeScore ?? 100));
    const sc = t.downgradeScore ?? (100 - ded);
    seen.push({
      id: `turn_${t.turnIndex}`,
      turnIndex: t.turnIndex,
      name: `#${t.turnIndex} ${shortPrompt}${shortPrompt.length >= 14 ? '…' : ''}`,
      family: `${t.downgradeShort || '正常'} · ${t.model}`,
      color: t.downgradeColor || '#10b981',
      value: hasAnyDeduction ? Math.max(2, ded) : sc,
      score: sc,
      deduction: ded,
      displayText: hasAnyDeduction
        ? (ded > 0 ? `-${ded}分 (${sc}分)` : '满血 100分')
        : `${sc}分 满血`
    });

    if ((i + 1) % step === 0 || i === turns.length - 1 || t.switchedBeforeTurn) {
      const dt = t.timestamp ? new Date(t.timestamp) : null;
      const hm = dt && !isNaN(dt.getTime())
        ? `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`
        : '';
      frames.push({
        step: frames.length + 1,
        turnIndex: t.turnIndex,
        label: `第 ${t.turnIndex} 次提问${hm ? ' · ' + hm : ''}`,
        subtitle: (t.promptExcerpt || '').slice(0, 26),
        items: [...seen].sort((a, b) => b.value - a.value || a.turnIndex - b.turnIndex).slice(0, 6)
      });
    }
  }
  return frames;
}

function buildProjectMorphMetrics(segments, turns, turnGradeSummary, downgrade, combinedFingerprint, engine) {
  const byTurnGradeRatio = (turnGradeSummary?.items || [])
    .filter((x) => x.count > 0)
    .map((x) => ({ id: x.id, name: x.name, family: `${x.pct}%`, color: x.color, value: x.count }));

  // Show turns sorted from lowest health score (most downgraded) first so issues stand out immediately!
  const byPromptTurns = [...turns]
    .sort((a, b) => (a.downgradeScore ?? 100) - (b.downgradeScore ?? 100))
    .slice(0, 7)
    .map((t) => {
      const snip = (t.promptExcerpt || `第${t.turnIndex}轮`).slice(0, 14);
      return {
        id: `turn_${t.turnIndex}`,
        name: `#${t.turnIndex} ${snip}${snip.length >= 14 ? '…' : ''}`,
        family: `${t.downgradeLabel} · ${t.model}`,
        color: t.downgradeColor || '#10b981',
        value: Math.max(1, t.downgradeScore ?? 100)
      };
    });

  const byDowngradeFactors = (downgrade?.breakdown || [])
    .filter((b) => b.value > 0)
    .map((b) => ({ id: b.id, name: b.name, family: '扣分项', color: b.color, value: b.value }));

  const byFingerprint = (combinedFingerprint?.topCandidates || []).slice(0, 6).map((c, idx) => ({
    id: c.canonicalId || c.model,
    name: c.display_name || c.model,
    family: c.family_name || '',
    color: idx === 0 ? '#2563eb' : inferModelMeta(c.model, engine).color,
    value: c.percent
  }));

  return { byTurnGradeRatio, byPromptTurns, byDowngradeFactors, byFingerprint };
}

export function runToProjectItem(run, engine) {
  const fpDialogs = (run.dialogs || []).filter((d) => d.kind === 'fingerprint');
  const abDialogs = (run.dialogs || []).filter((d) => d.kind === 'ability');
  const claimedMeta = inferModelMeta(run.claimedModel || run.referenceModel || '默认模型', engine);

  const rawGroups = [];
  const rawTurns = [];

  for (let i = 0; i < fpDialogs.length; i++) {
    const d = fpDialogs[i];
    const detModel = d.fingerprint?.detectedInfo?.display_name || d.fingerprint?.detectedModel || (d.error ? '执行异常' : '未识别');
    const detCanon = d.fingerprint?.detectedCanonical || detModel;
    const prev = rawGroups[rawGroups.length - 1];
    let switchedBeforeTurn = null;

    if (prev && prev.canon === detCanon) {
      prev.dialogs.push(d);
      prev.endTime = d.completedAt || d.createdAt;
      prev.endTurn = d.index;
    } else {
      if (prev) switchedBeforeTurn = { fromModel: prev.model, toModel: detModel, timestamp: d.createdAt };
      rawGroups.push({
        canon: detCanon,
        model: detModel,
        familyName: d.fingerprint?.detectedInfo?.family_name || inferModelMeta(detModel, engine).familyName,
        dialogs: [d],
        startTime: d.createdAt,
        endTime: d.completedAt || d.createdAt,
        startTurn: d.index,
        endTurn: d.index
      });
    }

    const st = d.fingerprint?.status || (d.error ? 'error' : 'unknown');
    const turnDed = st === 'inconsistent' ? (d.fingerprint?.sameFamily === false ? 88 : 74)
      : st === 'not_model' ? 78
        : st === 'similar' ? 38
          : st === 'consistent' ? 0 : 15;
    const tg = deductionToGrade(turnDed);

    rawTurns.push({
      turnIndex: d.index,
      segmentIndex: rawGroups.length,
      timestamp: d.createdAt,
      model: detModel,
      claimedModel: d.claimedModel,
      effort: d.effort || run.effort || 'default',
      status: st,
      statusLabel: d.fingerprint?.statusLabel || tg.gradeLabel,
      promptExcerpt: `${d.title}（${d.langName || '多语言'}${d.longContext ? ' · 长上下文' : ''}，目标 ${d.expectedCount || '-'} 整数）`,
      keyPhrases: [d.longContext ? '长上下文' : '标准探针', `标称 ${d.claimedModel || '默认'}`, `指纹 ${detModel}`],
      promptFull: d.prompt || '',
      replyExcerpt: d.fingerprint?.summary || d.error || '',
      replyFull: d.responseText || '',
      tokensDelta: Number(d.telemetry?.usage?.total_tokens || 0),
      tps: d.telemetry?.tps ?? null,
      ttftMs: d.telemetry?.ttftMs ?? null,
      switchedBeforeTurn,
      downgradeScore: tg.score,
      deduction: tg.deduction,
      downgradeGrade: tg.grade,
      downgradeLabel: tg.gradeLabel,
      downgradeShort: tg.shortLabel,
      downgradeColor: tg.color,
      downgradeReasons: tg.deduction > 0 ? [`${d.fingerprint?.statusLabel || tg.gradeLabel} (-${tg.deduction})`, `指纹首选 ${detModel}`] : [`未扣分 · 指纹一致命中 ${detModel}`]
    });
  }

  const sumDed = rawTurns.reduce((a, t) => a + (t.deduction || 0), 0);
  rawTurns.forEach((t) => {
    t.downgradeSharePct = sumDed > 0 ? Math.round(((t.deduction || 0) / sumDed) * 1000) / 10 : 0;
  });
  const turnGradeSummary = buildTurnGradeRatio(rawTurns);

  const totalCount = Math.max(1, fpDialogs.length);
  const segments = rawGroups.map((g, idx) => {
    const meta = inferModelMeta(g.model, engine);
    const firstFp = g.dialogs[0]?.fingerprint;
    const anyInconsistent = g.dialogs.some((d) => d.fingerprint?.status === 'inconsistent' || d.fingerprint?.status === 'not_model');
    const allConsistent = g.dialogs.every((d) => d.fingerprint?.status === 'consistent');
    const status = anyInconsistent ? 'inconsistent' : allConsistent ? 'consistent' : (firstFp?.status || 'unreferenced');
    const segGrade = deductionToGrade(status === 'inconsistent' ? 82 : status === 'similar' ? 38 : 0);
    let switchInfo = null;
    if (idx > 0) switchInfo = compareSwitchDirection(inferModelMeta(rawGroups[idx - 1].model, engine), meta);

    return {
      id: `${run.id}_seg_${idx + 1}`,
      segmentIndex: idx + 1,
      title: rawGroups.length > 1 ? `子项 #${idx + 1} · ${g.model}` : `全程 · ${g.model}`,
      claimedModel: run.claimedModel || '默认',
      detectedModel: g.model,
      family: meta.family,
      familyName: g.familyName || meta.familyName,
      color: status === 'inconsistent' ? '#ef4444' : meta.color,
      effort: run.effort || 'default',
      startTime: g.startTime,
      endTime: g.endTime,
      startTurn: g.startTurn,
      endTurn: g.endTurn,
      turnCount: g.dialogs.length,
      sharePct: Math.round((g.dialogs.length / totalCount) * 1000) / 10,
      tokens: g.dialogs.reduce((s, d) => s + Number(d.telemetry?.usage?.total_tokens || 0), 0),
      status,
      statusLabel: firstFp?.statusLabel || segGrade.gradeLabel,
      downgradeScore: segGrade.score,
      downgradeLabel: segGrade.gradeLabel,
      switchFromPrev: switchInfo,
      summary: firstFp?.summary || '',
      reasons: firstFp?.reasons || [],
      topCandidates: firstFp?.topCandidates || []
    };
  });

  const downgrade = computeDetectionDowngrade(run, segments);
  const raceFrames = buildPerPromptDowngradeRaceFrames(rawTurns);

  return {
    id: `proj_run_${run.id}`,
    rawId: run.id,
    kind: 'detection',
    source: run.source,
    workspaceName: '🔬 指纹检测记录',
    projectName: run.source === 'codex' ? 'Codex 降智检测' : run.source === 'api' ? 'API 中转检测' : '手动指纹检测',
    title: run.label || `检测任务 (${run.claimedModel || '默认'})`,
    startedAt: run.createdAt,
    updatedAt: run.completedAt || run.createdAt,
    claimedModel: run.claimedModel || '默认',
    claimedFamily: claimedMeta.familyName,
    primaryModel: run.combinedFingerprint?.detectedInfo?.display_name || segments[segments.length - 1]?.detectedModel || run.claimedModel || '未知',
    primaryFamily: run.combinedFingerprint?.detectedInfo?.family_name || segments[segments.length - 1]?.familyName || claimedMeta.familyName,
    effort: run.effort || 'default',
    status: run.verdict?.overallStatus || 'unreferenced',
    statusLabel: `${downgrade.gradeLabel} (${downgrade.score}分)`,
    downgradeLevel: downgrade.risk,
    downgrade,
    turnGradeSummary,
    isSplit: segments.length > 1,
    segmentCount: segments.length,
    totalTurns: fpDialogs.length + abDialogs.length,
    totalTokens: segments.reduce((s, seg) => s + seg.tokens, 0),
    findings: run.verdict?.findings || [],
    combinedFingerprint: run.combinedFingerprint || null,
    abilityResults: run.abilityResults || [],
    segments,
    turns: rawTurns,
    morphMetrics: buildProjectMorphMetrics(segments, rawTurns, turnGradeSummary, downgrade, run.combinedFingerprint, engine),
    raceUnit: '分',
    raceTitle: '逐次提示词对话 · 智力评分赛跑',
    raceFrames
  };
}

export function sessionToProjectItem(s, engine, boundAudit = null) {
  const rawSegs = s.segments || [];
  const findings = [];

  const segments = rawSegs.map((seg, idx) => {
    const meta = inferModelMeta(seg.model, engine);
    let switchInfo = null;
    let status = 'consistent';
    let segPenalty = 0;

    if (idx > 0) {
      const prevMeta = inferModelMeta(rawSegs[idx - 1].model, engine);
      switchInfo = compareSwitchDirection(prevMeta, meta);
      segPenalty += switchInfo.penalty || 0;
      if (switchInfo.risk === 'high') status = 'inconsistent';
      else if (switchInfo.risk === 'medium') status = 'similar';
      findings.push(`子项 #${idx} → #${idx + 1}：${switchInfo.note}`);
    }

    segPenalty += Math.min(20, (seg.frictionTurns || 0) * 8 + Math.min(8, (seg.toolErrors || 0) * 2));
    if ((seg.maxContextTokens || 0) >= 140000) segPenalty += 12;
    else if ((seg.maxContextTokens || 0) >= 80000) segPenalty += 6;
    if ((seg.outputTokens || 0) > 600 && (seg.reasoningTokens || 0) === 0 && /5\.4|6\.|opus|o3|o4|neon/i.test(seg.model || '')) {
      segPenalty += 12;
    }

    const segGrade = deductionToGrade(segPenalty);
    if (status === 'consistent' && segGrade.score < 55) status = 'similar';

    const segColor = segGrade.score < 55 || status === 'inconsistent'
      ? segGrade.color
      : (rawSegs.length > 1 && idx > 0 && meta.color === inferModelMeta(rawSegs[idx - 1].model, engine).color)
        ? DISTINCT_MODEL_PALETTE[(idx + 2) % DISTINCT_MODEL_PALETTE.length]
        : meta.color;

    const note = switchInfo
      ? `${switchInfo.note}（第 ${seg.startTurn}–${seg.endTurn} 次提问，占比 ${seg.sharePct}%，本段评分 ${segGrade.score}/100）。`
      : `第 ${seg.startTurn}–${seg.endTurn} 次提问（占比 ${seg.sharePct}%），模型「${seg.model}」${seg.effort ? ` (${seg.effort})` : ''}，本段评分 ${segGrade.score}/100（${segGrade.gradeLabel}）。`;

    return {
      id: `codex_${s.id}_seg_${idx + 1}`,
      segmentIndex: idx + 1,
      title: rawSegs.length > 1 ? `子项 #${idx + 1} · ${seg.model}` : `全程 · ${seg.model}`,
      claimedModel: seg.model,
      detectedModel: seg.model,
      family: meta.family,
      familyName: meta.familyName,
      color: segColor,
      effort: seg.effort || 'default',
      startTime: seg.startTime,
      endTime: seg.endTime,
      durationMs: seg.durationMs || 0,
      startTurn: seg.startTurn,
      endTurn: seg.endTurn,
      turnCount: Math.max(1, seg.userTurns || 1),
      sharePct: seg.sharePct,
      tokens: seg.tokens || 0,
      outputTokens: seg.outputTokens || 0,
      reasoningTokens: seg.reasoningTokens || 0,
      frictionTurns: seg.frictionTurns || 0,
      toolErrors: seg.toolErrors || 0,
      status,
      statusLabel: switchInfo ? switchInfo.badge : segGrade.gradeLabel,
      downgradeScore: segGrade.score,
      downgradeLabel: segGrade.gradeLabel,
      switchFromPrev: switchInfo,
      summary: note,
      keyPhrases: seg.keyPhrases || []
    };
  });

  const { turns: enrichedTurns, turnGradeSummary } = enrichCodexTurnsWithDowngrade(s.turns || [], segments, boundAudit, engine);
  const downgrade = computeCodexProjectDowngrade(s, segments, enrichedTurns, boundAudit);

  // Sync per-segment score with enriched turns average (take lower health score = stricter)
  segments.forEach((seg) => {
    const segTurns = enrichedTurns.filter((t) => t.segmentIndex === seg.segmentIndex);
    if (segTurns.length) {
      const avg = Math.round(segTurns.reduce((a, t) => a + (t.downgradeScore ?? 100), 0) / segTurns.length);
      const minHealth = Math.min(seg.downgradeScore ?? 100, avg);
      const sg = deductionToGrade(100 - minHealth);
      seg.downgradeScore = sg.score;
      seg.downgradeLabel = sg.gradeLabel;
    }
  });

  if (segments.length > 1) {
    findings.unshift(`项目中途发生 ${segments.length - 1} 次模型切换，已拆分为 ${segments.length} 个子项（${segments.map((x) => x.detectedModel).join(' → ')}）。`);
  }
  findings.unshift(downgrade.summary);

  const primaryMeta = inferModelMeta(s.primaryModel || segments[0]?.detectedModel, engine);
  const overallStatus = downgrade.grade === 'severe' || downgrade.grade === 'moderate'
    ? (segments.length > 1 ? 'mixed_downgrade' : 'inconsistent')
    : downgrade.grade === 'mild'
      ? 'similar'
      : 'consistent';

  const vendorId = s.vendor || 'codex';
  const VENDOR_DISPLAY = {
    codex: { name: 'Codex', badge: 'Codex', prefix: 'proj_codex_' },
    antigravity: { name: 'Antigravity', badge: 'AGY', prefix: 'proj_agy_' },
    claude_code: { name: 'Claude Code', badge: 'Claude', prefix: 'proj_claude_' },
    cursor: { name: 'Cursor', badge: 'Cursor', prefix: 'proj_cursor_' },
    gemini_cli: { name: 'Gemini CLI', badge: 'Gemini', prefix: 'proj_gemini_' },
    cline: { name: 'Cline / Roo', badge: 'Cline', prefix: 'proj_cline_' }
  };
  const vMeta = VENDOR_DISPLAY[vendorId] || { name: vendorId, badge: vendorId, prefix: `proj_${vendorId}_` };
  return {
    id: `${vMeta.prefix}${s.id}`,
    rawId: s.id,
    vendor: vendorId,
    vendorName: vMeta.name,
    vendorBadge: vMeta.badge,
    codexSessionId: vendorId === 'codex' ? s.sessionId : null,
    sessionId: s.sessionId,
    kind: `${vendorId}_session`,
    source: `${vendorId}_history`,
    workspaceName: s.workspaceName || vMeta.name,
    projectName: s.workspaceName || vMeta.name,
    cwd: s.cwd || '',
    title: s.title,
    titleSource: s.titleSource,
    startedAt: s.startedAt,
    updatedAt: s.updatedAt,
    recencyAtMs: s.recencyAtMs || Date.parse(s.updatedAt || s.startedAt) || 0,
    isPinned: Boolean(s.isPinned),
    claimedModel: segments[0]?.claimedModel || s.primaryModel || '未记录',
    claimedFamily: primaryMeta.familyName,
    primaryModel: s.primaryModel || segments[segments.length - 1]?.detectedModel || '未记录',
    primaryFamily: primaryMeta.familyName,
    effort: s.effortsUsed?.[0] || 'default',
    status: overallStatus,
    statusLabel: `${downgrade.gradeLabel} (${downgrade.score}分)`,
    downgradeLevel: downgrade.risk,
    downgrade,
    turnGradeSummary,
    boundAudit: boundAudit || null,
    isSplit: segments.length > 1,
    segmentCount: segments.length,
    totalTurns: Math.max(1, enrichedTurns.length || s.userTurns || 1),
    totalTokens: (s.usage?.inputTokens || 0) + (s.usage?.outputTokens || 0),
    maxContextTokens: s.maxContextTokens || 0,
    hasFingerprintSequence: s.hasFingerprintSequence,
    findings,
    segments,
    turns: enrichedTurns,
    morphMetrics: buildProjectMorphMetrics(segments, enrichedTurns, turnGradeSummary, downgrade, boundAudit?.combinedFingerprint || null, engine),
    raceUnit: '分',
    raceTitle: '逐次对话 · 降智程度赛跑',
    raceFrames: buildPerPromptDowngradeRaceFrames(enrichedTurns)
  };
}

export function computeTokenStats(projects = [], nowMs = Date.now()) {
  const toLocalDateKey = (ms) => {
    const d = new Date(ms);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };

  // Monday 00:00:00 local time for a given timestamp
  const toWeekStartMs = (ms) => {
    const d = new Date(ms);
    d.setHours(0, 0, 0, 0);
    const dow = (d.getDay() + 6) % 7; // Mon=0 .. Sun=6
    d.setDate(d.getDate() - dow);
    return d.getTime();
  };

  const todayStart = new Date(nowMs);
  todayStart.setHours(0, 0, 0, 0);
  const todayStartMs = todayStart.getTime();
  const todayKey = toLocalDateKey(todayStartMs);
  const yesterdayKey = toLocalDateKey(todayStartMs - 86400000);
  const thisWeekMs = toWeekStartMs(nowMs);
  const lastWeekMs = thisWeekMs - 7 * 86400000;

  const dayMap = new Map();
  const weekMap = new Map();

  const addBucket = (map, key, tokens, turns, projId) => {
    let b = map.get(key);
    if (!b) {
      b = { tokens: 0, turns: 0, projectIds: new Set() };
      map.set(key, b);
    }
    b.tokens += tokens;
    b.turns += turns;
    if (projId) b.projectIds.add(projId);
  };

  let totalTokens = 0;
  let totalTurns = 0;

  for (const p of projects) {
    const pTokens = Math.max(0, Number(p.totalTokens || 0));
    const turns = Array.isArray(p.turns) ? p.turns : [];
    let turnTokenSum = 0;
    let countedTurns = 0;

    for (const t of turns) {
      const tok = Math.max(0, Number(t.tokensDelta || 0));
      const ms = Date.parse(t.timestamp || p.updatedAt || p.startedAt || '');
      const validMs = Number.isFinite(ms) ? ms : nowMs;
      turnTokenSum += tok;
      countedTurns += 1;
      if (tok > 0 || countedTurns > 0) {
        addBucket(dayMap, toLocalDateKey(validMs), tok, 1, p.id);
        addBucket(weekMap, toWeekStartMs(validMs), tok, 1, p.id);
      }
    }

    // Attribute any residual project tokens (e.g. metadata-only sessions without turn logs) to updatedAt
    const residual = Math.max(0, pTokens - turnTokenSum);
    if (residual > 0) {
      const fallbackMs = Number(p.recencyAtMs || Date.parse(p.updatedAt || p.startedAt || '')) || nowMs;
      const fallbackTurns = turns.length === 0 ? Math.max(1, Number(p.totalTurns || 0)) : 0;
      addBucket(dayMap, toLocalDateKey(fallbackMs), residual, fallbackTurns, p.id);
      addBucket(weekMap, toWeekStartMs(fallbackMs), residual, fallbackTurns, p.id);
    }

    totalTokens += Math.max(pTokens, turnTokenSum);
    totalTurns += Math.max(countedTurns, Number(p.totalTurns || 0));
  }

  // Continuous 14-day daily series (oldest -> today)
  const daily = [];
  for (let i = 13; i >= 0; i--) {
    const ms = todayStartMs - i * 86400000;
    const d = new Date(ms);
    const key = toLocalDateKey(ms);
    const b = dayMap.get(key);
    daily.push({
      key,
      label: i === 0 ? '今日' : `${d.getMonth() + 1}/${d.getDate()}`,
      fullLabel: key,
      isCurrent: i === 0,
      tokens: b ? Math.round(b.tokens) : 0,
      turns: b ? b.turns : 0,
      projectsCount: b ? b.projectIds.size : 0
    });
  }

  // Continuous 8-week weekly series (Mon-Sun, oldest -> current week)
  const weekly = [];
  for (let i = 7; i >= 0; i--) {
    const wsMs = thisWeekMs - i * 7 * 86400000;
    const weMs = wsMs + 6 * 86400000;
    const d0 = new Date(wsMs);
    const d1 = new Date(weMs);
    const b = weekMap.get(wsMs);
    const range = `${d0.getMonth() + 1}/${d0.getDate()}-${d1.getMonth() + 1}/${d1.getDate()}`;
    weekly.push({
      key: toLocalDateKey(wsMs),
      label: i === 0 ? '本周' : i === 1 ? '上周' : `${d0.getMonth() + 1}/${d0.getDate()}`,
      fullLabel: `${range}${i === 0 ? ' (本周)' : ''}`,
      isCurrent: i === 0,
      tokens: b ? Math.round(b.tokens) : 0,
      turns: b ? b.turns : 0,
      projectsCount: b ? b.projectIds.size : 0
    });
  }

  const todayBucket = dayMap.get(todayKey);
  const yesterdayBucket = dayMap.get(yesterdayKey);
  const thisWeekBucket = weekMap.get(thisWeekMs);
  const lastWeekBucket = weekMap.get(lastWeekMs);

  return {
    totalTokens: Math.round(totalTokens),
    totalTurns,
    projectCount: projects.length,
    avgTokensPerProject: projects.length ? Math.round(totalTokens / projects.length) : 0,
    todayTokens: todayBucket ? Math.round(todayBucket.tokens) : 0,
    todayTurns: todayBucket ? todayBucket.turns : 0,
    yesterdayTokens: yesterdayBucket ? Math.round(yesterdayBucket.tokens) : 0,
    thisWeekTokens: thisWeekBucket ? Math.round(thisWeekBucket.tokens) : 0,
    thisWeekTurns: thisWeekBucket ? thisWeekBucket.turns : 0,
    lastWeekTokens: lastWeekBucket ? Math.round(lastWeekBucket.tokens) : 0,
    daily,
    weekly
  };
}

export function buildPortfolioVisualData(projects, engine) {
  const byProjectDowngrade = projects
    .map((p) => ({
      id: p.id,
      name: p.title.length > 20 ? `${p.title.slice(0, 19)}…` : p.title,
      fullTitle: p.title,
      family: `${p.workspaceName} · ${p.primaryModel}`,
      color: p.downgrade?.color || '#10b981',
      value: Math.max(1, p.downgrade?.score ?? 100),
      rawScore: p.downgrade?.score ?? 100,
      gradeLabel: p.downgrade?.gradeLabel || '正常未降智'
    }))
    .sort((a, b) => a.rawScore - b.rawScore)
    .slice(0, 8);

  const byGrade = {
    normal: { id: 'normal', name: '正常未降智 (80-100分)', value: 0, color: '#10b981' },
    mild: { id: 'mild', name: '轻度降智 (55-79分)', value: 0, color: '#f59e0b' },
    moderate: { id: 'moderate', name: '中度降智 (30-54分)', value: 0, color: '#f97316' },
    severe: { id: 'severe', name: '重度降智 (0-29分)', value: 0, color: '#ef4444' }
  };

  const byModel = new Map();
  for (const p of projects) {
    const gKey = p.downgrade?.grade || 'normal';
    if (byGrade[gKey]) byGrade[gKey].value += 1;
    for (const seg of p.segments || []) {
      const key = seg.detectedModel || '未知模型';
      const meta = inferModelMeta(key, engine);
      if (!byModel.has(key)) byModel.set(key, { id: key, name: key, family: seg.familyName || meta.familyName, color: meta.color, value: 0 });
      byModel.get(key).value += Math.max(1, seg.turnCount || 1);
    }
  }

  const sortedChrono = [...projects].sort((a, b) => (Date.parse(a.startedAt || a.updatedAt) || 0) - (Date.parse(b.startedAt || b.updatedAt) || 0));
  const raceFrames = [];
  const seen = [];
  const step = Math.max(1, Math.ceil(sortedChrono.length / 20));
  for (let i = 0; i < sortedChrono.length; i++) {
    const p = sortedChrono[i];
    seen.push({
      id: p.id,
      name: p.title.length > 18 ? `${p.title.slice(0, 17)}…` : p.title,
      family: `${p.downgrade?.shortLabel || '正常'} · ${p.primaryModel}`,
      color: p.downgrade?.color || '#10b981',
      value: Math.max(1, p.downgrade?.score ?? 100)
    });
    if ((i + 1) % step === 0 || i === sortedChrono.length - 1) {
      const d = p.startedAt ? new Date(p.startedAt) : null;
      const dateLabel = d && !isNaN(d.getTime())
        ? `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
        : `项目 #${i + 1}`;
      raceFrames.push({
        step: raceFrames.length + 1,
        label: dateLabel,
        subtitle: `新增项目：${p.title.slice(0, 22)}`,
        items: [...seen].sort((a, b) => a.value - b.value).slice(0, 7)
      });
    }
  }

  return {
    morphByProjectDowngrade: byProjectDowngrade,
    morphByHealth: Object.values(byGrade).filter((x) => x.value > 0),
    morphByModel: [...byModel.values()].sort((a, b) => b.value - a.value).slice(0, 8),
    raceFrames
  };
}

export async function getUnifiedProjects({ vendor = 'codex', scope = 'all', splitOnly = false, downgradedOnly = false, query = '', customCodexDir = '', customDir = '' } = {}) {
  const engine = await getEngine();
  const activeVendor = vendor === 'antigravity' ? 'antigravity' : 'codex';
  const dirOverride = customDir || customCodexDir || '';

  let projects = [];
  let sourceDir = '';

  if (activeVendor === 'antigravity') {
    const agyRes = await listAntigravitySessions({ customDir: dirOverride, limit: 120 }).catch(() => ({ antigravityHome: '', totalFiles: 0, sessions: [] }));
    sourceDir = agyRes.antigravityHome;
    projects = (agyRes.sessions || []).map((s) => sessionToProjectItem(s, engine, null));
  } else {
    const [runs, codexRes, audits] = await Promise.all([
      listRuns(),
      listCodexSessions({ customDir: dirOverride, limit: 120 }).catch(() => ({ sessionsDir: '', totalFiles: 0, sessions: [] })),
      listProjectAudits()
    ]);
    sourceDir = codexRes.sessionsDir;
    const standaloneRuns = runs.filter((r) => !r.boundSessionId);
    projects = [
      ...(codexRes.sessions || []).map((s) => sessionToProjectItem(s, engine, audits[s.sessionId] || null)),
      ...standaloneRuns.map((r) => runToProjectItem(r, engine))
    ];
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
  else if (scope === 'codex_session') projects = projects.filter((p) => p.kind === 'codex_session');
  if (splitOnly) projects = projects.filter((p) => p.isSplit);
  if (downgradedOnly) projects = projects.filter((p) => (p.downgrade?.score ?? 100) < 80);

  const q = String(query || '').trim().toLowerCase();
  if (q) {
    projects = projects.filter((p) => {
      const hay = [
        p.title, p.workspaceName, p.claimedModel, p.primaryModel, p.primaryFamily, p.downgrade?.gradeLabel,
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

  return {
    vendor: activeVendor,
    stats: summaryStats,
    codexSessionsDir: sourceDir,
    workspaces: [...workspaceMap.values()],
    projects,
    visual
  };
}

export async function getProjectFullDetail(projectId) {
  const engine = await getEngine();
  if (projectId.startsWith('proj_codex_')) {
    const rawId = projectId.slice('proj_codex_'.length);
    const [detail, audits] = await Promise.all([getCodexSessionDetail(rawId), listProjectAudits()]);
    return sessionToProjectItem(detail, engine, audits[detail.sessionId] || null);
  }
  if (projectId.startsWith('proj_agy_')) {
    const rawId = projectId.slice('proj_agy_'.length);
    const detail = await getAntigravitySessionDetail(rawId);
    return sessionToProjectItem(detail, engine, null);
  }
  if (projectId.startsWith('proj_run_')) {
    const rawId = projectId.slice('proj_run_'.length);
    const run = await getRunById(rawId);
    if (!run) return null;
    return runToProjectItem(run, engine);
  }
  return null;
}
