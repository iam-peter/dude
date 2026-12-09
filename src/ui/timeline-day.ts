// The timeline view (src/ui/TimelineView.svelte): which page was looked at when, and for
// how long. The stretches come from the replayed log (core/timeline.ts); this cuts them
// into days, lanes and sums.

import type { Span } from '@/core/timeline';
import { dayKey, dayStart, nextDay } from './format';

/** Time looked at per day (YYYY-MM-DD); a stretch across midnight counts on both days. */
export function dayTotals(spans: Span[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const s of spans) {
    for (let from = s.from; from < s.to; ) {
      const end = Math.min(s.to, nextDay(dayStart(from)));
      out.set(dayKey(from), (out.get(dayKey(from)) ?? 0) + end - from);
      from = end;
    }
  }
  return out;
}

/** The stretches within [start, end), clipped to it. */
export function sliceSpans(spans: Span[], start: number, end: number): Span[] {
  const out: Span[] = [];
  for (const s of spans) {
    if (s.to <= start || s.from >= end) continue;
    out.push(s.from >= start && s.to <= end ? s : { ...s, from: Math.max(s.from, start), to: Math.min(s.to, end) });
  }
  return out;
}

export interface Lane {
  sessionId: string;
  ms: number;
}

/** One lane per tab, in the order they were first looked at. */
export function lanesOf(spans: Span[]): Lane[] {
  const lanes = new Map<string, Lane>();
  for (const s of spans) {
    let l = lanes.get(s.sessionId);
    if (!l) lanes.set(s.sessionId, (l = { sessionId: s.sessionId, ms: 0 }));
    l.ms += s.to - s.from;
  }
  return [...lanes.values()];
}

export interface Total {
  key: string;
  ms: number;
  /** Number of separate stretches. */
  times: number;
  first: Span;
}

/** Time per key (a page, a site), longest first. */
export function totalsBy(spans: Span[], keyOf: (s: Span) => string | undefined): Total[] {
  const out = new Map<string, Total>();
  for (const s of spans) {
    const key = keyOf(s);
    if (key === undefined) continue;
    const t = out.get(key);
    if (t) {
      t.ms += s.to - s.from;
      t.times++;
    } else out.set(key, { key, ms: s.to - s.from, times: 1, first: s });
  }
  return [...out.values()].sort((a, b) => b.ms - a.ms);
}

const MIN = 60_000;
const STEPS = [MIN, 2 * MIN, 5 * MIN, 10 * MIN, 15 * MIN, 30 * MIN, 60 * MIN, 120 * MIN, 180 * MIN, 360 * MIN];

/** Axis ticks for [from, to) drawn `width` px wide: on round times, at least `minPx` apart. */
export function ticks(from: number, to: number, width: number, minPx = 80): number[] {
  if (to <= from || width <= 0) return [];
  const msPerPx = (to - from) / width;
  const step = STEPS.find((s) => s / msPerPx >= minPx) ?? STEPS.at(-1)!;
  const day = dayStart(from);
  const out: number[] = [];
  for (let t = day + Math.ceil((from - day) / step) * step; t < to; t += step) out.push(t);
  return out;
}

/** The view that shows all of `spans` with a little air, at least `minMs` wide, within the day. */
export function fit(spans: Span[], start: number, end: number, minMs = 10 * MIN): { from: number; to: number } {
  if (!spans.length) return { from: start, to: end };
  let from = Math.min(...spans.map((s) => s.from));
  let to = Math.max(...spans.map((s) => s.to));
  const pad = Math.max((to - from) * 0.03, (minMs - (to - from)) / 2);
  from = Math.max(start, from - pad);
  to = Math.min(end, to + pad);
  return { from, to };
}
