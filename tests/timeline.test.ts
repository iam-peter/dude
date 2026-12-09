import { describe, expect, test } from 'vitest';
import { buildTimeline, delayAfter, frameAt, scoped } from '@/core/timeline';
import { shortUrl } from '@/core/describe';
import { observationsOf } from './s1-fixtures';
import type { Observation } from '@/core/observations';

const story = (browser: string, scenario: string) => {
  const tl = buildTimeline(observationsOf(browser, scenario));
  return tl.steps.map((s) => `${s.kind}${s.dir ? ':' + s.dir : ''} ${s.visitId ? shortUrl(tl.st.visits[s.visitId].url) : ''}`.trim());
};

describe('playback timeline (SPEC §10)', () => {
  test('branch: pages appear in order, back moves are their own steps', () => {
    expect(story('chromium', 'branch')).toEqual(['visit /a', 'visit /b', 'visit /c', 'move:back /b', 'visit /d', 'move:back /b', 'move:back /a']);
  });

  test('a folded redirect is one page, not two', () => {
    // /rjs commits first and is folded into /c afterwards; playback shows the final page.
    expect(story('chromium', 'redirect-js')).toEqual(['visit /a', 'visit /c', 'move:back /a']);
  });

  test('restore: the provisional session never shows up; the restored tab continues its own lane', () => {
    const tl = buildTimeline(observationsOf('firefox', 'close-restore'));
    expect(new Set(tl.steps.map((s) => s.sessionId))).toEqual(new Set(['s1']));
  });

  test('family scope: the source tab and the tabs opened from it are lanes in order', () => {
    const tl = buildTimeline(observationsOf('chromium', 'target-blank'));
    const src = tl.steps[0].sessionId;
    const { lanes, steps } = scoped(tl, 'family', src);
    expect(lanes.length).toBe(3);
    expect(lanes[0]).toBe(src);
    expect(steps.every((s) => lanes.includes(s.sessionId))).toBe(true);
  });

  test('spans: the stretches a page was looked at add up to its dwell time', () => {
    const U = (p: string) => `http://localhost:8765${p}`;
    const commit = (t: number, tabId: number, path: string): Observation => ({ type: 'nav.committed', t, tabId, url: U(path), transitionType: 'typed', qualifiers: [] });
    const tl = buildTimeline([
      // the wake says which tab of which window is on screen
      { type: 'recorder.wake', t: 0, tabs: [{ tabId: 1, windowId: 1, index: 0, url: U('/a'), active: true }, { tabId: 2, windowId: 1, index: 1, url: U('/x') }], focusedWindowId: 1 },
      commit(10_000, 1, '/b'),
      { type: 'tab.updated', t: 10_500, tabId: 1, url: U('/b'), title: 'B' }, // cuts the stretch, which is joined again
      { type: 'tab.activated', t: 30_000, tabId: 2, windowId: 1 },
      { type: 'window.focus', t: 40_000, windowId: -1 }, // away for a minute
      { type: 'window.focus', t: 100_000, windowId: 1 },
      { type: 'tab.activated', t: 105_000, tabId: 1, windowId: 1 },
      commit(110_000, 1, '/c'),
    ]);
    const path = (id: string) => shortUrl(tl.st.visits[id].url);
    expect(tl.spans.map((s) => `${path(s.visitId)} ${s.from / 1000}-${s.to / 1000}`)).toEqual(['/a 0-10', '/b 10-30', '/x 30-40', '/x 100-105', '/b 105-110']);
    const sum = new Map<string, number>();
    for (const s of tl.spans) sum.set(s.visitId, (sum.get(s.visitId) ?? 0) + s.to - s.from);
    for (const v of Object.values(tl.st.visits)) expect(sum.get(v.id) ?? 0).toBe(v.dwellMs);
    for (const s of tl.spans) expect(tl.st.visits[s.visitId].sessionId).toBe(s.sessionId);
  });

  test('spans: no time counts while the browser was closed or the user away', () => {
    const U = (p: string) => `http://localhost:8765${p}`;
    const H = 3_600_000;
    const wake = (t: number, idle?: 'idle' | 'locked'): Observation => ({ type: 'recorder.wake', t, tabs: [{ tabId: 1, windowId: 1, index: 0, url: U('/a'), active: true }], focusedWindowId: 1, idle });
    const tl = buildTimeline([
      wake(0),
      { type: 'recorder.alive', t: 600_000 }, // heartbeats keep a quiet page counting
      { type: 'recorder.alive', t: 1_200_000 },
      wake(6 * H), // browser closed after the last heartbeat, started again hours later
      { type: 'idle', t: 6 * H + 60_000, state: 'locked' },
      { type: 'recorder.alive', t: 6 * H + 600_000 },
      { type: 'idle', t: 6 * H + 900_000, state: 'active' },
      { type: 'tab.updated', t: 6 * H + 960_000, tabId: 1, url: U('/a'), title: 'A' },
      wake(7 * H, 'locked'), // started while the screen is locked
      { type: 'tab.updated', t: 7 * H + 60_000, tabId: 1, url: U('/a'), title: 'A' },
    ]);
    const secs = tl.spans.map((s) => [s.from / 1000, s.to / 1000]);
    expect(secs).toEqual([[0, 1200], [6 * 3600, 6 * 3600 + 60], [6 * 3600 + 900, 6 * 3600 + 960]]);
    const [v] = Object.values(tl.st.visits);
    expect(v.dwellMs).toBe((1200 + 60 + 60) * 1000);
  });

  test('frame: what is visible after a step', () => {
    const tl = buildTimeline(observationsOf('chromium', 'branch'));
    const { steps } = scoped(tl, 'session', tl.steps[0].sessionId);
    const f = frameAt(steps, 3); // a, b, c, back to b
    expect([...f.visible].map((v) => shortUrl(tl.st.visits[v].url))).toEqual(['/a', '/b', '/c']);
    expect(shortUrl(tl.st.visits[f.cursors.get(steps[0].sessionId)!].url)).toBe('/b');
  });

  test('delays: real gaps, idle compressed to 2 s, divided by speed', () => {
    const steps = [0, 50, 700, 60_000].map((t) => ({ t, kind: 'visit' as const, sessionId: 's' }));
    expect([0, 1, 2].map((k) => delayAfter(steps, k, 1))).toEqual([120, 650, 2000]);
    expect(delayAfter(steps, 2, 4)).toBe(500);
  });
});
