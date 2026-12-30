import { getEngine, getCatalog, analyzeFingerprint } from '../src/engine.mjs';
import { generateProbeSet } from '../src/probes.mjs';
import { generateLogicScheduleTask, gradeLogicSchedule, generatePelicanTask } from '../src/ability.mjs';

const t0 = Date.now();
const engine = await getEngine();
const catalog = await getCatalog();
console.log(`[test] Engine loaded in ${Date.now() - t0}ms | models=${catalog.modelCount} | families=${catalog.familyCount} | wasmRerank=${catalog.rerankReady}`);

// Synthetic LLM-like sequence with realistic negative autocorrelation (avoids nearby consecutive numbers)
function fakeLlmSeq(n) {
  const arr = [];
  let prev = 180;
  for (let i = 0; i < n; i++) {
    let v = ((prev + 73 + ((i * 41) % 137)) % 355) + 1;
    if (Math.abs(v - prev) <= 25) v = ((v + 111) % 355) + 1;
    arr.push(v);
    prev = v;
  }
  return arr.join(', ');
}

const probes = generateProbeSet({ count: 3 });
console.log(`[test] Generated 3 probes:`, probes.map((p) => `${p.langName}(${p.expected_count})`).join(', '));

const singleRes = await analyzeFingerprint({
  outputs: [{ text: fakeLlmSeq(probes[0].expected_count), expected_count: probes[0].expected_count }],
  claimedModel: 'gpt-5.4',
  scopeLabel: '对话 #1'
});
console.log(`[test] Single-dialog status=${singleRes.status} | detected=${singleRes.detectedModel} | refRank=${singleRes.referenceRank}`);

const fullRes = await analyzeFingerprint({
  outputs: probes.map((p) => ({ text: fakeLlmSeq(p.expected_count), expected_count: p.expected_count })),
  claimedModel: 'gpt-6.3-astra',
  scopeLabel: '3轮综合'
});
console.log(`[test] 3-dialog calibrated=${fullRes.calibrated} | status=${fullRes.status} | top1=${fullRes.detectedModel} | summary=${fullRes.summary.slice(0, 80)}...`);

const csp = generateLogicScheduleTask('zh');
const cspGrade = gradeLogicSchedule(csp, JSON.stringify(csp.solution));
if (!cspGrade.passed) throw new Error('CSP self-check failed!');
console.log(`[test] CSP-7 self-check passed (${cspGrade.passedConstraints}/${cspGrade.totalConstraints})`);

const pel = generatePelicanTask('zh');
console.log(`[test] Pelican task generated (${pel.prompt.length} chars)`);
console.log('[test] ALL ENGINE CHECKS PASSED!');
