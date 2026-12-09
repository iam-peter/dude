<!--
  Flat history (SPEC §8.2 item 5): every page of every tab in one line, newest first, the
  way a browser's own history lists them — with the screenshots as a row of cards to flip
  through, and the list below. Scrub with the slider, the wheel, a drag or the arrow keys.

  Only the cards around the current one exist in the DOM, and the list is windowed, so
  this stays quick with many thousand pages.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import type { SearchDoc } from '@/search';
  import { shortUrl } from '@/core/describe';
  import { ShotScope } from './shots';
  import { dayLabel } from './session-list';
  import { collapseRepeats, dayOf, historyRows, spacedMarks } from './history';
  import { withoutHash } from '@/core/url';
  import { snippet } from '@/search';
  import { pageText } from './search-client';
  import { dayKey, duration } from './format';
  import DayPicker from './DayPicker.svelte';
  import HoverPreview from './HoverPreview.svelte';

  interface Props {
    visits: SearchDoc[]; // already filtered, newest first
    /** With a search running: the words that matched, per visit (for the excerpt). */
    terms?: Map<string, string[]>;
    onShow: (doc: SearchDoc) => void;
    onOpen: (doc: SearchDoc) => void;
    onStar: (doc: SearchDoc, starred: boolean) => void;
    onTimeline: (doc: SearchDoc) => void;
  }
  let { visits, terms, onShow, onOpen, onStar, onTimeline }: Props = $props();

  // Visits of the same page in a row are one card.
  const entries = $derived(collapseRepeats(visits, (d) => withoutHash(d.url)));
  const docs = $derived(entries.map((e) => e.doc));

  const ROW_H = 28;
  const PRELOAD = 6; // thumbnails loaded beyond the visible cards, for smooth scrubbing
  const WHEEL_STEP = 100; // px of wheel travel per card

  // ---------------------------------------------------------------- position
  // `pos` is fractional while dragging; the current page is the nearest one.
  let pos = $state(0);
  let dragging = $state(false);
  const n = $derived(docs.length);
  const clamp = (i: number) => Math.max(0, Math.min(n - 1, i));
  const at = $derived(clamp(Math.round(pos)));
  const cur = $derived<SearchDoc | undefined>(docs[at]);
  const entry = $derived(entries[at]);
  const go = (i: number) => (pos = clamp(i));

  // New pages arrive at the front while this is open: stay on the page, not on the index.
  // A changed filter that no longer has the page starts at the newest.
  let curId: string | undefined;
  $effect(() => {
    const list = docs;
    untrack(() => {
      const i = curId ? entries.findIndex((e) => e.all.some((d) => d.id === curId)) : -1;
      pos = Math.max(0, i);
    });
  });
  $effect(() => {
    curId = cur?.id;
  });

  const h = $derived(historyRows(docs.map((d) => d.lastAt)));

  // ---------------------------------------------------------------- stage geometry
  let stageW = $state(900);
  let winH = $state(window.innerHeight);
  const cw = $derived(Math.round(Math.max(220, Math.min(600, stageW * 0.36, winH * 0.42 * 1.6))));
  const ch = $derived(Math.round((cw * 10) / 16));
  const centerGap = $derived(cw * 0.8); // from the current card to its neighbours
  const sideGap = $derived(cw * 0.15); // between the cards in a stack
  const reach = $derived(Math.min(14, Math.ceil((stageW / 2 - centerGap) / sideGap) + 1));
  const cards = $derived.by(() => {
    const out: number[] = [];
    for (let i = Math.max(0, at - reach); i <= Math.min(n - 1, at + reach); i++) out.push(i);
    return out;
  });

  function place(i: number): string {
    const d = i - pos;
    const a = Math.min(1, Math.abs(d));
    const s = Math.sign(d);
    const x = s * (a * centerGap + Math.max(0, Math.abs(d) - 1) * sideGap);
    return `translateX(${x.toFixed(1)}px) translateZ(${(-a * cw * 0.55).toFixed(1)}px) rotateY(${(-s * a * 40).toFixed(1)}deg)`;
  }

  // ---------------------------------------------------------------- screenshots
  // Thumbnails for the cards in reach; the full preview for the current card once the
  // scrubbing rests on it.
  const shots = new ShotScope();
  $effect(() => () => shots.dispose());
  let urls = $state<Record<string, string>>({});
  $effect(() => {
    const ids: string[] = [];
    for (let i = Math.max(0, at - reach - PRELOAD); i <= Math.min(n - 1, at + reach + PRELOAD); i++) {
      const id = docs[i].shotId;
      if (id) ids.push(id);
    }
    shots.keepOnly(ids);
    const keep = new Set(ids);
    const have = untrack(() => urls);
    const kept = Object.entries(have).filter(([id]) => keep.has(id));
    if (kept.length !== Object.keys(have).length) urls = Object.fromEntries(kept);
    const missing = ids.filter((id) => !have[id]);
    if (missing.length) shots.urls(missing).then((u) => (urls = { ...urls, ...u }));
  });

  let big = $state<{ id: string; url: string } | null>(null);
  $effect(() => {
    const id = cur?.shotId;
    if (dragging) return;
    const t = setTimeout(() => {
      if (big && big.id !== id) big = null;
      shots.keepOnly(id ? [id] : [], 'preview');
      if (id) shots.url(id, 'preview').then((u) => u && cur?.shotId === id && (big = { id, url: u }));
    }, 180);
    return () => clearTimeout(t);
  });
  // The excerpt around the words searched for, on the current card.
  let excerpt = $state<{ id: string; parts: { text: string; hit: boolean }[] }>();
  function marked(text: string, words: string[]): { text: string; hit: boolean }[] {
    const esc = words.filter(Boolean).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    if (!esc.length) return [{ text, hit: false }];
    return text.split(new RegExp(`(${esc.join('|')})`, 'gi')).map((t, i) => ({ text: t, hit: i % 2 === 1 }));
  }
  $effect(() => {
    const d = cur;
    const words = d && terms?.get(d.id);
    if (!d || !words?.length || !d.textId || dragging) return;
    const t = setTimeout(() => {
      pageText(d.textId!).then((text) => {
        const s = text ? snippet(text, words, 220) : undefined;
        if (s && cur?.id === d.id) excerpt = { id: d.id, parts: marked(s, words) };
      });
    }, 180);
    return () => clearTimeout(t);
  });

  const srcOf = (d: SearchDoc) => (d.shotId ? (big?.id === d.shotId ? big.url : urls[d.shotId]) : undefined);

  // ---------------------------------------------------------------- scrubbing
  let stage = $state<HTMLElement>();
  let wheel = 0;
  $effect(() => {
    const el = stage;
    if (!el) return;
    // not passive: the wheel flips cards instead of scrolling the page
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      wheel += e.deltaMode === 1 ? delta * 33 : delta;
      const steps = Math.trunc(wheel / WHEEL_STEP);
      if (!steps) return;
      wheel -= steps * WHEEL_STEP;
      go(at + steps);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  });

  let drag: { x: number; pos: number; moved: boolean; card?: number } | null = null;
  let centreClicked = false; // the last click was on the current card (double-click opens it)
  function down(e: PointerEvent) {
    if (e.button !== 0) return;
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-i]');
    drag = { x: e.clientX, pos, moved: false, card: el ? Number(el.dataset.i) : undefined };
    stage?.setPointerCapture(e.pointerId);
  }
  function move(e: PointerEvent) {
    if (!drag) return;
    const dx = e.clientX - drag.x;
    if (!drag.moved && Math.abs(dx) < 5) return;
    drag.moved = true;
    dragging = true;
    pos = Math.max(-0.3, Math.min(n - 0.7, drag.pos - dx / (cw * 0.3)));
  }
  function up() {
    if (!drag) return;
    const d = drag;
    drag = null;
    dragging = false;
    centreClicked = !d.moved && d.card === at;
    if (d.moved) pos = at;
    else if (d.card !== undefined) go(d.card);
  }

  function stepDay(dir: 1 | -1) {
    const di = dayOf(h.days, at);
    if (dir > 0) go(h.days[di + 1]?.index ?? n - 1);
    else go(at > h.days[di].index ? h.days[di].index : (h.days[di - 1]?.index ?? 0));
  }
  function key(e: KeyboardEvent) {
    const t = e.target as HTMLElement;
    if (!n || e.ctrlKey || e.metaKey || e.altKey || t.closest('input, select, textarea')) return;
    const older = e.key === 'ArrowRight' || e.key === 'ArrowDown';
    if (older || e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      if (e.shiftKey) stepDay(older ? 1 : -1);
      else go(at + (older ? 1 : -1));
    } else if (e.key === 'PageDown') go(at + 10);
    else if (e.key === 'PageUp') go(at - 10);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(n - 1);
    else if (e.key === 'Enter' && !t.closest('button, a') && cur) onOpen(cur);
    else return;
    e.preventDefault();
  }

  const marks = $derived(spacedMarks(h.days, n, 96 / Math.max(200, stageW)));

  // ---------------------------------------------------------------- list
  let listEl = $state<HTMLElement>();
  let scrollTop = $state(0);
  let listH = $state(300);
  const firstRow = $derived(Math.max(0, Math.floor(scrollTop / ROW_H) - 8));
  const lastRow = $derived(Math.min(h.rows.length, Math.ceil((scrollTop + listH) / ROW_H) + 8));
  // Keep the current page's row in view (scrolling the list itself doesn't move the cards).
  $effect(() => {
    const row = h.rowOf[at];
    const view = listH;
    if (row === undefined || !listEl) return;
    const top = row * ROW_H;
    const st = listEl.scrollTop;
    if (top < st + ROW_H || top + 2 * ROW_H > st + view) listEl.scrollTop = Math.max(0, top - view / 2 + ROW_H / 2);
  });

  let hover = $state<{ doc: SearchDoc; x: number; y: number }>();
  const perDay = $derived.by(() => {
    const m = new Map<string, number>();
    for (const d of docs) m.set(dayKey(d.lastAt), (m.get(dayKey(d.lastAt)) ?? 0) + 1);
    return m;
  });
  const pickDay = (key: string) => go(docs.findIndex((d) => dayKey(d.lastAt) === key));

  const hm = (t: number) => new Date(t).toLocaleTimeString([], { timeStyle: 'short' });
  const when = (t: number) => `${dayLabel(t)}, ${hm(t)}`;
</script>

<svelte:window bind:innerHeight={winH} onkeydown={key} />

<div class="hist">
  {#if !n}
    <p class="none">No pages match.</p>
  {:else}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="stage"
      class:dragging
      bind:this={stage}
      bind:clientWidth={stageW}
      style:height="{ch + 16}px"
      style:--cw="{cw}px"
      style:--ch="{ch}px"
      onpointerdown={down}
      onpointermove={move}
      onpointerup={up}
      onpointercancel={up}
      ondblclick={() => centreClicked && cur && onOpen(cur)}
    >
      {#each cards as i (docs[i].id)}
        {@const d = docs[i]}
        {@const src = srcOf(d)}
        <div class="card" class:cur={i === at} data-i={i} style:transform={place(i)} style:z-index={100 - Math.round(Math.abs(i - pos))} title={i === at ? undefined : `${d.title ?? d.url}\n${when(d.lastAt)}`}>
          {#if src}
            <img {src} alt={d.title ?? d.url} draggable="false" />
          {:else}
            <span class="ph" class:pending={!!d.shotId}>
              <span class="ph-host">{d.host}</span>
              <span class="ph-title">{d.title ?? ''}</span>
            </span>
          {/if}
        </div>
      {/each}
    </div>

    {#if cur}
      <div class="cap">
        <div class="cap-text">
          <h2>{cur.title || shortUrl(cur.url)}</h2>
          <p>
            {#if cur.favIconUrl}<img class="fav" src={cur.favIconUrl} alt="" onerror={(e) => ((e.currentTarget as HTMLElement).style.display = 'none')} />{/if}
            <span class="url">{shortUrl(cur.url)}</span>
            <span class="when">
              · {when(cur.lastAt)}
              {#if entry.dwellMs >= 1000}· looked at {duration(entry.dwellMs)}{/if}
              {#if entry.all.length > 1}· {entry.all.length} visits in a row{/if}
            </span>
          </p>
          {#if cur.note}<p class="note">✎ {cur.note}</p>{/if}
          {#if excerpt?.id === cur.id}
            <p class="excerpt">{#each excerpt.parts as part}{#if part.hit}<mark>{part.text}</mark>{:else}{part.text}{/if}{/each}</p>
          {/if}
        </div>
        <div class="cap-tools">
          <button class="star" class:on={cur.starred} aria-pressed={!!cur.starred} onclick={() => onStar(cur, !cur.starred)} title={cur.starred ? 'Remove the star' : 'Star this page'}>{cur.starred ? '★' : '☆'}</button>
          <button onclick={() => onTimeline(cur)} title="Show when this page was looked at, and for how long">Timeline</button>
          <button onclick={() => onOpen(cur)} title="Open this page in a new tab (Enter, or double-click the card)">Open</button>
          <button onclick={() => onShow(cur)} title="Show this page in the graph of its tab: how you got there and where you went on">Show in its tab</button>
        </div>
      </div>
    {/if}

    <div class="scrub">
      <button class="step" onclick={() => go(at - 1)} disabled={at === 0} aria-label="Newer page" title="Newer (←)">‹</button>
      <div class="track">
        <input type="range" min="0" max={n - 1} step="1" value={at} oninput={(e) => go(Number(e.currentTarget.value))} aria-label="Position in the history, newest on the left" aria-valuetext={cur ? `${cur.title ?? cur.url}, ${when(cur.lastAt)}` : undefined} />
        <div class="marks">
          {#each marks as m (m.at)}
            <button class="mark" class:end={m.at > 0.9} style:left="{m.at * 100}%" onclick={() => go(Math.round(m.at * (n - 1)))}>{m.label}</button>
          {/each}
        </div>
      </div>
      <button class="step" onclick={() => go(at + 1)} disabled={at === n - 1} aria-label="Older page" title="Older (→)">›</button>
      <span class="count">{(at + 1).toLocaleString()} of {n.toLocaleString()}</span>
      <DayPicker counts={perDay} value={cur ? dayKey(cur.lastAt) : undefined} onPick={pickDay} align="right" />
    </div>

    <div class="list" bind:this={listEl} bind:clientHeight={listH} onscroll={() => (scrollTop = listEl!.scrollTop)}>
      <div class="rows" style:height="{h.rows.length * ROW_H}px">
        {#each h.rows.slice(firstRow, lastRow) as r, k (firstRow + k)}
          {@const top = (firstRow + k) * ROW_H}
          {#if r.kind === 'day'}
            <div class="day" style:top="{top}px">{r.label}<span>{r.count} page{r.count === 1 ? '' : 's'}</span></div>
          {:else}
            {@const d = docs[r.index]}
            {@const e = entries[r.index]}
            <button
              class="row"
              class:on={r.index === at}
              style:top="{top}px"
              onclick={() => go(r.index)}
              ondblclick={() => onOpen(d)}
              tabindex="-1"
              onpointermove={(ev) => (hover = r.index === at ? undefined : { doc: d, x: ev.clientX, y: ev.clientY })}
              onpointerleave={() => (hover = undefined)}
            >
              <span class="time">{hm(d.lastAt)}</span>
              {#if d.favIconUrl}<img class="fav" src={d.favIconUrl} alt="" loading="lazy" onerror={(e) => ((e.currentTarget as HTMLElement).style.visibility = 'hidden')} />{:else}<span class="fav"></span>{/if}
              <span class="title">{#if e.starred}<span class="starred" title="Starred">★</span> {/if}{d.title || shortUrl(d.url)}{#if d.note} <span class="noted" title={d.note}>✎</span>{/if}</span>
              {#if e.all.length > 1}<span class="times">{e.all.length}×</span>{/if}
              <span class="host">{d.host}</span>
              <span class="dwell">{e.dwellMs >= 1000 ? duration(e.dwellMs) : ''}</span>
            </button>
          {/if}
        {/each}
      </div>
    </div>
  {/if}
</div>

{#if hover}
  <HoverPreview shotId={hover.doc.shotId} title={hover.doc.title || shortUrl(hover.doc.url)} lines={[shortUrl(hover.doc.url), when(hover.doc.lastAt)]} x={hover.x} y={hover.y} />
{/if}

<style>
  .hist {
    display: flex;
    flex-direction: column;
    gap: 10px;
    /* main's padding */
    height: calc(100vh - 46px);
    min-height: 420px;
  }
  .none {
    opacity: 0.7;
  }
  .stage {
    position: relative;
    flex: none;
    overflow: hidden;
    perspective: 1400px;
    cursor: grab;
    touch-action: pan-y;
    user-select: none;
    border-radius: 10px;
    background: radial-gradient(ellipse at 50% 120%, color-mix(in srgb, CanvasText 10%, Canvas), color-mix(in srgb, CanvasText 3%, Canvas) 70%);
  }
  .stage.dragging {
    cursor: grabbing;
  }
  .card {
    position: absolute;
    top: 8px;
    left: 50%;
    width: var(--cw);
    height: var(--ch);
    margin-left: calc(var(--cw) / -2);
    border-radius: 8px;
    overflow: hidden;
    background: Canvas;
    border: 1px solid color-mix(in srgb, CanvasText 18%, transparent);
    box-shadow: 0 6px 18px rgb(0 0 0 / 0.22);
    transition:
      transform 0.28s cubic-bezier(0.2, 0.7, 0.2, 1),
      filter 0.28s;
    filter: brightness(0.78);
    will-change: transform;
  }
  .card.cur {
    filter: none;
    border-color: color-mix(in srgb, #2f7de1 70%, transparent);
  }
  .stage.dragging .card {
    transition: none;
  }
  @media (prefers-reduced-motion: reduce) {
    .card {
      transition: none;
    }
  }
  .card img,
  .ph {
    width: 100%;
    height: 100%;
    display: block;
    object-fit: cover;
    object-position: top left;
  }
  .ph {
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 6px;
    padding: 8%;
    background: color-mix(in srgb, CanvasText 7%, Canvas);
    text-align: center;
  }
  .ph.pending > * {
    visibility: hidden; /* the screenshot is on its way */
  }
  .ph-host {
    font-size: 18px;
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  .ph-title {
    opacity: 0.65;
    display: -webkit-box;
    -webkit-line-clamp: 3;
    line-clamp: 3;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  .cap {
    flex: none;
    display: flex;
    align-items: center;
    gap: 16px;
  }
  .cap-text {
    flex: 1;
    min-width: 0;
  }
  .cap h2 {
    font-size: 16px;
    margin: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .cap p {
    margin: 2px 0 0;
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    opacity: 0.7;
  }
  .url {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .when {
    flex: none;
  }
  .fav {
    width: 16px;
    height: 16px;
    flex: none;
  }
  .cap-tools {
    display: flex;
    gap: 6px;
    flex: none;
  }
  .cap-tools button {
    font: inherit;
    font-size: 12px;
    padding: 4px 10px;
    border-radius: 6px;
    border: 1px solid color-mix(in srgb, #2f7de1 45%, transparent);
    background: color-mix(in srgb, #2f7de1 10%, Canvas);
    color: CanvasText;
    cursor: pointer;
  }

  .cap .note,
  .cap .excerpt {
    display: block;
    opacity: 0.85;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .cap .note {
    font-style: italic;
  }
  mark {
    background: color-mix(in srgb, #f1c40f 55%, transparent);
    color: inherit;
    border-radius: 2px;
  }
  .cap-tools .star {
    font-size: 15px;
    line-height: 1;
    padding: 3px 8px;
  }
  .cap-tools .star.on,
  .starred {
    color: #e0a100;
  }
  .noted {
    opacity: 0.6;
  }
  .times,
  .dwell {
    flex: none;
    font-size: 11.5px;
    opacity: 0.6;
    font-variant-numeric: tabular-nums;
  }
  .dwell {
    width: 64px;
    text-align: right;
  }
  .scrub {
    flex: none;
    display: flex;
    align-items: flex-start;
    gap: 8px;
  }
  .track {
    flex: 1;
    min-width: 0;
  }
  .track input {
    width: 100%;
    margin: 3px 0 0;
    display: block;
    accent-color: #2f7de1;
  }
  .marks {
    position: relative;
    height: 16px;
    margin: 2px 8px 0; /* about half the slider's thumb on either side */
  }
  .mark {
    all: unset;
    position: absolute;
    top: 0;
    padding-left: 5px;
    border-left: 1px solid color-mix(in srgb, CanvasText 35%, transparent);
    font-size: 10.5px;
    line-height: 14px;
    opacity: 0.65;
    white-space: nowrap;
    cursor: pointer;
  }
  /* the last days read leftwards, so they don't run out of the track */
  .mark.end {
    transform: translateX(-100%);
    padding: 0 5px 0 0;
    border-left: none;
    border-right: 1px solid color-mix(in srgb, CanvasText 35%, transparent);
  }
  .mark:hover,
  .mark:focus-visible {
    opacity: 1;
    color: #2f7de1;
  }
  .step {
    all: unset;
    cursor: pointer;
    width: 22px;
    height: 22px;
    text-align: center;
    line-height: 20px;
    font-size: 16px;
    border-radius: 6px;
    background: color-mix(in srgb, CanvasText 8%, transparent);
    flex: none;
  }
  .step:disabled {
    opacity: 0.35;
    cursor: default;
  }
  .step:focus-visible {
    outline: 2px solid #2f7de1;
  }
  .count {
    flex: none;
    font-size: 11.5px;
    line-height: 22px;
    opacity: 0.6;
    min-width: 76px;
    text-align: right;
    font-variant-numeric: tabular-nums;
  }

  .list {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    border: 1px solid color-mix(in srgb, CanvasText 12%, transparent);
    border-radius: 8px;
  }
  .rows {
    position: relative;
  }
  .day,
  .row {
    position: absolute;
    left: 0;
    right: 0;
    height: 28px;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0 10px;
  }
  .day {
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    font-weight: 600;
    background: color-mix(in srgb, CanvasText 5%, Canvas);
  }
  .day span {
    font-weight: 400;
    text-transform: none;
    letter-spacing: 0;
    opacity: 0.6;
  }
  .row {
    all: unset;
    position: absolute;
    left: 0;
    right: 0;
    height: 28px;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0 10px;
    cursor: pointer;
  }
  .row:hover {
    background: color-mix(in srgb, CanvasText 6%, transparent);
  }
  .row.on {
    background: color-mix(in srgb, #2f7de1 16%, transparent);
  }
  .time {
    flex: none;
    width: 60px;
    white-space: nowrap;
    font-size: 11.5px;
    opacity: 0.6;
    font-variant-numeric: tabular-nums;
  }
  .title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .host {
    flex: none;
    width: 22%;
    text-align: right;
    font-size: 11.5px;
    opacity: 0.6;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
