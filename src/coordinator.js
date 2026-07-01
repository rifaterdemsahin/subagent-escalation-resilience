/**
 * coordinator.js — Orchestrator (depends on domain; works with ANY subagent).
 *
 * The Coordinator is *deliberately* dumb about recovery: it only dispatches
 * tasks and interprets results. This is the whole point — if a subagent bubbles
 * raw exceptions, the coordinator is forced to become an error-handling expert
 * (the NAIVE pathology). If the subagent returns structured results, the
 * coordinator stays thin and cheap.
 *
 * It tracks the metrics that quantitatively prove the contrast, most notably the
 * **coordinator input-token consumption** — the dominant cost of over-escalation
 * because every intervention re-ingests the full task context.
 */

import { structuredResult, ResultStatus, TOKEN_MODEL } from './domain.js';

export class Coordinator {
  constructor({ emit } = {}) {
    this.name = 'Coordinator';
    this.emit = emit ?? (() => {});
  }

  /**
   * Dispatch `items` to a duck-typed `subagent` exposing `async process(item)`.
   * Collects a full metric report + per-item result list.
   */
  async dispatch(subagent, items) {
    let coordinatorInterventions = 0;
    let localRecoveries = 0;
    let succeeded = 0;
    let failed = 0;
    let escalated = 0;
    let coordinatorInputTokens = TOKEN_MODEL.COORDINATOR_BASE_CONTEXT_TOKENS;
    let subagentInputTokens = 0;
    const results = [];

    // Count recoverable-error items (transient + validation) for recovery-rate math.
    const recoverableErrors = items.filter(
      (i) => i.scenario === 'transient' || i.scenario === 'validation'
    ).length;
    const fatalErrors = items.filter((i) => i.scenario === 'fatal').length;

    const t0 = Date.now();

    for (const item of items) {
      this.emit({
        type: 'dispatch',
        taskId: item.id,
        ts: Date.now() - t0,
        msg: `🧭 coordinator dispatches ${item.label}`,
      });
      // Both models pay the subagent-context ingest once per task.
      subagentInputTokens += TOKEN_MODEL.SUBAGENT_CONTEXT_INGEST(item);

      let result;
      try {
        result = await subagent.process(item);
      } catch (err) {
        // 🔴 NAIVE PATH — a raw exception bubbled up. Coordinator must intervene.
        coordinatorInterventions += 1;
        coordinatorInputTokens += TOKEN_MODEL.NAIVE_INTERVENTION(item);
        this.emit({
          type: 'coordinator-intervene',
          taskId: item.id,
          category: err.category,
          ts: Date.now() - t0,
          msg: `🛠️ coordinator INTERVENES for ${item.label}: re-plan + re-ingest full context after raw ${err.name}`,
        });
        failed += 1;
        results.push(
          structuredResult({
            taskId: item.id,
            status: ResultStatus.FAILED,
            recoveryStrategy: 'coordinator-replan (heavyweight)',
            errorContext: err.toContext?.() ?? { name: err.name, message: err.message },
            contextTokens: item.contextTokens,
          })
        );
        continue;
      }

      // 🟢 STRUCTURED RESULT PATH — coordinator ingests only a compact payload.
      coordinatorInputTokens += TOKEN_MODEL.RESILIENT_RESULT(result.status);

      if (result.status === ResultStatus.SUCCESS) {
        succeeded += 1;
      } else if (result.status === ResultStatus.RECOVERED_LOCALLY) {
        localRecoveries += 1;
        succeeded += 1;
      } else if (result.status === ResultStatus.ESCALATED_FATAL) {
        escalated += 1;
        // A structured escalation is a *cheap* coordinator acknowledgement,
        // not a heavyweight re-plan — but still counts as one touch.
        coordinatorInterventions += 1;
        failed += 1;
      }
      results.push(result);
    }

    const totalLatencyMs = Date.now() - t0;

    return {
      subagent: subagent.name,
      totalItems: items.length,
      succeeded,
      failed,
      escalated,
      localRecoveries,
      coordinatorInterventions,
      recoverableErrors,
      fatalErrors,
      totalLatencyMs,
      coordinatorInputTokens,
      subagentInputTokens,
      results,
    };
  }
}

/**
 * Derive human-readable percentages & token-efficiency figures from one or two
 * reports. `summarize(a, b)` (b optional) returns the side-by-side scoreboard.
 */
export function summarize(naive, resilient) {
  const pct = (n, d) => (d === 0 ? 0 : (n / d) * 100);

  const rows = (r) => ({
    successRatePct: pct(r.succeeded, r.totalItems),
    recoveryRatePct: pct(r.localRecoveries, r.recoverableErrors),
    avgInterventionTokens:
      r.coordinatorInterventions === 0
        ? 0
        : Math.round((r.coordinatorInputTokens - TOKEN_MODEL.COORDINATOR_BASE_CONTEXT_TOKENS) /
            r.coordinatorInterventions),
  });

  const n = rows(naive);
  const data = { naive: { ...naive, ...n }, resilient: resilient ? { ...resilient, ...rows(resilient) } : null };

  if (resilient) {
    const saved = naive.coordinatorInputTokens - resilient.coordinatorInputTokens;
    data.tokens = {
      naiveCoordinatorTokens: naive.coordinatorInputTokens,
      resilientCoordinatorTokens: resilient.coordinatorInputTokens,
      tokensSaved: saved,
      reductionPct: pct(saved, naive.coordinatorInputTokens),
      naiveInterventions: naive.coordinatorInterventions,
      resilientInterventions: resilient.coordinatorInterventions,
      interventionReductionPct: pct(
        naive.coordinatorInterventions - resilient.coordinatorInterventions,
        naive.coordinatorInterventions
      ),
    };
  }
  return data;
}
