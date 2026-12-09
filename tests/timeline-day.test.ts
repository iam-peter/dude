// Days, lanes and sums of the timeline view (src/ui/timeline-day.ts), the most-read list
// (src/ui/stats.ts) and the history's repeats (src/ui/history.ts).
import { describe, expect, test } from 'vitest';
import type { Span } from '@/core/timeline';
import type { SearchDoc } from '@/search';
import { dayTotals, fit, lanesOf, sliceSpans, ticks, totalsBy } from '@/ui/timeline-day';
import { dayKey, dayStart, duration, nextDay } from '@/ui/format';
import { topPages } from '@/ui/stats';
import { collapseRepeats } from '@/ui/history';

const MIN = 60_000;
const DAY = new Date('2026-09-29T00:00:00').getTime();
const at = (h: number, m = 0) => DAY + h * 60 * MIN + m * MIN;
const span = (visitId: string, sessionId: string, from: number, to: number): Span => ({ visitId, sessionId, from, to });

describe('timeline days', () => {
  const spans = [span('a', 's1', at(9), at(9, 30)), span('b', 's2', at(9, 30), at(10)), span('a', 's1', at(10), at(10, 10)), span('c', 's1', at(23, 50), at(24, 20))];

  test('time per day; a stretch across midnight counts on both', () => {
    expect([...dayTotals(spans)].map(([k, ms]) => [k, ms / MIN])).toEqual([['2026-09-29', 80], ['2026-09-30', 20]]);
  });

  test('a day\'s stretches are clipped to it', () => {
    const day = sliceSpans(spans, DAY, nextDay(DAY));
    expect(day.at(-1)).toEqual(span('c', 's1', at(23, 50), at(24)));
    expect(sliceSpans(spans, nextDay(DAY), nextDay(nextDay(DAY)))).toEqual([span('c', 's1', at(24), at(24, 20))]);
  });

  test('lanes in the order the tabs were first looked at, sums longest first', () => {
    const day = sliceSpans(spans, DAY, nextDay(DAY));
    expect(lanesOf(day).map((l) => [l.sessionId, l.ms / MIN])).toEqual([['s1', 50], ['s2', 30]]);
    expect(totalsBy(day, (s) => s.visitId).map((t) => [t.key, t.ms / MIN, t.times])).toEqual([['a', 40, 2], ['b', 30, 1], ['c', 10, 1]]);
  });

  test('ticks fall on round times, far enough apart', () => {
    expect(ticks(at(9, 3), at(10, 3), 600).map((t) => (t - DAY) / MIN)).toEqual([550, 560, 570, 580, 590, 600]);
    expect(ticks(DAY, nextDay(DAY), 800).length).toBe(8); // every 3 h
  });

  test('fit shows the activity with some air, never less than the minimum, within the day', () => {
    const f = fit([span('a', 's', at(9), at(9, 1))], DAY, nextDay(DAY));
    expect((f.to - f.from) / MIN).toBe(10);
    expect(fit([span('a', 's', DAY, DAY + MIN)], DAY, nextDay(DAY)).from).toBe(DAY);
    expect(fit([], DAY, nextDay(DAY))).toEqual({ from: DAY, to: nextDay(DAY) });
  });

  test('formatting', () => {
    expect([duration(45_000), duration(6 * MIN), duration(72 * MIN), duration(120 * MIN)]).toEqual(['45 s', '6 min', '1 h 12 min', '2 h']);
    expect(dayKey(at(23, 59))).toBe('2026-09-29');
    expect(dayStart(at(13))).toBe(DAY);
  });
});

const doc = (id: string, url: string, lastAt: number, dwellMs = 0, extra: Partial<SearchDoc> = {}): SearchDoc => ({ id, sessionId: 's', url, host: new URL(url).host, firstAt: lastAt, lastAt, dwellMs, inherited: false, ...extra });

describe('most read', () => {
  const docs = [doc('1', 'https://a.org/x', 1, 5000), doc('2', 'https://a.org/x#top', 3, 1000), doc('3', 'https://a.org/y', 2, 7000), doc('4', 'https://b.org/', 4, 2000)];

  test('per page: visits and time add up, the fragment doesn\'t count', () => {
    expect(topPages(docs, 'page', 'time').map((r) => [r.key, r.visits, r.dwellMs, r.doc.id])).toEqual([['https://a.org/y', 1, 7000, '3'], ['https://a.org/x', 2, 6000, '2'], ['https://b.org/', 1, 2000, '4']]);
    expect(topPages(docs, 'page', 'visits')[0].key).toBe('https://a.org/x');
  });

  test('per site', () => {
    expect(topPages(docs, 'site', 'time').map((r) => [r.key, r.visits, r.pages, r.dwellMs])).toEqual([['a.org', 3, 2, 13000], ['b.org', 1, 1, 2000]]);
  });
});

describe('history repeats', () => {
  test('visits of one page in a row are one entry; apart, they stay two', () => {
    const docs = [doc('5', 'https://a.org/x', 5, 1000), doc('4', 'https://a.org/x', 4, 2000, { starred: true }), doc('3', 'https://b.org/', 3), doc('2', 'https://a.org/x', 2, 500)];
    const e = collapseRepeats(docs, (d) => d.url);
    expect(e.map((x) => [x.doc.id, x.all.length, x.dwellMs, x.starred])).toEqual([['5', 2, 3000, true], ['3', 1, 0, false], ['2', 1, 500, false]]);
  });
});
