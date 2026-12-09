// The flat history (src/ui/HistoryFlow.svelte): every page of every tab in one
// time-ordered line, as a browser's own history shows it. This turns that line into the
// rows of the list (a heading per day) and the day marks of the scrubber.

import { dayLabel } from './session-list';

export type HistoryRow = { kind: 'day'; label: string; count: number } | { kind: 'page'; index: number };

export interface DayMark {
  label: string;
  /** Index of the day's newest page. */
  index: number;
  count: number;
}

export interface HistoryRows {
  rows: HistoryRow[];
  /** Row of each page, by its index. */
  rowOf: number[];
  days: DayMark[];
}

/** `times` newest first: the `lastAt` of each page. */
export function historyRows(times: number[], now = Date.now()): HistoryRows {
  const rows: HistoryRow[] = [];
  const rowOf: number[] = [];
  const days: DayMark[] = [];
  let head: Extract<HistoryRow, { kind: 'day' }> | undefined;
  times.forEach((t, index) => {
    const label = dayLabel(t, now);
    if (label !== head?.label) {
      head = { kind: 'day', label, count: 0 };
      rows.push(head);
      days.push({ label, index, count: 0 });
    }
    head.count++;
    days.at(-1)!.count++;
    rowOf.push(rows.length);
    rows.push({ kind: 'page', index });
  });
  return { rows, rowOf, days };
}

/** The day a page belongs to. */
export function dayOf(days: DayMark[], index: number): number {
  let lo = 0;
  let hi = days.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (days[mid].index <= index) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/**
 * The day marks that fit below the scrubber: each at least `minGap` (a fraction of the
 * track) right of the one before. The first day always shows.
 */
export function spacedMarks(days: DayMark[], total: number, minGap: number): { label: string; at: number }[] {
  const out: { label: string; at: number }[] = [];
  const span = Math.max(1, total - 1);
  for (const d of days) {
    const at = d.index / span;
    if (!out.length || at - out.at(-1)!.at >= minGap) out.push({ label: d.label, at });
  }
  return out;
}

/** One card of the history: a page, or several visits of the same page in a row. */
export interface Entry<D> {
  /** The latest of them. */
  doc: D;
  all: D[];
  dwellMs: number;
  starred: boolean;
}

/**
 * Reloads and going back and forth between two tabs of the same page shouldn't fill the
 * history: visits of one address that follow each other become one entry. `docs` newest
 * first; `pageOf` names the page (the address without its fragment).
 */
export function collapseRepeats<D extends { dwellMs?: number; starred?: boolean }>(docs: D[], pageOf: (d: D) => string): Entry<D>[] {
  const out: Entry<D>[] = [];
  let page: string | undefined;
  for (const d of docs) {
    const p = pageOf(d);
    const last = out.at(-1);
    if (last && p === page) {
      last.all.push(d);
      last.dwellMs += d.dwellMs ?? 0;
      last.starred ||= !!d.starred;
    } else out.push({ doc: d, all: [d], dwellMs: d.dwellMs ?? 0, starred: !!d.starred });
    page = p;
  }
  return out;
}
