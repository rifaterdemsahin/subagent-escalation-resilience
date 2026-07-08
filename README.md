# q2

# 🤖 Subagent Escalation vs. Local Resilience

> 🌐 **Live interactive simulator → [https://rifaterdemsahin.github.io/subagent-escalation-resilience/](https://rifaterdemsahin.github.io/subagent-escalation-resilience/)**

An architectural demonstration that proves — side-by-side, with quantifiable metrics — **why a subagent should recover transient failures locally and escalate only unrecoverable ones as compact structured results**, instead of bubbling raw exceptions that overload the coordinator and burn input tokens.

Built for the **Claude AI Architect Exam**. Zero-dependency Node.js ESM backend · vanilla HTML/CSS/JS simulator · zero build step.

---

## 📑 Table of Contents
- [🧠 The Exam Question & Answer](#-the-exam-question--answer)
- [⚡ Quickstart](#-quickstart)
- [📊 Side-by-Side Outcome](#-side-by-side-outcome)
- [🪙 Input Token Stats & Efficiency Scoreboard](#-input-token-stats--efficiency-scoreboard)
- [🏛️ Architecture & Module Walkthrough](#️-architecture--module-walkthrough)
- [🔑 Key Code: Naive Bubbling vs. Resilient Recovery](#-key-code-naive-bubbling-vs-resilient-recovery)
- [🧭 “How, What & Why” Visual Walkthrough](#-how-what--why-visual-walkthrough)
- [📐 Architecture Diagrams](#-architecture-diagrams)
- [🧪 Verification](#-verification)
- [📁 Project Layout](#-project-layout)
- [🚀 Deployment](#-deployment)

---

## 🧠 The Exam Question & Answer

> ### ❓ Question
> In a hub-and-spoke multi-agent system, a **coordinator** delegates tasks to **subagents**. When a subagent encounters a failure mid-task, what is the most resilient strategy?
>
> **(A)** Bubble the raw exception up to the coordinator so it can centrally re-plan, re-dispatch, and handle every failure type. *(naive)*
>
> **(B)** Have the subagent recover **transient/recoverable** failures **locally** (bounded retry, input normalisation, graceful degradation) and **escalate only unrecoverable** failures via a **structured result** carrying status, partial results, an attempt log, and a compact error context. *(recommended)*

> ### ✅ Answer / Recommended Architectural Solution
> **(B).** Handle recoverable failures locally and escalate only unrecoverable ones as structured results.
>
> **Why:** every coordinator intervention must **re-ingest the full task context** — so over-escalation is paid for in **input tokens**, latency, and coordinator complexity. Typed errors act as *architectural seams* (branch on `recoverable` / `retryable` / `requiresInputFix` metadata, never on strings). Bounded local recovery keeps the coordinator thin, while a `StructuredResult` contract replaces thrown stack traces with a compact, self-describing payload.

---

## ⚡ Quickstart

> Requires **Node.js ≥ 18**. No install step — this repo has **zero runtime dependencies**.

```bash
git clone https://github.com/rifaterdemsahin/subagent-escalation-resilience.git
cd subagent-escalation-resilience

# run the full side-by-side CLI benchmark
npm start            # or: node demo.js

# run a single scenario
npm run naive        # node demo.js --naive
npm run resilient    # node demo.js --resilient

# open the interactive web simulator
open index.html
```

---

## 📊 Side-by-Side Outcome

Same deterministic workload (12 tasks: **3 ok · 4 transient · 3 validation · 2 fatal**). The **only** variable is the architecture.

| Metric | ❌ Naive (raw bubbling) | ✅ Resilient (local + structured) | Δ |
|---|---:|---:|---:|
| ✅ Succeeded | 3 | **10** | +7 |
| 🛡️ Recovered locally | 0 | **7** | +7 |
| 🛠️ Coordinator interventions | 9 | **2** | **−77.8%** |
| 📤 Structured escalations | 0 | 2 | — |
| ❌ Failed (unresolved) | 9 | **2** | −7 |
| Success rate | 25.0% | **83.3%** | +58.3 pts |
| Local recovery rate (of recoverable) | 0.0% | **100.0%** | +100 pts |
| Wall-clock latency | ~0.30s | ~1.0s | (honest trade-off ⤵) |

> 💡 **On latency:** the resilient path is *intentionally* a little slower wall-clock — it does real bounded retries. But it trades a small latency cost for **dramatically fewer interventions, far fewer tokens, and 3× the success rate**. In a real LLM system the latency of a coordinator re-plan + re-ingest dwarfs a 40ms backoff, so net latency still favours resilience in practice.

---

## 🪙 Input Token Stats & Efficiency Scoreboard

The headline result. Because every **naive** intervention re-ingests the **full task context**, over-escalation is expensive in coordinator input tokens. The **resilient** subagent ingests the context once and afterwards the coordinator only reads **compact structured results**.

| Metric | ❌ Naive | ✅ Resilient | Δ |
|---|---:|---:|---:|
| Coordinator input tokens | **28,137** | **2,330** | **−91.7%** |
| Avg tokens / intervention | 2,993 | 565 | −81.1% |
| Coordinator interventions | 9 | 2 | −77.8% |
| Subagent context ingest (Σ) | 30,548 | 30,548 | 0% *(identical workload)* |
| Total system input tokens | 58,685 | 32,878 | −44.0% |
| **🪙 Tokens saved by resilient** | — | **25,807** | **(−91.7%)** |

> 🔍 The subagent context ingest is the **same** for both — the entire win comes from the **coordinator** side: structured results replace full-context re-ingestion. That is the architectural lesson in one number: **≈12× cheaper escalation.**

---

## 🏛️ Architecture & Module Walkthrough

**Unidirectional dependency chain — no cycles:**

```
domain (foundation, no deps)  →  infrastructure (simulated I/O)
                               →  subagent-naive / subagent-resilient
                               →  coordinator (duck-typed orchestrator)
                               →  demo.js (entry point)
```

| Module | Role | Key idea |
|---|---|---|
| 📦 `src/domain.js` | Pure foundation | **Typed errors** (`TransientError`, `ValidationError`, `FatalError`) as architectural seams + the `StructuredResult` contract + the input-token economic model. Zero imports. |
| ⚙️ `src/infrastructure.js` | Simulated downstream | `SimulatedToolService.execute()` succeeds or throws a typed error per scenario. Stateful transient that recovers on the 3rd attempt. |
| ❌ `src/subagent-naive.js` | Anti-pattern | Single-shot; **re-throws** every error. Violates the structured-result contract → forces coordinator intervention. |
| ✅ `src/subagent-resilient.js` | The answer | **Bounded retry** (Transient) · **input-normalise** (Validation) · **structured escalation** (Fatal). Always returns a `StructuredResult`. |
| 🧭 `src/coordinator.js` | Orchestrator | Duck-typed: dispatches to **either** subagent, counts interventions & input tokens. `summarize()` builds the efficiency scoreboard. |
| 🛠️ `src/utils.js` | Helpers | `sleep`, deterministic `Rng`, ANSI-safe ASCII `table()` renderer. |
| 🖥️ `demo.js` | CLI runner | Runs both scenarios, prints comparison tables + token scoreboard. Flags: `--naive` · `--resilient`. |
| 🌐 `index.html` | Web simulator | Vanilla JS re-implementation of the engine with animated counters & a streaming log. |

### 🔌 The duck-typed contract

Both subagents implement the **exact same** interface, so the coordinator can run either interchangeably:

```js
// both NaiveSubagent and ResilientSubagent:
async process(item)  →  StructuredResult   // (naive VIOLATES this by throwing on failure)
```

### 🧱 Typed errors as architectural seams

```js
class TransientError  extends BaseAgentError { /* recoverable ✅  retryable ✅            */ }
class ValidationError extends BaseAgentError { /* recoverable ✅  requiresInputFix ✅     */ }
class FatalError      extends BaseAgentError { /* recoverable ❌  → the only valid escalation */ }
```

The resilient subagent branches on **metadata**, never on string matching:

```js
if (err instanceof TransientError  && attempt < MAX_ATTEMPTS)  → backoff & retry   🛡️
if (err instanceof ValidationError && !normalized)            → normalize & retry 🔧
else (FatalError / budget exhausted)                          → structuredResult({ status: ESCALATED_FATAL, ... })  📤
```

### 📦 The structured escalation contract

```js
structuredResult({
  taskId, status, ok,
  partialResults,         // anything salvaged before failure
  attemptLog,             // [{attempt, outcome, ms}, ...]
  recoveryStrategy,       // 'bounded-retry' | 'input-normalise' | 'escalate'
  errorContext,           // serialised triage info — NO raw stack trace
  contextTokens,
})
```

---

## 🔑 Key Code: Naive Bubbling vs. Resilient Recovery

**❌ Naive — `src/subagent-naive.js`** (the pathology: bubbles everything)
```js
async process(item) {
  try {
    const res = await this.service.execute(item, { normalized: false });
    return structuredResult({ taskId: item.id, status: ResultStatus.SUCCESS, /* … */ });
  } catch (err) {
    throw err;   // ❌ raw exception → coordinator must re-plan & re-ingest full context
  }
}
```

**✅ Resilient — `src/subagent-resilient.js`** (recover locally, escalate compactly)
```js
for (let i = 0; i < MAX_ATTEMPTS; i++) {
  try {
    const res = await this.service.execute(item, { normalized });
    return structuredResult({ status: attempt > 1 ? RECOVERED_LOCALLY : SUCCESS, /* … */ });
  } catch (err) {
    if (err instanceof TransientError  && attempt < MAX_ATTEMPTS) { await sleep(attempt*40); continue; } // 🛡️ retry
    if (err instanceof ValidationError && !normalized)            { normalized = true;     continue; } // 🔧 normalize
    return structuredResult({ status: ESCALATED_FATAL, errorContext: err.toContext(), /* … */ });       // 📤 escalate
  }
}
```

---

## 🧭 “How, What & Why” Visual Walkthrough

### 🎯 Step 0 — The core bottleneck
![Step 0](docs/step-images/step-0.svg)
- **🔍 What:** A coordinator that becomes a giant try/catch re-ingests the full context on every bubbled error.
- **💡 Why:** Re-ingestion is paid in input tokens — the dominant cost of over-escalation.
- **⚙️ How:** Keep recovery local; let the coordinator stay thin and cheap.

### 🧱 Step 1 — Typed errors as seams + structured escalation
![Step 1](docs/step-images/step-1.svg)
- **🔍 What:** Distinct error classes carry `recoverable` / `retryable` / `requiresInputFix` metadata.
- **💡 Why:** Branching on metadata (not strings) makes recovery predictable & testable.
- **⚙️ How:** Escalate via a `StructuredResult` — never a thrown stack trace.

### ⚙️ Step 2 — CLI benchmark, both worlds side-by-side
![Step 2](docs/step-images/step-2.svg)
- **🔍 What:** `node demo.js` runs the same workload through both subagents.
- **💡 Why:** Identical input → the only variable is the architecture.
- **⚙️ How:** One duck-typed coordinator aggregates metrics + token efficiency.

### 🖥️ Step 3 — The browser simulator
![Step 3](docs/step-images/step-3.svg)
- **🔍 What:** Vanilla HTML/CSS/JS animates counters & a streaming log in real time.
- **💡 Why:** Makes the architectural contrast visceral & interactive.
- **⚙️ How:** A scripted event timeline drives animated KPI tweens & progress bars.

### 🏆 Step 4 — System summary, by the numbers
![Step 4](docs/step-images/step-4.svg)
- **🔍 What:** −78% interventions, −92% coordinator tokens, 7/7 recoveries saved.
- **💡 Why:** Thin coordinator + local recovery = predictable, bounded, cheap.
- **⚙️ How:** Apply the six principles: retry, normalize, escalate-with-context.

---

## 📐 Architecture Diagrams

**Static structure (UML class):**
![UML class diagram](docs/uml-class.svg)

**Dynamic runtime flow (UML sequence):**
![UML sequence diagram](docs/uml-workflow.svg)

---

## 🧪 Verification

```bash
node demo.js
```

Expected verdict (deterministic — same every run):

```
🏆 VERDICT
  Coordinator interventions:  9  →  2   (-78%)
  Coordinator input tokens :  28,137  →  2,330   (-92%)
  Local recoveries         :   0  →  7
  Success rate             :  25%  →  83%

💡 The resilient subagent absorbs recoverable failures locally and escalates
   only unrecoverable ones as COMPACT structured results — so the coordinator
   ingests ~12x fewer input tokens.
```

---

## 📁 Project Layout

```
subagent-escalation-resilience/
├── .github/workflows/static.yml   # GitHub Pages deployment (Actions)
├── package.json                   # ESM ("type":"module"), scripts
├── demo.js                        # CLI runner + comparison tables + token scoreboard
├── index.html                     # Interactive web simulator
├── README.md
├── docs/
│   ├── uml-class.svg              # static class & interface structure
│   ├── uml-workflow.svg           # runtime sequence (recovery loops + escalation)
│   └── step-images/               # Step 0–4 “How, What & Why” illustrations
└── src/
    ├── domain.js                  # typed errors + StructuredResult + token model
    ├── infrastructure.js          # simulated flaky tool service
    ├── subagent-naive.js          # ❌ anti-pattern (raw bubbling)
    ├── subagent-resilient.js      # ✅ the answer (local recovery + structured escalation)
    ├── coordinator.js             # duck-typed orchestrator + metrics
    └── utils.js                   # sleep, Rng, ANSI-safe table renderer
```

---

## 🚀 Deployment

Static content is deployed automatically to **GitHub Pages** via [`.github/workflows/static.yml`](.github/workflows/static.yml) on every push to `main`.

- **Live site:** [https://rifaterdemsahin.github.io/subagent-escalation-resilience/](https://rifaterdemsahin.github.io/subagent-escalation-resilience/)
- **Source:** [https://github.com/rifaterdemsahin/subagent-escalation-resilience](https://github.com/rifaterdemsahin/subagent-escalation-resilience)

```bash
# enable Pages via Actions (one-time, after first push)
gh api -X POST /repos/rifaterdemsahin/subagent-escalation-resilience/pages -f build_type=workflow \
  || gh api -X PUT /repos/rifaterdemsahin/subagent-escalation-resilience/pages -f build_type=workflow
```

---

<details>
<summary>📏 The six architectural principles (cheat-sheet)</summary>

1. 🛡️ **Handle transient failures locally** — a bounded retry beats re-planning.
2. 🧱 **Typed errors as seams** — branch on metadata, not strings.
3. 📦 **Structured escalation** — return a result object, never a thrown trace.
4. 🪶 **Keep the coordinator thin** — every intervention re-ingests full context.
5. 🔌 **Honour a duck-typed contract** — `process(item) → StructuredResult`.
6. 📊 **Measure token economics** — input-token efficiency is the real currency.

</details>

---

<p align="center"><sub>🛡️ A Claude AI Architect exam demonstration · MIT · built with zero runtime dependencies.</sub></p>
