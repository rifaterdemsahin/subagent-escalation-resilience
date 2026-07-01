/**
 * domain.js — Pure domain foundation (zero dependencies on other src modules).
 *
 * Contains the three pillars that make the architectural contrast possible:
 *
 *   1. TYPED ERRORS AS ARCHITECTURAL SEAMS
 *      Distinct, programmatically-branchable error classes carrying rich
 *      metadata (`recoverable`, `retryable`, `requiresInputFix`, `category`).
 *      These are the *contract* the resilient subagent branches on to decide
 *      retry vs. fallback vs. escalate — without ever needing the coordinator.
 *
 *   2. THE STRUCTURED RESULT CONTRACT
 *      Instead of throwing raw exceptions at the coordinator, the resilient
 *      subagent ALWAYS returns a {@link StructuredResult}: status, partial
 *      results, an attempt log, recovery strategy, and a compact error context.
 *      This keeps the escalation payload small and self-describing.
 *
 *   3. THE INPUT-TOKEN ECONOMIC MODEL
 *      Constants that quantify how many coordinator (LLM) input tokens are
 *      consumed by (a) re-ingesting full context on a naive intervention vs.
 *      (b) ingesting a compact structured result. This is the core metric that
 *      proves the resilient approach's superiority.
 */

/* ------------------------------------------------------------------ *
 * 1. Typed errors (architectural seams)                              *
 * ------------------------------------------------------------------ */

/** Base class. Every failure carries machine-readable triage metadata. */
export class BaseAgentError extends Error {
  constructor(message, opts = {}) {
    super(message);
    this.name = new.target.name;
    this.category = opts.category ?? new.target.name;
    /** Can the failure be overcome at all (locally OR by escalation)? */
    this.recoverable = opts.recoverable ?? false;
    /** Is a simple bounded retry a viable local recovery? */
    this.retryable = opts.retryable ?? false;
    /** Can a local input-normalisation fallback recover it? */
    this.requiresInputFix = opts.requiresInputFix ?? false;
    /** Free-form diagnostic context for the structured escalation. */
    this.context = opts.context ?? {};
  }

  /** Serialise to a compact, JSON-safe description (no stack trace leakage). */
  toContext() {
    return {
      name: this.name,
      category: this.category,
      message: this.message,
      recoverable: this.recoverable,
      retryable: this.retryable,
      requiresInputFix: this.requiresInputFix,
      context: this.context,
    };
  }
}

/** Recoverable, transient — e.g. rate limit, timeout, brief network blip. */
export class TransientError extends BaseAgentError {
  constructor(message, opts = {}) {
    super(message, {
      category: 'TRANSIENT',
      recoverable: true,
      retryable: true,
      requiresInputFix: false,
      ...opts,
    });
  }
}

/** Recoverable but needs an input fix — e.g. bad encoding, missing field. */
export class ValidationError extends BaseAgentError {
  constructor(message, opts = {}) {
    super(message, {
      category: 'VALIDATION',
      recoverable: true,
      retryable: false,
      requiresInputFix: true,
      ...opts,
    });
  }
}

/** Unrecoverable — e.g. permission denied, schema breaking-change. Escalate. */
export class FatalError extends BaseAgentError {
  constructor(message, opts = {}) {
    super(message, {
      category: 'FATAL',
      recoverable: false,
      retryable: false,
      requiresInputFix: false,
      ...opts,
    });
  }
}

/* ------------------------------------------------------------------ *
 * 2. Entities & the structured result contract                       *
 * ------------------------------------------------------------------ */

/** A unit of delegated work the coordinator hands to a subagent. */
export class TaskItem {
  constructor({ id, label, scenario, contextTokens, payload }) {
    this.id = id;
    this.label = label;
    /** Injected failure profile for the simulated service: ok|transient|validation|fatal. */
    this.scenario = scenario;
    /** Size of the input context (tokens) the coordinator must dispatch to the subagent. */
    this.contextTokens = contextTokens;
    this.payload = payload ?? {};
  }
}

/** Terminal statuses a {@link StructuredResult} can carry. */
export const ResultStatus = Object.freeze({
  SUCCESS: 'SUCCESS',
  RECOVERED_LOCALLY: 'RECOVERED_LOCALLY',
  ESCALATED_FATAL: 'ESCALATED_FATAL',
  FAILED: 'FAILED',
});

/** Convenience predicates over statuses. */
export const isOk = (s) => s === ResultStatus.SUCCESS || s === ResultStatus.RECOVERED_LOCALLY;

/**
 * Factory for the structured escalation/result contract. This is what the
 * resilient subagent returns to the coordinator instead of throwing.
 *
 * @typedef {Object} StructuredResult
 * @property {string} taskId
 * @property {string} status           One of {@link ResultStatus}
 * @property {boolean} ok
 * @property {any[]} partialResults    Anything salvaged before failure
 * @property {Array<{attempt:number, outcome:string, ms:number}>} attemptLog
 * @property {string|null} recoveryStrategy  e.g. 'bounded-retry', 'input-normalise', 'escalate'
 * @property {Object|null} errorContext      serialised triage info (no raw stack)
 * @property {number} contextTokens
 */
export function structuredResult({
  taskId,
  status,
  partialResults = [],
  attemptLog = [],
  recoveryStrategy = null,
  errorContext = null,
  contextTokens = 0,
}) {
  return {
    taskId,
    status,
    ok: isOk(status),
    partialResults,
    attemptLog,
    recoveryStrategy,
    errorContext,
    contextTokens,
  };
}

/* ------------------------------------------------------------------ *
 * 3. Deterministic workload & input-token economics                  *
 * ------------------------------------------------------------------ */

/**
 * Hand-curated, deterministic workload so the demo narrative is reproducible
 * run-to-run. Mix = 3 ok / 4 transient / 3 validation / 2 fatal (12 items).
 */
const SCENARIO_PLAN = [
  { label: 'user-profile-fetch',      scenario: 'ok',         ctx: 2400 },
  { label: 'invoice-pdf-render',      scenario: 'transient',  ctx: 3200 },
  { label: 'address-validation',      scenario: 'validation', ctx: 1800 },
  { label: 'sentiment-analysis',      scenario: 'transient',  ctx: 4100 },
  { label: 'payment-authorize',       scenario: 'fatal',      ctx: 2600 },
  { label: 'recommendation-rank',     scenario: 'ok',         ctx: 3500 },
  { label: 'email-syntax-normalize',  scenario: 'validation', ctx: 1500 },
  { label: 'image-thumb-cache',       scenario: 'transient',  ctx: 2900 },
  { label: 'schema-migrate',          scenario: 'ok',         ctx: 2200 },
  { label: 'slug-canonicalize',       scenario: 'validation', ctx: 1300 },
  { label: 'secrets-vault-access',    scenario: 'fatal',      ctx: 2400 },
  { label: 'weather-forecast',        scenario: 'transient',  ctx: 3000 },
];

/**
 * Build the deterministic workload. Context tokens are jittered by `seed` so
 * different seeds yield realistic variety while keeping the failure profile fixed.
 */
export function buildWorkload({ seed = 0xC0FFEE } = {}) {
  return SCENARIO_PLAN.map((plan, i) => {
    const r = mulberry32(seed + i * 97);
    const jitter = Math.round((r() - 0.5) * 200);
    return new TaskItem({
      id: `task-${String(i + 1).padStart(2, '0')}`,
      label: plan.label,
      scenario: plan.scenario,
      contextTokens: Math.max(800, plan.ctx + jitter),
      payload: { input: `payload-for-${plan.label}`, seq: i + 1 },
    });
  });
}

/** Tiny seeded PRNG (deterministic, no external deps). */
function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Coordinator (LLM orchestrator) input-token economics.
 *
 * The pivotal assumption: when a NAIVE subagent bubbles a raw exception, the
 * coordinator is forced to *re-ingest the full task context* to re-plan &
 * re-dispatch. When a RESILIENT subagent returns a structured result, the
 * coordinator only ingests a tiny compact payload — slashing input-token cost.
 */
export const TOKEN_MODEL = Object.freeze({
  /** Compact result the coordinator ingests on a clean success. */
  RESULT_ACK_TOKENS: 60,
  /** Compact result ingested on a locally-recovered success. */
  RECOVERED_RESULT_TOKENS: 90,
  /** Structured escalation payload ingested on an unrecoverable fatal. */
  STRUCTURED_ESCALATION_TOKENS: 160,
  /** Coordinator planner reasoning overhead billed per intervention. */
  COORDINATOR_REINGEST_OVERHEAD: 280,
  /** Extra tokens spent diagnosing a raw stack trace (naive only). */
  NAIVE_EXCEPTION_DIAGNOSE_TOKENS: 180,
  /** Base system-prompt / plan the coordinator always holds. */
  COORDINATOR_BASE_CONTEXT_TOKENS: 1200,
  /** Subagent ingests the full context once per dispatched task (both models). */
  SUBAGENT_CONTEXT_INGEST: (item) => item.contextTokens,
  /** NAIVE intervention: coordinator re-ingests full context + overhead + diagnosis. */
  NAIVE_INTERVENTION: (item) =>
    item.contextTokens +
    TOKEN_MODEL.COORDINATOR_REINGEST_OVERHEAD +
    TOKEN_MODEL.NAIVE_EXCEPTION_DIAGNOSE_TOKENS,
  /** RESILIENT escalation: coordinator ingests only the compact structured result. */
  RESILIENT_RESULT: (status) =>
    status === ResultStatus.SUCCESS
      ? TOKEN_MODEL.RESULT_ACK_TOKENS
      : status === ResultStatus.RECOVERED_LOCALLY
        ? TOKEN_MODEL.RECOVERED_RESULT_TOKENS
        : TOKEN_MODEL.STRUCTURED_ESCALATION_TOKENS,
});
