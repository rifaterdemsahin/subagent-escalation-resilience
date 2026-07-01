/**
 * utils.js — Foundation helpers (zero dependencies).
 *
 * Pure utilities for latency simulation, formatting, deterministic pseudo-random
 * generation, and lightweight ASCII table rendering used by the CLI demo runner.
 * Importing nothing keeps it at the very bottom of the dependency chain.
 */

/** Promise-based sleep that simulates I/O / network latency. */
export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Clamp a number into the inclusive [min, max] range. */
export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/**
 * Deterministic Linear Congruential Generator so the simulated workload is
 * fully reproducible across runs (no flaky demo output).
 */
export class Rng {
  constructor(seed = 0xC0FFEE) {
    this.state = seed >>> 0;
  }
  next() {
    // Numerical Recipes constants
    this.state = (Math.imul(this.state, 1664525) + 1013904223) >>> 0;
    return this.state / 0xffffffff;
  }
  int(min, max) {
    return Math.floor(this.next() * (max - min + 1)) + min;
  }
  jitter(base, spread) {
    return base + this.int(-spread, spread);
  }
}

/** Format a millisecond duration compactly (e.g. `412ms`, `1.3s`). */
export function formatMs(ms) {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

/** Format a count with thousands separators. */
export function formatInt(n) {
  return Math.round(n).toLocaleString('en-US');
}

/** Strip ANSI escape sequences so visual width can be measured correctly. */
export function stripAnsi(str) {
  return String(str ?? '').replace(/\u001b\[[0-9;]*m/g, '');
}

/** Visible length of a string (ignoring ANSI colour codes). */
export function visLen(str) {
  return stripAnsi(str).length;
}

/** Pad/truncate a string to an exact visible width (ANSI-safe). */
export function pad(str, width, align = 'left') {
  const s = String(str ?? '');
  const visible = stripAnsi(s);
  if (visible.length > width) {
    return visible.slice(0, Math.max(0, width - 1)) + '…';
  }
  const fill = ' '.repeat(width - visible.length);
  return align === 'right' ? fill + s : s + fill;
}

/** Centre a string within a fixed width. */
export function center(str, width) {
  const s = String(str ?? '');
  if (s.length >= width) return s.slice(0, width);
  const left = Math.floor((width - s.length) / 2);
  return ' '.repeat(left) + s + ' '.repeat(width - s.length - left);
}

/** Repeat a character/substring to build a separator line. */
export function line(char = '─', width = 1) {
  return char.repeat(width);
}

/**
 * Render a 2-D matrix as an aligned ASCII table with an optional title bar and
 * a total/footer row. Columns are auto-sized to their widest cell.
 *
 * @param {string} title
 * @param {string[]} headers
 * @param {string[][]} rows
 * @param {{footerLabel?:string, footer?:string[]}} [opts]
 * @returns {string}
 */
export function table(title, headers, rows, opts = {}) {
  // Include the footer in width calculation so nothing gets truncated.
  const measureRows = opts.footer ? [...rows, opts.footer] : rows;
  const widths = headers.map((h, i) =>
    Math.max(visLen(h), ...measureRows.map((r) => visLen(r[i] ?? '')))
  );
  const sep = '─';
  const top = '┌' + widths.map((w) => sep.repeat(w + 2)).join('┬') + '┐';
  const mid = '├' + widths.map((w) => sep.repeat(w + 2)).join('┼') + '┤';
  const bot = '└' + widths.map((w) => sep.repeat(w + 2)).join('┴') + '┘';

  const renderRow = (cells) =>
    '│ ' + cells.map((c, i) => pad(c, widths[i])).join(' │ ') + ' │';

  const out = [];
  if (title) {
    const inner = widths.reduce((a, w) => a + w + 2, 0) + (widths.length - 1);
    out.push('┌' + sep.repeat(inner) + '┐');
    out.push('│ ' + pad(title, inner - 1) + '│');
    out.push(mid);
    out.push(renderRow(headers));
    out.push(mid);
  } else {
    out.push(top, renderRow(headers), mid);
  }
  for (const r of rows) out.push(renderRow(r));
  if (opts.footer) {
    out.push(mid);
    out.push(renderRow(opts.footer));
  }
  out.push(bot);
  return out.join('\n');
}

/** Deep clone a JSON-serialisable value (for deterministic workload seeding). */
export function clone(value) {
  return JSON.parse(JSON.stringify(value));
}
