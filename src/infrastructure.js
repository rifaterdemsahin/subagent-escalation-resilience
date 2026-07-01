/**
 * infrastructure.js — Simulated external services (depends only on `domain`).
 *
 * Models the flaky downstream world the subagents talk to: a tool service that
 * succeeds, throws {@link TransientError}, {@link ValidationError}, or
 * {@link FatalError} according to each TaskItem's injected scenario.
 *
 * The transient scenario is *stateful* (succeeds on the 3rd attempt), which
 * lets the resilient subagent demonstrably recover via a bounded retry — while
 * the naive subagent escalates on the very first throw.
 */

import {
  TransientError,
  ValidationError,
  FatalError,
} from './domain.js';
import { sleep, Rng } from './utils.js';

/** Simulated per-call latency (kept tiny so the CLI demo runs fast). */
function latencyFor(item, rng) {
  const base = 14 + (item.contextTokens % 17); // deterministic-ish spread
  return rng ? rng.jitter(base, 6) : base;
}

/**
 * A pretend network tool. `reset()` before each scenario run so the transient
 * attempt counter starts clean.
 */
export class SimulatedToolService {
  constructor() {
    this._attempts = new Map();
    this._rng = new Rng(0x5EED);
  }

  /** Clear per-item attempt counters and re-seed latency determinism. */
  reset(seed = 0x5EED) {
    this._attempts.clear();
    this._rng = new Rng(seed);
  }

  /**
   * Execute one unit of work.
   *
   * @param {import('./domain.js').TaskItem} item
   * @param {{normalized?: boolean}} [opts]  `normalized` flips the validation branch.
   * @returns {Promise<{value: string, attempts: number}>}
   * @throws {TransientError|ValidationError|FatalError}
   */
  async execute(item, { normalized = false } = {}) {
    await sleep(latencyFor(item, this._rng));
    const attempts = (this._attempts.get(item.id) ?? 0) + 1;
    this._attempts.set(item.id, attempts);

    switch (item.scenario) {
      case 'ok':
        return { value: `✓ ${item.label}`, attempts };

      case 'transient':
        // Recovers after 2 transient failures (succeeds on the 3rd attempt).
        if (attempts <= 2) {
          throw new TransientError(
            `upstream 503 for ${item.label} (attempt ${attempts}/3)`,
            { context: { code: 'UPSTREAM_503', attempts, retryHint: 'backoff-50ms' } }
          );
        }
        return { value: `✓ ${item.label}`, attempts };

      case 'validation':
        // Recoverable ONLY via local input-normalisation fallback.
        if (!normalized) {
          throw new ValidationError(
            `malformed payload for ${item.label}: bad encoding`,
            { context: { field: 'encoding', attempts, fixHint: 'normalize-utf8' } }
          );
        }
        return { value: `✓ ${item.label} (normalized)`, attempts };

      case 'fatal':
        // Unrecoverable. The ONLY legitimate escalation.
        throw new FatalError(
          `permission denied for ${item.label}`,
          { context: { code: 'EACCES', attempts } }
        );

      default:
        throw new FatalError(`unknown scenario '${item.scenario}' for ${item.label}`);
    }
  }

  /** Total attempts observed for an item (for diagnostics). */
  attemptsFor(itemId) {
    return this._attempts.get(itemId) ?? 0;
  }
}

/**
 * Pure input-normalisation helper — the resilient subagent's fallback strategy
 * for {@link ValidationError}. Demonstrates LOCAL recovery that needs no
 * coordinator involvement.
 */
export function normalizePayload(item) {
  return { ...item.payload, normalized: true, encoding: 'utf-8' };
}
