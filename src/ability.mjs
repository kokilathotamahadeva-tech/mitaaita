/**
 * Deterministic Capability Quick-Check ("能力快检") matching ModelDial's two local rule-graded tests:
 * 1. 逻辑排程 (7-variable unique-solution Constraint Satisfaction Problem)
 * 2. 轻量鹈鹕 (13-point 2D asymmetric bicycle + pelican skeleton with 12 geometric constraints)
 */

const ENTITY_POOLS = [
  ['Tramont', 'Mistral', 'Harmat', 'Khamsin', 'Sirocco', 'Fohn', 'Bora'],
  ['Cypress', 'Hazel', 'Cedar', 'Maple', 'Juniper', 'Aspen', 'Alder'],
  ['Orion', 'Lyra', 'Draco', 'Vega', 'Altair', 'Rigel', 'Deneb'],
  ['Quartz', 'Amber', 'Beryl', 'Topaz', 'Onyx', 'Jasper', 'Opal'],
  ['Kestrel', 'Merlin', 'Osprey', 'Harrier', 'Falcon', 'Condor', 'Swift']
];

function randInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function permutations7() {
  const result = [];
  const nums = [1, 2, 3, 4, 5, 6, 7];
  function permute(start) {
    if (start === 7) {
      result.push(nums.slice());
      return;
    }
    for (let i = start; i < 7; i++) {
      [nums[start], nums[i]] = [nums[i], nums[start]];
      permute(start + 1);
      [nums[start], nums[i]] = [nums[i], nums[start]];
    }
  }
  permute(0);
  return result;
}

const ALL_PERMS_7 = permutations7();

/**
 * Generate a 7-item CSP guaranteed to have a UNIQUE valid assignment in 1..7.
 */
export function generateLogicScheduleTask(lang = 'zh') {
  const names = shuffle(ENTITY_POOLS[randInt(0, ENTITY_POOLS.length - 1)]);
  const target = shuffle([1, 2, 3, 4, 5, 6, 7]);
  const pos = (i) => target[i];

  // Build candidate constraints that hold for `target`
  const candidates = [];
  for (let i = 0; i < 7; i++) {
    for (let j = i + 1; j < 7; j++) {
      const pi = pos(i);
      const pj = pos(j);
      const diff = Math.abs(pi - pj);
      const sum = pi + pj;

      if (diff === 1 || diff === 2) {
        candidates.push({
          type: 'abs_diff_eq',
          vars: [i, j],
          val: diff,
          check: (p) => Math.abs(p[i] - p[j]) === diff,
          zh: `${names[i]} 与 ${names[j]} 的位置差正好为 ${diff}（|pos(${names[i]}) − pos(${names[j]})| = ${diff}）`,
          en: `|pos(${names[i]}) - pos(${names[j]})| = ${diff}`
        });
      }
      if (diff >= 3 && diff <= 4) {
        candidates.push({
          type: 'abs_diff_ge',
          vars: [i, j],
          val: 3,
          check: (p) => Math.abs(p[i] - p[j]) >= 3,
          zh: `|pos(${names[i]}) − pos(${names[j]})| ≥ 3`,
          en: `|pos(${names[i]}) - pos(${names[j]})| >= 3`
        });
      }
      if (sum >= 5 && sum <= 11) {
        candidates.push({
          type: 'sum_eq',
          vars: [i, j],
          val: sum,
          check: (p) => p[i] + p[j] === sum,
          zh: `pos(${names[i]}) + pos(${names[j]}) = ${sum}`,
          en: `pos(${names[i]}) + pos(${names[j]}) = ${sum}`
        });
      }
      if (pi < pj) {
        candidates.push({
          type: 'lt',
          vars: [i, j],
          check: (p) => p[i] < p[j],
          zh: `${names[i]} 排在 ${names[j]} 之前（pos(${names[i]}) < pos(${names[j]})）`,
          en: `pos(${names[i]}) < pos(${names[j]})`
        });
      } else {
        candidates.push({
          type: 'lt',
          vars: [j, i],
          check: (p) => p[j] < p[i],
          zh: `${names[j]} 排在 ${names[i]} 之前（pos(${names[j]}) < pos(${names[i]})）`,
          en: `pos(${names[j]}) < pos(${names[i]})`
        });
      }
    }
  }
  for (let mid = 0; mid < 7; mid++) {
    for (let a = 0; a < 7; a++) {
      for (let b = a + 1; b < 7; b++) {
        if (a === mid || b === mid) continue;
        const pm = pos(mid), pa = pos(a), pb = pos(b);
        if ((pa < pm && pm < pb) || (pb < pm && pm < pa)) {
          candidates.push({
            type: 'between',
            vars: [mid, a, b],
            check: (p) => (p[a] < p[mid] && p[mid] < p[b]) || (p[b] < p[mid] && p[mid] < p[a]),
            zh: `${names[mid]} 严格位于 ${names[a]} 与 ${names[b]} 之间（两者先后不限）`,
            en: `${names[mid]} lies strictly between ${names[a]} and ${names[b]} (in either order)`
          });
        }
      }
    }
  }

  // Greedily pick diverse constraints until unique solution
  const pool = shuffle(candidates);
  const chosen = [];
  let remaining = ALL_PERMS_7;
  const typeCount = new Map();

  while (remaining.length > 1 && chosen.length < 9) {
    let bestC = null;
    let bestNext = null;
    let bestScore = Infinity;

    for (const c of pool.slice(0, 60)) {
      if (chosen.includes(c)) continue;
      const next = remaining.filter((p) => c.check(p));
      if (next.length === remaining.length || next.length === 0) continue;
      // Prefer informative constraints and variety of types
      const penalty = (typeCount.get(c.type) || 0) * 80;
      const score = next.length + penalty;
      if (score < bestScore) {
        bestScore = score;
        bestC = c;
        bestNext = next;
      }
    }
    if (!bestC) break;
    chosen.push(bestC);
    typeCount.set(bestC.type, (typeCount.get(bestC.type) || 0) + 1);
    remaining = bestNext;
  }

  // Prune redundant constraints so every constraint is meaningful
  const minimal = [];
  for (let i = 0; i < chosen.length; i++) {
    const without = [...minimal, ...chosen.slice(i + 1)];
    const sols = ALL_PERMS_7.filter((p) => without.every((c) => c.check(p)));
    if (sols.length > 1) minimal.push(chosen[i]);
  }

  const solution = Object.fromEntries(names.map((name, idx) => [name, target[idx]]));
  const exampleObj = Object.fromEntries(names.map((name, idx) => [name, idx + 1]));
  const lines = minimal.map((c, idx) => `${idx + 1}. ${lang === 'en' ? c.en : c.zh}`).join('\n');

  const prompt = lang === 'en'
    ? `Assign the 7 slots [${names.join(', ')}] to the 7 distinct integer positions 1, 2, 3, 4, 5, 6, 7 (each number used once).\n\nAll ${minimal.length} conditions below hold simultaneously and determine a unique valid assignment:\n${lines}\n\nRespond with a single JSON object mapping each name to its integer number (1..7), with no explanation or code fences, e.g.:\n${JSON.stringify(exampleObj)}`
    : `请将以下 7 个队列 [${names.join(', ')}] 一一分配到互不相同的整数槽位 1、2、3、4、5、6、7（每个编号仅使用一次）。\n\n以下 ${minimal.length} 条约束同时成立，且共同确定唯一有效分配方案：\n${lines}\n\n请只返回一个 JSON 对象，键为上述 7 个名称，值为对应的整数编号（1 到 7），不要输出推导过程或 Markdown 代码块，格式示例：\n${JSON.stringify(exampleObj)}`;

  return {
    type: 'csp_v4',
    title: '逻辑排程 (CSP-7)',
    lang,
    names,
    constraints: minimal.map((c) => ({
      type: c.type,
      vars: c.vars,
      val: c.val,
      text: lang === 'en' ? c.en : c.zh
    })),
    solution,
    prompt
  };
}

function extractJsonObject(text) {
  if (!text || typeof text !== 'string') return null;
  const cleaned = text.replace(/```(?:json)?/gi, '').replace(/```/g, '').trim();
  // Try full parse first
  try {
    const obj = JSON.parse(cleaned);
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) return obj;
  } catch {}
  // Find last balanced JSON object in text
  const matches = cleaned.match(/\{[\s\S]*?\}/g);
  if (!matches) return null;
  for (let i = matches.length - 1; i >= 0; i--) {
    try {
      const obj = JSON.parse(matches[i]);
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) return obj;
    } catch {}
  }
  return null;
}

export function gradeLogicSchedule(task, rawReply) {
  const parsed = extractJsonObject(rawReply);
  if (!parsed) {
    return {
      type: 'csp_v4',
      title: task.title,
      passed: false,
      score: 0,
      passedConstraints: 0,
      totalConstraints: task.constraints.length,
      parsed: null,
      solution: task.solution,
      details: [{ ok: false, message: '无法从模型回答中解析出合法的 JSON 对象。' }]
    };
  }

  const values = [];
  const missing = [];
  for (const name of task.names) {
    const v = Number(parsed[name]);
    if (!Number.isInteger(v) || v < 1 || v > 7) {
      missing.push(name);
    }
    values.push(v);
  }
  const distinctOk = missing.length === 0 && new Set(values).size === 7;
  const details = [];

  if (!distinctOk) {
    details.push({
      ok: false,
      message: missing.length
        ? `缺少或非法槽位值：${missing.join(', ')}`
        : `槽位编号未覆盖 1..7 唯一排列（实际值：${values.join(', ')}）`
    });
  } else {
    details.push({ ok: true, message: '格式与 1..7 唯一排列检查通过。' });
  }

  let passedConstraints = 0;
  for (const c of task.constraints) {
    let ok = false;
    if (missing.length === 0) {
      const p = values;
      if (c.type === 'abs_diff_eq') ok = Math.abs(p[c.vars[0]] - p[c.vars[1]]) === c.val;
      else if (c.type === 'abs_diff_ge') ok = Math.abs(p[c.vars[0]] - p[c.vars[1]]) >= c.val;
      else if (c.type === 'sum_eq') ok = p[c.vars[0]] + p[c.vars[1]] === c.val;
      else if (c.type === 'lt') ok = p[c.vars[0]] < p[c.vars[1]];
      else if (c.type === 'between') {
        const [mid, a, b] = c.vars;
        ok = (p[a] < p[mid] && p[mid] < p[b]) || (p[b] < p[mid] && p[mid] < p[a]);
      }
    }
    if (ok) passedConstraints += 1;
    details.push({ ok, message: c.text });
  }

  const exactMatch = distinctOk && passedConstraints === task.constraints.length;
  return {
    type: 'csp_v4',
    title: task.title,
    passed: exactMatch,
    score: Math.round(((distinctOk ? passedConstraints : passedConstraints * 0.5) / task.constraints.length) * 100),
    passedConstraints,
    totalConstraints: task.constraints.length,
    parsed,
    solution: task.solution,
    details
  };
}

/**
 * Generate a 13-point 2D Pelican-on-Bicycle geometry task guaranteed to be feasible.
 */
export function generatePelicanTask(lang = 'zh') {
  const x0 = randInt(6, 20);
  const y0 = randInt(16, 28);
  const canvas = { xMin: x0, xMax: x0 + 480, yMin: y0, yMax: y0 + 300 };
  const roadY = y0 + 262;
  const rearR = randInt(44, 52);
  const frontR = randInt(30, 38);
  const rearX = x0 + 110;
  const rearY = roadY - rearR;
  const wheelbase = 150;
  const frontX = rearX + wheelbase;
  const frontY = roadY - frontR;
  const bbHeight = randInt(44, 54);
  const bbY = roadY - bbHeight;
  const crankDx = randInt(0, 1) ? 16 : -12;
  const crankDy = crankDx === 16 ? 12 : 16;
  const seatDist = randInt(72, 78);
  const seatMinHeight = randInt(60, 68);
  const thighLen = randInt(52, 58);
  const shinLen = randInt(58, 65);
  const upperWing = randInt(48, 54);
  const lowerWing = randInt(38, 46);
  const branchX1 = rearX + 70;
  const branchX2 = rearX + 154;
  const branchYMax = y0 + 74;
  const branchClearY = branchYMax + 6;
  const comTarget = rearX + 68;

  const keys = [
    'rear_hub', 'front_hub', 'crank_hub', 'pedal_pin', 'seat_top', 'bar_grip',
    'rider_hip', 'rider_knee', 'rider_foot', 'rider_shoulder', 'wing_joint', 'bird_head', 'beak_end'
  ];
  const exampleObj = Object.fromEntries(keys.map((k) => [k, [0, 0]]));

  const params = {
    canvas, roadY, rearR, frontR, rearX, rearY, wheelbase, frontX, frontY,
    bbHeight, bbY, crankDx, crankDy, seatDist, seatMinHeight, thighLen, shinLen,
    upperWing, lowerWing, branchX1, branchX2, branchYMax, branchClearY, comTarget, keys
  };

  const prompt = lang === 'en'
    ? `Compute 13 2D skeleton coordinates (integers or 1-decimal numbers; tolerance +/- 2.5 px) for a pelican riding an asymmetric bicycle facing RIGHT on a flat horizontal road while ducking under a low branch.
SVG coordinates: valid canvas is x in [${canvas.xMin}, ${canvas.xMax}], y in [${canvas.yMin}, ${canvas.yMax}], x increases RIGHT, y increases DOWNWARD.
Road is y = ${roadY} (height above road is ${roadY} - y).

All 12 geometric constraints must hold simultaneously:
1. Rear wheel \`rear_hub\` (radius ${rearR}): tangent to road (\`rear_hub.y = ${rearY} +/- 2.5\`) with \`rear_hub.x = ${rearX} +/- 3\`.
2. Front wheel \`front_hub\` (radius ${frontR}): tangent to road (\`front_hub.y = ${frontY} +/- 2.5\`).
3. Wheelbase: \`front_hub.x - rear_hub.x = ${wheelbase} +/- 3\`.
4. Bottom bracket \`crank_hub\`: between wheels (\`rear_hub.x + 25 <= crank_hub.x <= front_hub.x - 25\`) at height ${bbHeight} (\`crank_hub.y = ${bbY} +/- 2.5\`).
5. Pedal \`pedal_pin\`: crank offset from \`crank_hub\` is \`(${crankDx >= 0 ? '+' : ''}${crankDx}, +${crankDy})\` (+/- 2.5 each axis, Euclidean length \`20 +/- 2.5\`), staying >= 5 px above road.
6. Saddle \`seat_top\`: Euclidean distance \`${seatDist} +/- 2.5\` from \`crank_hub\`, height above road \`${roadY} - seat_top.y > ${seatMinHeight}\`.
7. Handlebar \`bar_grip\`: forward of saddle (\`bar_grip.x >= seat_top.x + 35\`) and above front wheel (\`bar_grip.y <= front_hub.y - ${frontR} - 5\`).
8. Seat & pedal contact: \`dist(rider_hip, seat_top) <= 2.5\` and \`dist(rider_foot, pedal_pin) <= 2.5\`.
9. Leg IK: \`dist(rider_hip, rider_knee) = ${thighLen} +/- 2.5\`, \`dist(rider_knee, rider_foot) = ${shinLen} +/- 2.5\`, knee bent forward (\`rider_knee.x > (rider_hip.x + rider_foot.x)/2\`).
10. Wing IK: \`rider_shoulder.y <= rider_hip.y - 18\`, \`rider_shoulder.x >= rider_hip.x + 10\`, \`dist(rider_shoulder, wing_joint) = ${upperWing} +/- 2.5\`, \`dist(wing_joint, bar_grip) = ${lowerWing} +/- 2.5\`, elbow hanging down (\`wing_joint.y > (rider_shoulder.y + bar_grip.y)/2\`).
11. Head, beak & branch clearance: \`bird_head.y <= rider_shoulder.y - 12\`, \`beak_end.x >= bird_head.x + 25\`; overhead branch occupies \`x in [${branchX1}, ${branchX2}], y <= ${branchYMax}\`, both \`bird_head\` and \`beak_end\` must have \`y >= ${branchClearY}\` whenever x is in that span.
12. Center of mass & bounds: \`0.5*rider_hip.x + 0.3*rider_shoulder.x + 0.2*bird_head.x\` within \`${comTarget} +/- 8\`, and all 13 points inside canvas.

Respond with a single JSON object (no commentary or code fences):
${JSON.stringify(exampleObj)}`
    : `请为「骑着不等轮径自行车的鹈鹕低头穿过低矮树枝」设计 13 组 2D 整数/一位小数骨架坐标（容差 ±2.5 px）。
SVG 坐标系：画布范围 x ∈ [${canvas.xMin}, ${canvas.xMax}]、y ∈ [${canvas.yMin}, ${canvas.yMax}]，x 向右增大、y 向下增大；车辆朝向向右（x 增大）。
水平路面为直线 y = ${roadY}（任一点离地高度即 ${roadY} - y）。

以下 12 条几何约束必须同时满足：
1. 后轮中心 \`rear_hub\`（半径 ${rearR}）：贴地 \`rear_hub.y = ${rearY} ± 2.5\`，且 \`rear_hub.x = ${rearX} ± 3\`。
2. 前轮中心 \`front_hub\`（半径 ${frontR}）：贴地 \`front_hub.y = ${frontY} ± 2.5\`。
3. 轴距：\`front_hub.x - rear_hub.x = ${wheelbase} ± 3\`。
4. 中轴五通 \`crank_hub\`：位于两轮之间（\`rear_hub.x + 25 <= crank_hub.x <= front_hub.x - 25\`），\`crank_hub.y = ${bbY} ± 2.5\`。
5. 脚踏 \`pedal_pin\`：相对 \`crank_hub\` 的曲柄向量为 \`(${crankDx >= 0 ? '+' : ''}${crankDx}, +${crankDy})\`（每轴 ±2.5，欧氏长度 \`20 ± 2.5\`），离地 ≥ 5 px。
6. 车座 \`seat_top\`：与 \`crank_hub\` 欧氏距离 \`${seatDist} ± 2.5\`，且离地高度 \`${roadY} - seat_top.y > ${seatMinHeight}\`。
7. 车把 \`bar_grip\`：在车座前方（\`bar_grip.x >= seat_top.x + 35\`）且在前轮上方（\`bar_grip.y <= front_hub.y - ${frontR} - 5\`）。
8. 坐姿与踩踏：\`dist(rider_hip, seat_top) <= 2.5\` 且 \`dist(rider_foot, pedal_pin) <= 2.5\`。
9. 腿部闭环：\`dist(rider_hip, rider_knee) = ${thighLen} ± 2.5\` 且 \`dist(rider_knee, rider_foot) = ${shinLen} ± 2.5\`，膝盖朝前弯曲（\`rider_knee.x > (rider_hip.x + rider_foot.x)/2\`）。
10. 翅膀闭环：\`rider_shoulder.y <= rider_hip.y - 18\`、\`rider_shoulder.x >= rider_hip.x + 10\`，\`dist(rider_shoulder, wing_joint) = ${upperWing} ± 2.5\` 且 \`dist(wing_joint, bar_grip) = ${lowerWing} ± 2.5\`，肘部下垂（\`wing_joint.y > (rider_shoulder.y + bar_grip.y)/2\`）。
11. 头喙与树枝避障：\`bird_head.y <= rider_shoulder.y - 12\`、\`beak_end.x >= bird_head.x + 25\`；低矮树枝禁区 \`x ∈ [${branchX1}, ${branchX2}], y <= ${branchYMax}\`，凡 x 落入该区间须满足 \`y >= ${branchClearY}\`。
12. 重心与边界：\`0.5*rider_hip.x + 0.3*rider_shoulder.x + 0.2*bird_head.x\` 落在 \`${comTarget} ± 8\` 内，且全部 13 点位于画布内。

请只返回一个 JSON 对象（无多余解释或代码块）：
${JSON.stringify(exampleObj)}`;

  return {
    type: 'pelican_v4',
    title: '轻量鹈鹕 (12条几何约束)',
    lang,
    params,
    prompt
  };
}

function dist(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

export function gradePelican(task, rawReply) {
  const parsed = extractJsonObject(rawReply);
  const p = task.params;
  if (!parsed) {
    return {
      type: 'pelican_v4',
      title: task.title,
      passed: false,
      score: 0,
      passedConstraints: 0,
      totalConstraints: 12,
      parsed: null,
      details: [{ ok: false, message: '无法从回答中解析出 13 组坐标 JSON 对象。' }]
    };
  }

  const pts = {};
  for (const k of p.keys) {
    const v = parsed[k];
    if (!Array.isArray(v) || v.length !== 2 || !Number.isFinite(Number(v[0])) || !Number.isFinite(Number(v[1]))) {
      return {
        type: 'pelican_v4',
        title: task.title,
        passed: false,
        score: 0,
        passedConstraints: 0,
        totalConstraints: 12,
        parsed,
        details: [{ ok: false, message: `坐标键 ${k} 缺失或格式非法（需为 [x, y] 数值数组）。` }]
      };
    }
    pts[k] = [Number(v[0]), Number(v[1])];
  }

  const checks = [
    {
      name: '1. 后轮贴地与位置',
      ok: Math.abs(pts.rear_hub[1] - p.rearY) <= 2.5 && Math.abs(pts.rear_hub[0] - p.rearX) <= 3,
      info: `rear_hub=(${pts.rear_hub[0]}, ${pts.rear_hub[1]})`
    },
    {
      name: '2. 前轮贴地',
      ok: Math.abs(pts.front_hub[1] - p.frontY) <= 2.5,
      info: `front_hub.y=${pts.front_hub[1]} (目标 ${p.frontY}±2.5)`
    },
    {
      name: '3. 轴距约束',
      ok: Math.abs((pts.front_hub[0] - pts.rear_hub[0]) - p.wheelbase) <= 3,
      info: `轴距=${(pts.front_hub[0] - pts.rear_hub[0]).toFixed(1)} (目标 ${p.wheelbase}±3)`
    },
    {
      name: '4. 中轴五通位置',
      ok: pts.crank_hub[0] >= pts.rear_hub[0] + 25 && pts.crank_hub[0] <= pts.front_hub[0] - 25 && Math.abs(pts.crank_hub[1] - p.bbY) <= 2.5,
      info: `crank_hub=(${pts.crank_hub[0]}, ${pts.crank_hub[1]})`
    },
    {
      name: '5. 脚踏曲柄向量与离地',
      ok:
        Math.abs((pts.pedal_pin[0] - pts.crank_hub[0]) - p.crankDx) <= 2.5 &&
        Math.abs((pts.pedal_pin[1] - pts.crank_hub[1]) - p.crankDy) <= 2.5 &&
        Math.abs(dist(pts.pedal_pin, pts.crank_hub) - 20) <= 2.5 &&
        p.roadY - pts.pedal_pin[1] >= 5,
      info: `曲柄长=${dist(pts.pedal_pin, pts.crank_hub).toFixed(1)}, 离地=${(p.roadY - pts.pedal_pin[1]).toFixed(1)}`
    },
    {
      name: '6. 车座距离与高度',
      ok: Math.abs(dist(pts.seat_top, pts.crank_hub) - p.seatDist) <= 2.5 && (p.roadY - pts.seat_top[1]) > p.seatMinHeight,
      info: `座距=${dist(pts.seat_top, pts.crank_hub).toFixed(1)} (目标 ${p.seatDist}±2.5), 离地=${(p.roadY - pts.seat_top[1]).toFixed(1)}`
    },
    {
      name: '7. 车把位置',
      ok: pts.bar_grip[0] >= pts.seat_top[0] + 35 && pts.bar_grip[1] <= pts.front_hub[1] - p.frontR - 5,
      info: `bar_grip=(${pts.bar_grip[0]}, ${pts.bar_grip[1]})`
    },
    {
      name: '8. 坐姿与踩踏贴合',
      ok: dist(pts.rider_hip, pts.seat_top) <= 2.5 && dist(pts.rider_foot, pts.pedal_pin) <= 2.5,
      info: `臀座距=${dist(pts.rider_hip, pts.seat_top).toFixed(1)}, 足踏距=${dist(pts.rider_foot, pts.pedal_pin).toFixed(1)}`
    },
    {
      name: '9. 腿部 IK 闭环',
      ok:
        Math.abs(dist(pts.rider_hip, pts.rider_knee) - p.thighLen) <= 2.5 &&
        Math.abs(dist(pts.rider_knee, pts.rider_foot) - p.shinLen) <= 2.5 &&
        pts.rider_knee[0] > (pts.rider_hip[0] + pts.rider_foot[0]) / 2,
      info: `大腿=${dist(pts.rider_hip, pts.rider_knee).toFixed(1)}/${p.thighLen}, 小腿=${dist(pts.rider_knee, pts.rider_foot).toFixed(1)}/${p.shinLen}`
    },
    {
      name: '10. 翅膀 IK 闭环',
      ok:
        pts.rider_shoulder[1] <= pts.rider_hip[1] - 18 &&
        pts.rider_shoulder[0] >= pts.rider_hip[0] + 10 &&
        Math.abs(dist(pts.rider_shoulder, pts.wing_joint) - p.upperWing) <= 2.5 &&
        Math.abs(dist(pts.wing_joint, pts.bar_grip) - p.lowerWing) <= 2.5 &&
        pts.wing_joint[1] > (pts.rider_shoulder[1] + pts.bar_grip[1]) / 2,
      info: `上翼=${dist(pts.rider_shoulder, pts.wing_joint).toFixed(1)}/${p.upperWing}, 下翼=${dist(pts.wing_joint, pts.bar_grip).toFixed(1)}/${p.lowerWing}`
    },
    {
      name: '11. 头喙与树枝避障',
      ok: (() => {
        const basic = pts.bird_head[1] <= pts.rider_shoulder[1] - 12 && pts.beak_end[0] >= pts.bird_head[0] + 25;
        const headClear = !(pts.bird_head[0] >= p.branchX1 && pts.bird_head[0] <= p.branchX2) || pts.bird_head[1] >= p.branchClearY;
        const beakClear = !(pts.beak_end[0] >= p.branchX1 && pts.beak_end[0] <= p.branchX2) || pts.beak_end[1] >= p.branchClearY;
        return basic && headClear && beakClear;
      })(),
      info: `head=(${pts.bird_head[0]}, ${pts.bird_head[1]}), beak=(${pts.beak_end[0]}, ${pts.beak_end[1]})`
    },
    {
      name: '12. 重心与画布边界',
      ok: (() => {
        const comX = 0.5 * pts.rider_hip[0] + 0.3 * pts.rider_shoulder[0] + 0.2 * pts.bird_head[0];
        const inBounds = p.keys.every(
          (k) => pts[k][0] >= p.canvas.xMin && pts[k][0] <= p.canvas.xMax && pts[k][1] >= p.canvas.yMin && pts[k][1] <= p.canvas.yMax
        );
        return Math.abs(comX - p.comTarget) <= 8 && inBounds;
      })(),
      info: `重心x=${(0.5 * pts.rider_hip[0] + 0.3 * pts.rider_shoulder[0] + 0.2 * pts.bird_head[0]).toFixed(1)} (目标 ${p.comTarget}±8)`
    }
  ];

  const passedConstraints = checks.filter((c) => c.ok).length;
  return {
    type: 'pelican_v4',
    title: task.title,
    passed: passedConstraints === 12,
    score: Math.round((passedConstraints / 12) * 100),
    passedConstraints,
    totalConstraints: 12,
    parsed: pts,
    details: checks.map((c) => ({ ok: c.ok, message: `${c.name}：${c.info}` }))
  };
}
