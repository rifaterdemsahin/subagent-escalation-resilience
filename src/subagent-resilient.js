/**
 * subagent-resilient.js — ✅ THE ANSWER (depends on domain + infrastructure).
 *
 * Implements the SAME duck-typed contract (`async process(item) -> StructuredResult`)
 * but HONOURS it fully with three localised resilience strategies:
 *
 *   1. BOUNDED RETRY   — for {@link TransientError} (transient/503/timeout),
 *                        retry with backoff up to MAX_ATTEMPTS. Recovers locally.
 *   2. INPUT NORMALISE — for {@link ValidationError} (recoverable but needs a
 *                        local input fix), repair the payload once & retry.
 *   3. STRUCTURED ESCALATION — for {@link FatalError} (or exhausted budget),
 *                        return a compact {@link StructuredResult} with status
 *                        ESCALATED_FATAL, partial results, an attempt log, and
 *                        a serialised error context. NEVER throws at coordinator.
 *
 * Net effect: the coordinator almost never has to intervene, and when it does,
 * it ingests a tiny payload instead of re-reading the full task context.
 */

import {
  TransientError,
  ValidationError,
  structuredResult,
  ResultStatus,
} from './domain.js';
import { sleep } from './utils.js';

/** Hard ceiling on local retries — prevents unbounded retry storms. */
const MAX_ATTEMPTS = 4;

export class ResilientSubagent {
  constructor({ service, emit } = {}) {
    this.name = 'ResilientSubagent';
    this.service = service;
    this.emit = emit ?? (() => {});
  }

  async process(item, t0 = Date.now()) {
    const attemptLog = [];
    const partialResults = [];
    let normalized = false;
    let recoveryStrategy = 'none';

    for (let i = 0; i < MAX_ATTEMPTS; i += 1) {
      const attempt = i + 1;

      this.emit({
        type: 'attempt',
        taskId: item.id,
        attempt,
        ts: Date.now() - t0,
        msg: `resilient attempt ${attempt}${normalized ? ' (input normalized)' : ''} on ${item.label}`,
      });

      try {
        const res = await this.service.execute(item, { normalized });
        attemptLog.push({ attempt, outcome: 'ok', ms: Date.now() - t0 });
        partialResults.push(res.value);

        return structuredResult({
          taskId: item.id,
          status: attempt > 1 ? ResultStatus.RECOVERED_LOCALLY : ResultStatus.SUCCESS,
          partialResults,
          attemptLog,
          recoveryStrategy,
          contextTokens: item.contextTokens,
        });
      } catch (err) {
        attemptLog.push({
          attempt,
          outcome: err.category,
          ms: Date.now() - t0,
          name: err.name,
        });

        // 1️⃣ Transient + budget remaining → backoff & retry locally.
        if (err instanceof TransientError && attempt < MAX_ATTEMPTS) {
          recoveryStrategy = recoveryStrategy === 'none' ? 'bounded-retry' : recoveryStrategy;
          this.emit({
            type: 'recover-retry',
            taskId: item.id,
            attempt,
            ts: Date.now() - t0,
            msg: `🛡️ ${err.category} caught locally → backoff ${(attempt * 40)}ms & retry`,
          });
          await sleep(attempt * 40); // mild backoff
          continue;
        }

        // 2️⃣ Validation (needs input fix) + not yet normalized → repair & retry.
        if (err instanceof ValidationError && !normalized) {
          recoveryStrategy = 'input-normalise';
          normalized = true;
          this.emit({
            type: 'recover-normalize',
            taskId: item.id,
            attempt,
            ts: Date.now() - t0,
            msg: `🛡️ ${err.category} caught locally → normalize payload & retry`,
          });
          continue;
        }

        // 3️⃣ Unrecoverable (Fatal) OR budget exhausted → STRUCTURED escalation.
        this.emit({
          type: 'escalate',
          taskId: item.id,
          category: err.category,
          ts: Date.now() - t0,
          msg: `📤 unrecoverable ${err.category} → escalate as compact STRUCTURED result (no raw throw)`,
        });
        return structuredResult({
          taskId: item.id,
          status: ResultStatus.ESCALATED_FATAL,
          partialResults,
          attemptLog,
          recoveryStrategy: recoveryStrategy === 'none' ? 'escalate' : recoveryStrategy,
          errorContext: err.toContext(),
          contextTokens: item.contextTokens,
        });
      }
    }

    // Defensive safety net (should be unreachable given the loop above).
    return structuredResult({
      taskId: item.id,
      status: ResultStatus.ESCALATED_FATAL,
      partialResults,
      attemptLog,
      recoveryStrategy: recoveryStrategy === 'none' ? 'escalate' : recoveryStrategy,
      errorContext: { name: 'BudgetExhausted', message: 'retry budget exhausted', recoverable: false },
      contextTokens: item.contextTokens,
    });
  }
}
