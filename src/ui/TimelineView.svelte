<!--
  Timeline (SPEC §8.2 item 6, C1): what was looked at, when, where and for how long. One day
  at a time; a lane per tab, a bar for every stretch a page was in front (the active tab
  of the focused window). Below: the day's sites and pages by time.

  The stretches come from a replay of the log (core/timeline.ts), like playback.
-->
<script lang="ts">
  import type { Span, Timeline } from '@/core/timeline';
  import type { Visit } from '@/core/model';
  import type { SearchDoc } from '@/search';
  import { shortUrl } from '@/core/describe';
  import { clock, dayKey, dayOfKey, dayStart, duration, hostColor, nextDay } from './format';
  import { dayTotals, fit, lanesOf, sliceSpans, ticks, totalsBy } from './timeline-day';
  import { ShotScope } from './shots';
  import DayPicker from './DayPicker.svelte';
  import { withoutHash } from '@/core/url';
  import HoverPreview from './HoverPreview.svelte';

  interface Props {
    tl: Timeline;
    /** The live counterpart of a replayed visit (ids can differ after a rebuild). */
    docOf: (v: Visit) => SearchDoc | undefined;
    /** With a search or filter running: the pages to pick out; the others fade. */
    matches?: (d: SearchDoc | undefined, v: Visit) => boolean;
    /** Where to start: a time, and the page looked for. */
    at?: { t: number; url?: string };
    onShow: (d: SearchDoc) => void;
    onOpen: (url: string, d?: SearchDoc) => void;
  }
  let { tl, docOf, matches, at, onShow, onOpen }: Props = $props();

  const LABEL_W = 190;
  const MIN_VIEW = 60_000;
  const PAGE_ROWS = 40;

  const visit = (s: Span): Visit | undefined => tl.st.visits[s.visitId];
  const hostOf = (url: string) => {
    try {
      return new URL(url).host.replace(/^www\./, '');
    } catch {
      return '';
    }
  };
  const spanHost = (s: Span) => hostOf(visit(s)?.url ?? '');

  // ---------------------------------------------------------------- the day
  const totals = $derived(dayTotals(tl.spans));
  const dayKeys = $derived([...totals.keys()].sort());
  // svelte-ignore state_referenced_locally
  let day = $state(dayStart(at?.t ?? tl.spans.at(-1)?.to ?? Date.now()));
  const dayEnd = $derived(nextDay(day));
  const spans = $derived(sliceSpans(tl.spans, day, dayEnd));
  const lanes = $derived(lanesOf(spans));
  const total = $derived(spans.reduce((n, s) => n + s.to - s.from, 0));
  const idx = $derived(dayKeys.indexOf(dayKey(day)));
  const prevKey = $derived(dayKeys.findLast((k) => k < dayKey(day)));
  const nextKey = $derived(dayKeys.find((k) => k > dayKey(day)));

  // ---------------------------------------------------------------- the view (zoom and pan)
  let view = $state({ from: 0, to: 1 });
  let bodyW = $state(1000);
  const W = $derived(Math.max(100, bodyW - LABEL_W));
  const x = (t: number) => ((t - view.from) / (view.to - view.from)) * W;
  function setView(from: number, to: number) {
    const len = Math.min(dayEnd - day, Math.max(MIN_VIEW, to - from));
    from = Math.max(day, Math.min(dayEnd - len, from));
    view = { from, to: from + len };
  }
  const fitView = () => (view = fit(spans, day, dayEnd));
  // a new day (or a new replay) starts fitted to its activity
  let fitted: string | undefined;
  $effect(() => {
    const key = `${day}|${tl.spans.length}`;
    if (key === fitted) return;
    fitted = key;
    fitView();
  });
  function zoom(factor: number, around = (view.from + view.to) / 2) {
    const len = (view.to - view.from) * factor;
    const k = (around - view.from) / (view.to - view.from);
    setView(around - k * len, around - k * len + len);
  }
  function reveal(s: Span) {
    if (s.from >= view.from && s.to <= view.to) return;
    const len = Math.max(view.to - view.from, (s.to - s.from) * 1.5);
    const mid = (s.from + s.to) / 2;
    setView(mid - len / 2, mid + len / 2);
  }
  const axis = $derived(ticks(view.from, view.to, W));
  const now = Date.now();

  // ---------------------------------------------------------------- selection
  const keyOf = (s: Span) => `${s.visitId}|${s.from}`;
  let selKey = $state<string | undefined>();
  const sel = $derived(spans.find((s) => keyOf(s) === selKey));
  const selVisit = $derived(sel && visit(sel));
  const selDoc = $derived(selVisit && docOf(selVisit));
  function select(s: Span | undefined) {
    selKey = s && keyOf(s);
    if (s) reveal(s);
  }
  function goDay(key: string | undefined) {
    if (!key) return;
    day = dayOfKey(key);
    selKey = undefined;
  }
  // Start on what was asked for: that page's stretch nearest to the time.
  let placed = false;
  $effect(() => {
    if (placed || !spans.length) return;
    placed = true;
    if (!at) return;
    const mine = at.url ? spans.filter((s) => visit(s)?.url === at.url) : [];
    const pool = mine.length ? mine : spans;
    const dist = (s: Span) => (at.t < s.from ? s.from - at.t : at.t > s.to ? at.t - s.to : 0);
    const best = pool.reduce((a, b) => (dist(b) < dist(a) ? b : a));
    selKey = keyOf(best);
  });

  // ---------------------------------------------------------------- highlighting
  let hostPick = $state<string | undefined>();
  const dim = (s: Span) => {
    const v = visit(s);
    if (!v) return true;
    if (hostPick && spanHost(s) !== hostPick) return true;
    return matches ? !matches(docOf(v), v) : false;
  };
  const matched = $derived(matches || hostPick ? spans.filter((s) => !dim(s)) : undefined);
  const matchedMs = $derived(matched?.reduce((n, s) => n + s.to - s.from, 0) ?? 0);

  // ---------------------------------------------------------------- sums
  const sites = $derived(totalsBy(spans, spanHost).slice(0, 10));
  // a page visited several times that day is one row
  const pageOf = (s: Span) => withoutHash(visit(s)?.url ?? '');
  const pages = $derived(totalsBy(matched ?? spans, pageOf));
  const laneTitle = (sessionId: string) => {
    const s = tl.st.sessions[sessionId];
    const v = (s?.cursorId && tl.st.visits[s.cursorId]) || (s?.rootId && tl.st.visits[s.rootId]) || undefined;
    return v ? v.title || shortUrl(v.url) : sessionId;
  };

  // ---------------------------------------------------------------- pointer: pan, zoom, pick
  let body = $state<HTMLElement>();
  $effect(() => {
    const el = body;
    if (!el) return;
    // not passive: the wheel zooms the day instead of scrolling the page
    const onWheel = (e: WheelEvent) => {
      const rect = el.getBoundingClientRect();
      const px = e.clientX - rect.left - LABEL_W;
      if (px < 0) return; // over the labels the page scrolls
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 33 : 1;
      if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        const d = ((e.shiftKey ? e.deltaY || e.deltaX : e.deltaX) * unit * (view.to - view.from)) / W;
        setView(view.from + d, view.to + d);
      } else zoom(Math.exp(e.deltaY * unit * 0.0015), view.from + (px / W) * (view.to - view.from));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  });

  let drag: { x: number; from: number; to: number; moved: boolean; key?: string } | null = null;
  let dragging = $state(false);
  function down(e: PointerEvent) {
    if (e.button !== 0 || (e.target as HTMLElement).closest('.label')) return;
    const bar = (e.target as HTMLElement).closest<HTMLElement>('[data-k]');
    drag = { x: e.clientX, from: view.from, to: view.to, moved: false, key: bar?.dataset.k };
    body?.setPointerCapture(e.pointerId);
  }
  function move(e: PointerEvent) {
    if (!drag) return;
    const dx = e.clientX - drag.x;
    if (!drag.moved && Math.abs(dx) < 4) return;
    drag.moved = true;
    dragging = true;
    hover = undefined;
    const d = (-dx * (drag.to - drag.from)) / W;
    setView(drag.from + d, drag.to + d);
  }
  let openable: string | undefined; // the bar the last click hit (a double-click opens it)
  function up() {
    if (!drag) return;
    const d = drag;
    drag = null;
    dragging = false;
    openable = d.moved ? undefined : d.key;
    if (!d.moved && d.key) selKey = d.key;
  }
  function dbl() {
    const s = spans.find((x) => keyOf(x) === openable);
    const v = s && visit(s);
    if (v) onOpen(v.url, docOf(v));
  }

  let hover = $state<{ s: Span; x: number; y: number }>();
  const hoverVisit = $derived(hover && visit(hover.s));

  function key(e: KeyboardEvent) {
    const t = e.target as HTMLElement;
    if (!spans.length || e.ctrlKey || e.metaKey || e.altKey || t.closest('input, select, textarea')) return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      const pool = matched ?? spans;
      const i = sel ? pool.indexOf(sel) : -1;
      const next = e.key === 'ArrowRight' ? (pool[i + 1] ?? pool.at(-1)) : i < 0 ? pool.at(-1) : (pool[i - 1] ?? pool[0]);
      select(next);
    } else if (e.key === 'Enter' && selVisit && !t.closest('button, a')) onOpen(selVisit.url, selDoc);
    else if (e.key === '+' || e.key === '=') zoom(0.6);
    else if (e.key === '-') zoom(1 / 0.6);
    else return;
    e.preventDefault();
  }

  // ---------------------------------------------------------------- the selected page's picture
  const shots = new ShotScope();
  $effect(() => () => shots.dispose());
  let thumb = $state<{ id: string; url: string }>();
  const selShot = $derived(selVisit?.screenshots.at(-1)?.id);
  $effect(() => {
    const id = selShot;
    shots.keepOnly(id ? [id] : []);
    if (id) shots.url(id).then((u) => u && id === selShot && (thumb = { id, url: u }));
  });
  const selPage = $derived(sel && pages.find((p) => p.key === pageOf(sel)));
</script>

<svelte:window onkeydown={key} />

<div class="tlv">
  {#if !tl.spans.length}
    <p class="none">No viewing times yet. dude notes which page is in front while you browse; pages recorded before, or imported from the browser's history, have no times.</p>
  {:else}
    <header>
      <div class="nav">
        <button class="step" onclick={() => goDay(prevKey)} disabled={!prevKey} aria-label="Previous day with activity" title="Previous day with activity">‹</button>
        <DayPicker counts={totals} value={dayKey(day)} onPick={goDay} describe={(ms) => `looked at ${duration(ms)}`} />
        <button class="step" onclick={() => goDay(nextKey)} disabled={!nextKey} aria-label="Next day with activity" title="Next day with activity">›</button>
      </div>
      <p class="sum">
        {#if idx < 0}Nothing was looked at on this day.
        {:else}
          <strong>{duration(total)}</strong> looked at · {new Set(spans.map((s) => s.visitId)).size} pages · {lanes.length} tab{lanes.length === 1 ? '' : 's'}
          {#if matched}· <span class="hit">{duration(matchedMs)} match{hostPick ? ` (${hostPick})` : ''}</span>{/if}
        {/if}
      </p>
      <div class="zoom">
        <button onclick={fitView} title="Show all of the day's activity">Fit</button>
        <button onclick={() => setView(day, dayEnd)} title="Midnight to midnight">Whole day</button>
        <button onclick={() => zoom(1 / 0.6)} aria-label="Zoom out" title="Zoom out (−)">−</button>
        <button onclick={() => zoom(0.6)} aria-label="Zoom in" title="Zoom in (+)">+</button>
      </div>
    </header>

    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="body" class:dragging bind:this={body} bind:clientWidth={bodyW} onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up} ondblclick={dbl}>
      <div class="lane axis">
        <span class="label"></span>
        <div class="track">
          {#each axis as t (t)}<span class="tick" style:left="{x(t)}px">{clock(t)}</span>{/each}
        </div>
      </div>
      {#each lanes as lane (lane.sessionId)}
        <div class="lane">
          <span class="label" title={laneTitle(lane.sessionId)}><span class="lt">{laneTitle(lane.sessionId)}</span><span class="ld">{duration(lane.ms)}</span></span>
          <div class="track">
            {#each axis as t (t)}<span class="line" style:left="{x(t)}px"></span>{/each}
            {#if now >= view.from && now < view.to}<span class="nowline" style:left="{x(now)}px"></span>{/if}
            {#each spans as s (keyOf(s))}
              {#if s.sessionId === lane.sessionId && s.to > view.from && s.from < view.to}
                {@const v = visit(s)}
                {@const left = Math.max(-2, x(s.from))}
                {@const w = Math.max(2, Math.min(W + 2, x(s.to)) - left)}
                <span
                  class="bar"
                  class:dim={dim(s)}
                  class:on={keyOf(s) === selKey}
                  data-k={keyOf(s)}
                  style:left="{left}px"
                  style:width="{w}px"
                  style:background={hostColor(spanHost(s))}
                  onpointerenter={(e) => !drag && (hover = { s, x: e.clientX, y: e.clientY })}
                  onpointermove={(e) => !drag && (hover = { s, x: e.clientX, y: e.clientY })}
                  onpointerleave={() => (hover = undefined)}>{#if w > 56}{v?.title || shortUrl(v?.url ?? '')}{/if}</span
                >
              {/if}
            {/each}
          </div>
        </div>
      {:else}
        <p class="none pad">Pick another day: ‹ and › step through the days with activity.</p>
      {/each}
    </div>
    <p class="hint">wheel to zoom · drag or Shift+wheel to move · ← → step through the stretches · double-click opens the page</p>

    {#if sel && selVisit}
      <section class="sel">
        {#if selShot}{#if thumb?.id === selShot}<img src={thumb.url} alt="" />{:else}<span class="ph"></span>{/if}{/if}
        <div class="sel-text">
          <h2>{selVisit.title || shortUrl(selVisit.url)}</h2>
          <p class="url">{shortUrl(selVisit.url)}</p>
          <p>
            {clock(sel.from)} – {clock(sel.to)} · looked at <strong>{duration(sel.to - sel.from)}</strong>
            {#if selPage && selPage.times > 1}· {duration(selPage.ms)} on this day in {selPage.times} stretches{/if}
            · in the tab “{laneTitle(sel.sessionId)}”
          </p>
        </div>
        <div class="sel-tools">
          <button onclick={() => onOpen(selVisit.url, selDoc)}>Open</button>
          {#if selDoc}<button onclick={() => onShow(selDoc)} title="Show this page in the graph of its tab">Show in its tab</button>{/if}
        </div>
      </section>
    {/if}

    {#if sites.length}
      <div class="sites" aria-label="Sites of the day by time">
        {#each sites as t (t.key)}
          <button class:on={hostPick === t.key} onclick={() => (hostPick = hostPick === t.key ? undefined : t.key)} title="Pick out this site in the timeline">
            <i style:background={hostColor(t.key)}></i>{t.key || 'other'} <span>{duration(t.ms)}</span>
          </button>
        {/each}
      </div>
    {/if}

    {#if pages.length}
      <h3>Pages by time{matched ? ' (matching)' : ''}</h3>
      <ol class="pages">
        {#each pages.slice(0, PAGE_ROWS) as p (p.key)}
          {@const v = visit(p.first)}
          {#if v}
            <li>
              <button class:on={!!sel && pageOf(sel) === p.key} onclick={() => select(p.first)}>
                <i style:background={hostColor(hostOf(v.url))}></i>
                <span class="pt">{v.title || shortUrl(v.url)}</span>
                <span class="ph2">{hostOf(v.url)}</span>
                <span class="meter"><span style:width="{(p.ms / pages[0].ms) * 100}%"></span></span>
                <span class="pn">{p.times > 1 ? `${p.times}×` : ''}</span>
                <span class="pd">{duration(p.ms)}</span>
              </button>
            </li>
          {/if}
        {/each}
      </ol>
      {#if pages.length > PAGE_ROWS}<p class="hint">… and {pages.length - PAGE_ROWS} more pages</p>{/if}
    {/if}
  {/if}
</div>

{#if hover && hoverVisit}
  <HoverPreview
    shotId={hoverVisit.screenshots.at(-1)?.id}
    title={hoverVisit.title || shortUrl(hoverVisit.url)}
    lines={[hostOf(hoverVisit.url), `${clock(hover.s.from)} – ${clock(hover.s.to)} · ${duration(hover.s.to - hover.s.from)}`]}
    x={hover.x}
    y={hover.y}
  />
{/if}

<style>
  .tlv {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .none {
    opacity: 0.7;
    max-width: 60ch;
  }
  .none.pad {
    padding: 14px;
    margin: 0;
  }
  header {
    display: flex;
    align-items: center;
    gap: 14px;
    flex-wrap: wrap;
  }
  .nav,
  .zoom {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .sum {
    flex: 1;
    margin: 0;
    min-width: 200px;
  }
  .hit {
    color: #2f7de1;
    font-weight: 600;
  }
  .step,
  .zoom button {
    font: inherit;
    font-size: 12px;
    min-width: 24px;
    padding: 3px 8px;
    border-radius: 6px;
    border: 1px solid color-mix(in srgb, CanvasText 20%, transparent);
    background: Canvas;
    color: CanvasText;
    cursor: pointer;
  }
  .step:disabled {
    opacity: 0.35;
    cursor: default;
  }

  .body {
    border: 1px solid color-mix(in srgb, CanvasText 12%, transparent);
    border-radius: 8px;
    overflow: hidden;
    cursor: grab;
    user-select: none;
    touch-action: pan-y;
  }
  .body.dragging {
    cursor: grabbing;
  }
  .lane {
    display: flex;
    height: 30px;
    border-top: 1px solid color-mix(in srgb, CanvasText 7%, transparent);
  }
  .lane.axis {
    height: 22px;
    border-top: none;
    background: color-mix(in srgb, CanvasText 4%, Canvas);
  }
  .label {
    flex: none;
    width: 190px;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 0 8px;
    font-size: 12px;
    cursor: default;
    border-right: 1px solid color-mix(in srgb, CanvasText 10%, transparent);
    background: color-mix(in srgb, CanvasText 2%, Canvas);
  }
  .lt {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .ld {
    flex: none;
    opacity: 0.6;
    font-size: 11px;
    font-variant-numeric: tabular-nums;
  }
  .track {
    position: relative;
    flex: 1;
    min-width: 0;
    overflow: hidden;
  }
  .tick {
    position: absolute;
    top: 0;
    padding-left: 4px;
    line-height: 22px;
    font-size: 10.5px;
    opacity: 0.65;
    white-space: nowrap;
    border-left: 1px solid color-mix(in srgb, CanvasText 30%, transparent);
    font-variant-numeric: tabular-nums;
  }
  .line {
    position: absolute;
    top: 0;
    bottom: 0;
    border-left: 1px solid color-mix(in srgb, CanvasText 7%, transparent);
  }
  .nowline {
    position: absolute;
    top: 0;
    bottom: 0;
    border-left: 1px solid #c0392b;
  }
  .bar {
    position: absolute;
    top: 4px;
    height: 22px;
    box-sizing: border-box;
    border-radius: 3px;
    padding: 0 5px;
    font-size: 11px;
    line-height: 22px;
    color: #fff;
    text-shadow: 0 0 2px rgb(0 0 0 / 0.5);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    cursor: pointer;
    box-shadow: inset 0 0 0 1px rgb(0 0 0 / 0.18);
  }
  .bar.dim {
    opacity: 0.18;
  }
  .bar.on {
    outline: 2px solid CanvasText;
    outline-offset: 1px;
    z-index: 1;
  }
  .hint {
    margin: -4px 0 0;
    font-size: 11px;
    opacity: 0.55;
  }

  .sel {
    display: flex;
    gap: 12px;
    align-items: center;
    padding: 8px;
    border-radius: 8px;
    background: color-mix(in srgb, #2f7de1 8%, Canvas);
    border: 1px solid color-mix(in srgb, #2f7de1 30%, transparent);
  }
  .sel img,
  .sel .ph {
    flex: none;
    width: 144px;
    aspect-ratio: 16 / 10;
    object-fit: cover;
    object-position: top left;
    border-radius: 5px;
    background: color-mix(in srgb, CanvasText 8%, Canvas);
  }
  .sel-text {
    flex: 1;
    min-width: 0;
  }
  .sel h2 {
    font-size: 15px;
    margin: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .sel p {
    margin: 2px 0 0;
    font-size: 12px;
  }
  .sel .url {
    opacity: 0.65;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .sel-tools {
    flex: none;
    display: flex;
    gap: 6px;
  }
  .sel-tools button {
    font: inherit;
    font-size: 12px;
    padding: 4px 10px;
    border-radius: 6px;
    border: 1px solid color-mix(in srgb, #2f7de1 45%, transparent);
    background: color-mix(in srgb, #2f7de1 10%, Canvas);
    color: CanvasText;
    cursor: pointer;
  }

  .sites {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .sites button {
    all: unset;
    cursor: pointer;
    display: flex;
    align-items: center;
    gap: 5px;
    padding: 2px 8px;
    border-radius: 12px;
    font-size: 12px;
    border: 1px solid color-mix(in srgb, CanvasText 15%, transparent);
  }
  .sites button.on {
    border-color: #2f7de1;
    background: color-mix(in srgb, #2f7de1 14%, transparent);
  }
  .sites button:focus-visible,
  .pages button:focus-visible {
    outline: 2px solid #2f7de1;
  }
  .sites span {
    opacity: 0.6;
  }
  i {
    flex: none;
    width: 9px;
    height: 9px;
    border-radius: 2px;
  }
  h3 {
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    opacity: 0.6;
    margin: 4px 0 -4px;
  }
  .pages {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .pages button {
    all: unset;
    cursor: pointer;
    box-sizing: border-box;
    width: 100%;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 3px 6px;
    border-radius: 5px;
  }
  .pages button:hover {
    background: color-mix(in srgb, CanvasText 6%, transparent);
  }
  .pages button.on {
    background: color-mix(in srgb, #2f7de1 14%, transparent);
  }
  .pt {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .ph2 {
    flex: none;
    width: 160px;
    font-size: 11.5px;
    opacity: 0.6;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .meter {
    flex: none;
    width: 120px;
    height: 6px;
    border-radius: 3px;
    background: color-mix(in srgb, CanvasText 8%, transparent);
    overflow: hidden;
  }
  .meter span {
    display: block;
    height: 100%;
    background: #2f7de1;
  }
  .pn {
    flex: none;
    width: 30px;
    text-align: right;
    font-size: 11.5px;
    opacity: 0.6;
  }
  .pd {
    flex: none;
    width: 76px;
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
</style>
