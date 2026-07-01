/**
 * subagent-naive.js — ❌ THE ANTI-PATTERN (depends on domain + infrastructure).
 *
 * Implements the SAME duck-typed contract as the resilient subagent
 * (`async process(item) -> StructuredResult`) but *violates* its spirit:
 *
 *   • No local recovery whatsoever — no retry, no fallback, no degradation.
 *   • On ANY failure (even a transient 503!) it re-throws the raw typed error,
 *     violating the structured-result contract and FORCING the coordinator to
 *     intervene, re-plan, re-dispatch, and re-ingest the full context.
 *
 * This is the "over-escalation" pathology: the coordinator becomes a giant
 * try/catch that does the job the subagent should have done locally.
 */

import { structuredResult, ResultStatus } from './domain.js';

export class NaiveSubagent {
  constructor({ service, emit } = {}) {
    this.name = 'NaiveSubagent';
    this.service = service;
    this.emit = emit ?? (() => {});
  }

  /**
   * Execute the task exactly once. If the downstream throws, BUBBLE the raw
   * exception straight up to the coordinator. There is no second attempt and
   * no structured result on the failure path.
   */
  async process(item, t0 = Date.now()) {
    const attempt = 1;
    this.emit({
      type: 'attempt',
      taskId: item.id,
      attempt,
      ts: Date.now() - t0,
      msg: `naive dispatches ${item.label} (single shot, no recovery)`,
    });

    try {
      const res = await this.service.execute(item, { normalized: false });
      return structuredResult({
        taskId: item.id,
        status: ResultStatus.SUCCESS,
        partialResults: [res.value],
        attemptLog: [{ attempt, outcome: 'ok', ms: Date.now() - t0 }],
        contextTokens: item.contextTokens,
      });
    } catch (err) {
      // ❌ The pathology: re-throw the RAW error. Coordinator must now do work
      //    it was never meant to do — re-ingest context, diagnose, re-plan.
      this.emit({
        type: 'bubble',
        taskId: item.id,
        category: err.category,
        ts: Date.now() - t0,
        msg: `❌ naive BUBBLES ${err.name} (${err.category}) for ${item.label} → coordinator forced to intervene`,
      });
      throw err;
    }
  }
}
