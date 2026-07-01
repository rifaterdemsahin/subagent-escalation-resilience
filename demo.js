#!/usr/bin/env node
/**
 * demo.js — CLI runner (entry point).
 *
 * Executes the same deterministic workload under both the NAIVE and RESILIENT
 * subagents through a single duck-typed coordinator, then prints:
 *
 *   • a per-item outcome matrix,
 *   • an architectural metric comparison table,
 *   • an Input-Token Stats & Efficiency scoreboard (the headline result).
 *
 * Flags:  --naive  (run anti-pattern only)  ·  --resilient  (run answer only)
 *         default runs both side-by-side.
 */

import { buildWorkload } from './src/domain.js';
import { SimulatedToolService } from './src/infrastructure.js';
import { NaiveSubagent } from './src/subagent-naive.js';
import { ResilientSubagent } from './src/subagent-resilient.js';
import { Coordinator, summarize } from './src/coordinator.js';
import { table, formatMs, formatInt, pad, center } from './src/utils.js';

/* --------------------------- tiny ANSI kit --------------------------- */
const C = {
  reset: '\x1b[0m', bold: '\x1b[1m', dim: '\x1b[2m',
  red: '\x1b[31m', green: '\x1b[32m', yellow: '\x1b[33m',
  blue: '\x1b[34m', magenta: '\x1b[35m', cyan: '\x1b[36m', grey: '\x1b[90m',
};
const c = (code, s) => `${C[code]}${s}${C.reset}`;
const STATUS_GLYPH = {
  SUCCESS: c('green', '✅ ok'),
  RECOVERED_LOCALLY: c('cyan', '🛡️ recovered-locally'),
  ESCALATED_FATAL: c('yellow', '📤 structured-escalation'),
  FAILED: c('red', '❌ failed (coordinator-replan)'),
};
const SCENARIO_GLYPH = {
  ok: c('green', 'ok'),
  transient: c('yellow', 'transient'),
  validation: c('blue', 'validation'),
  fatal: c('red', 'fatal'),
};

const args = new Set(process.argv.slice(2));
const runNaive = !args.has('--resilient');
const runResilient = !args.has('--naive');
const both = runNaive && runResilient;

/* --------------------------- run one scenario --------------------------- */
async function runScenario(SubagentClass, label, items, service) {
  const events = [];
  const emit = (e) => events.push({ ...e, owner: label });
  service.reset(label === 'Naive' ? 0x5EED : 0xCAFE);
  const subagent = new SubagentClass({ service, emit });
  const coordinator = new Coordinator({ emit });
  const report = await coordinator.dispatch(subagent, items);
  return { label, report, events };
}

/* ------------------------------- main ------------------------------- */
async function main() {
  const items = buildWorkload({ seed: 0xC0FFEE });
  const service = new SimulatedToolService();

  const banner = [
    '',
    c('bold', '  ╭───────────────────────────────────────────────────────────────────╮'),
    c('bold', '  │  🤖  SUBAGENT ESCALATION vs. LOCAL RESILIENCE  ·  ARCHITECTURE DEMO  │'),
    c('bold', '  ╰───────────────────────────────────────────────────────────────────╯'),
    c('grey', '  Naive (raw exception bubbling)  ⟷  Resilient (local recovery + structured results)'),
    '',
    c('dim', `  Workload: ${items.length} deterministic tasks  ·  ok=${items.filter(i=>i.scenario==='ok').length}  transient=${items.filter(i=>i.scenario==='transient').length}  validation=${items.filter(i=>i.scenario==='validation').length}  fatal=${items.filter(i=>i.scenario==='fatal').length}`),
    '',
  ].join('\n');
  console.log(banner);

  let naiveRun = null;
  let resilientRun = null;
  if (runNaive) naiveRun = await runScenario(NaiveSubagent, 'Naive', items, service);
  if (runResilient) resilientRun = await runScenario(ResilientSubagent, 'Resilient', items, service);

  /* ---------- per-item outcome matrix ---------- */
  if (both) {
    const byIdNaive = new Map(naiveRun.report.results.map((r) => [r.taskId, r]));
    const rows = items.map((it) => {
      const n = byIdNaive.get(it.id);
      const r = resilientRun.report.results.find((x) => x.taskId === it.id);
      return [
        it.id,
        it.label,
        SCENARIO_GLYPH[it.scenario],
        STATUS_GLYPH[n.status],
        STATUS_GLYPH[r.status],
      ];
    });
    console.log(
      table(
        'per-item outcome matrix',
        ['task', 'label', 'scenario', 'naive result', 'resilient result'],
        rows
      )
    );
    console.log('');
  }

  /* ---------- architectural metrics table ---------- */
  const metricRows = [];
  const pushMetric = (name, formatter) => {
    const row = [name];
    if (runNaive) row.push(formatter(naiveRun.report));
    if (runResilient) row.push(formatter(resilientRun.report));
    metricRows.push(row);
  };
  pushMetric('Total tasks', (r) => r.totalItems);
  pushMetric('✅ Succeeded', (r) => r.succeeded);
  pushMetric('🛡️ Recovered locally', (r) => r.localRecoveries);
  pushMetric('🛠️ Coordinator interventions', (r) => r.coordinatorInterventions);
  pushMetric('📤 Structured escalations', (r) => r.escalated);
  pushMetric('❌ Failed (unresolved)', (r) => r.failed);
  pushMetric('Success rate', (r) => `${((r.succeeded / r.totalItems) * 100).toFixed(1)}%`);
  pushMetric('Local recovery rate (of recoverable)', (r) =>
    r.recoverableErrors === 0 ? '—' : `${((r.localRecoveries / r.recoverableErrors) * 100).toFixed(1)}%`);
  pushMetric('Wall-clock latency', (r) => formatMs(r.totalLatencyMs));

  const headers = ['metric'];
  if (runNaive) headers.push(c('red', pad('❌ Naive', 14, 'center')));
  if (runResilient) headers.push(c('green', pad('✅ Resilient', 14, 'center')));
  console.log(table('architectural metrics', headers, metricRows));
  console.log('');

  /* ---------- INPUT TOKEN STATS scoreboard ---------- */
  if (both) {
    const s = summarize(naiveRun.report, resilientRun.report);
    const tokenRows = [
      ['Coordinator input tokens', formatInt(s.naive.coordinatorInputTokens), formatInt(s.resilient.coordinatorInputTokens)],
      ['Avg tokens / intervention', formatInt(s.naive.avgInterventionTokens), formatInt(s.resilient.avgInterventionTokens)],
      ['Coordinator interventions', s.naive.coordinatorInterventions, s.resilient.coordinatorInterventions],
      ['Subagent context ingest (Σ)', formatInt(s.naive.subagentInputTokens), formatInt(s.resilient.subagentInputTokens)],
      ['Total system input tokens', formatInt(s.naive.coordinatorInputTokens + s.naive.subagentInputTokens), formatInt(s.resilient.coordinatorInputTokens + s.resilient.subagentInputTokens)],
    ];
    console.log(
      table(
        '📊 INPUT TOKEN STATS & COORDINATOR-EFFICIENCY SCOREBOARD',
        ['metric', c('red', pad('❌ Naive', 14, 'center')), c('green', pad('✅ Resilient', 14, 'center'))],
        tokenRows,
        {
          footer: [
            c('bold', '🪙 Tokens saved by resilient'),
            '',
            c('green', `${formatInt(s.tokens.tokensSaved)}  (-${s.tokens.reductionPct.toFixed(1)}%)`),
          ],
        }
      )
    );
    console.log('');

    const verdict = [
      c('bold', '  ┌─ 🏆 VERDICT ──────────────────────────────────────────────────────────┐'),
      `  │  Coordinator interventions:  ${c('red', s.tokens.naiveInterventions)}  →  ${c('green', s.tokens.resilientInterventions)}   (${c('green', `-${s.tokens.interventionReductionPct.toFixed(0)}%`)})`,
      `  │  Coordinator input tokens :  ${c('red', formatInt(s.tokens.naiveCoordinatorTokens))}  →  ${c('green', formatInt(s.tokens.resilientCoordinatorTokens))}   (${c('green', `-${s.tokens.reductionPct.toFixed(0)}%`)})`,
      `  │  Local recoveries         :   ${c('red', '0')}  →  ${c('green', resilientRun.report.localRecoveries)}`,
      `  │  Success rate             :  ${c('red', `${((naiveRun.report.succeeded / naiveRun.report.totalItems) * 100).toFixed(0)}%`)}  →  ${c('green', `${((resilientRun.report.succeeded / resilientRun.report.totalItems) * 100).toFixed(0)}%`)}`,
      c('bold', '  └────────────────────────────────────────────────────────────────────────┘'),
      '',
      c('dim', '  💡 The resilient subagent absorbs recoverable failures locally and escalates'),
      c('dim', '     only unrecoverable ones as COMPACT structured results — so the coordinator'),
      c('dim', '     ingests ~' + (s.tokens.naiveCoordinatorTokens / Math.max(1, s.tokens.resilientCoordinatorTokens)).toFixed(0) + 'x fewer input tokens.'),
      '',
    ].join('\n');
    console.log(verdict);
  } else if (runNaive) {
    console.log(c('grey', '  (run without flags to see the side-by-side token comparison)') + '\n');
  } else {
    console.log(c('grey', '  (run without flags to see the side-by-side token comparison)') + '\n');
  }
}

main().catch((err) => {
  console.error(c('red', `\n✖ demo failed: ${err.stack || err}`));
  process.exit(1);
});
