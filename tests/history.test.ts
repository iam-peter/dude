// Rows and day marks of the flat history (src/ui/history.ts).
import { describe, expect, test } from 'vitest';
import { dayOf, historyRows, spacedMarks } from '@/ui/history';
import { dayLabel } from '@/ui/session-list';

const H = 3_600_000;
const NOW = new Date('2026-09-29T18:00:00').getTime();

describe('historyRows', () => {
  const times = [NOW - 1 * H, NOW - 2 * H, NOW - 30 * H, NOW - 31 * H, NOW - 32 * H, NOW - 80 * H];
  const h = historyRows(times, NOW);

  test('a heading per day, then its pages', () => {
    expect(h.rows.map((r) => (r.kind === 'day' ? `${r.label} (${r.count})` : r.index))).toEqual(['Today (2)', 0, 1, 'Yesterday (3)', 2, 3, 4, `${dayLabel(NOW - 80 * H, NOW)} (1)`, 5]);
    expect(h.rowOf).toEqual([1, 2, 4, 5, 6, 8]);
    expect(h.days.map((d) => [d.index, d.count])).toEqual([[0, 2], [2, 3], [5, 1]]);
  });

  test('dayOf finds the day of a page', () => {
    expect(times.map((_, i) => dayOf(h.days, i))).toEqual([0, 0, 1, 1, 1, 2]);
  });

  test('nothing recorded', () => {
    expect(historyRows([], NOW)).toEqual({ rows: [], rowOf: [], days: [] });
  });
});

describe('spacedMarks', () => {
  const days = [0, 2, 3, 50, 100].map((index) => ({ label: `d${index}`, index, count: 1 }));

  test('drops marks too close to the one before', () => {
    expect(spacedMarks(days, 101, 0.1).map((m) => m.label)).toEqual(['d0', 'd50', 'd100']);
    expect(spacedMarks(days, 101, 0.1).map((m) => m.at)).toEqual([0, 0.5, 1]);
  });

  test('a single page', () => {
    expect(spacedMarks(days.slice(0, 1), 1, 0.1)).toEqual([{ label: 'd0', at: 0 }]);
  });
});
