<!--
  Most read: the recorded pages added up, per page or per site, by the time they were
  looked at or by the number of visits. Takes the same filters as the history.
-->
<script lang="ts">
  import type { SearchDoc } from '@/search';
  import { shortUrl } from '@/core/describe';
  import { duration } from './format';
  import { dayLabel } from './session-list';
  import { topPages, type TopBy, type TopSort } from './stats';
  import HoverPreview from './HoverPreview.svelte';

  interface Props {
    docs: SearchDoc[];
    onShow: (doc: SearchDoc) => void;
    onOpen: (doc: SearchDoc) => void;
  }
  let { docs, onShow, onOpen }: Props = $props();

  const LIMIT = 200;
  let by = $state<TopBy>(localStorage.getItem('dude.top.by') === 'site' ? 'site' : 'page');
  let sort = $state<TopSort>(localStorage.getItem('dude.top.sort') === 'visits' ? 'visits' : 'time');
  $effect(() => {
    localStorage.setItem('dude.top.by', by);
    localStorage.setItem('dude.top.sort', sort);
  });
  const rows = $derived(topPages(docs, by, sort));
  const shown = $derived(rows.slice(0, LIMIT));
  const max = $derived(Math.max(1, ...shown.map((r) => (sort === 'time' ? r.dwellMs : r.visits))));
  const totalMs = $derived(docs.reduce((n, d) => n + (d.dwellMs ?? 0), 0));
  let hover = $state<{ doc: SearchDoc; x: number; y: number }>();
</script>

<div class="top">
  <header>
    <div class="seg" role="tablist" aria-label="Add up by">
      <button role="tab" aria-selected={by === 'page'} class:on={by === 'page'} onclick={() => (by = 'page')}>Pages</button>
      <button role="tab" aria-selected={by === 'site'} class:on={by === 'site'} onclick={() => (by = 'site')}>Sites</button>
    </div>
    <div class="seg" role="tablist" aria-label="Order by">
      <button role="tab" aria-selected={sort === 'time'} class:on={sort === 'time'} onclick={() => (sort = 'time')}>Longest read</button>
      <button role="tab" aria-selected={sort === 'visits'} class:on={sort === 'visits'} onclick={() => (sort = 'visits')}>Most visited</button>
    </div>
    <p>{rows.length.toLocaleString()} {by === 'site' ? 'sites' : 'pages'} · {docs.length.toLocaleString()} visits · {duration(totalMs)} looked at</p>
  </header>
  <ol>
    {#each shown as r, i (r.key)}
      <li>
        <button
          class="row"
          onclick={() => onShow(r.doc)}
          ondblclick={() => onOpen(r.doc)}
          title="Show the latest visit in its tab; double-click opens the page"
          onpointermove={(e) => (hover = { doc: r.doc, x: e.clientX, y: e.clientY })}
          onpointerleave={() => (hover = undefined)}
        >
          <span class="rank">{i + 1}</span>
          {#if r.doc.favIconUrl}<img class="fav" src={r.doc.favIconUrl} alt="" loading="lazy" onerror={(e) => ((e.currentTarget as HTMLElement).style.visibility = 'hidden')} />{:else}<span class="fav"></span>{/if}
          <span class="title">{by === 'site' ? r.key || 'other' : r.doc.title || shortUrl(r.doc.url)}</span>
          <span class="sub">{by === 'site' ? `${r.pages} page${r.pages === 1 ? '' : 's'}` : r.doc.host}</span>
          <span class="last">{dayLabel(r.lastAt)}</span>
          <span class="meter"><span style:width="{((sort === 'time' ? r.dwellMs : r.visits) / max) * 100}%"></span></span>
          <span class="n">{r.visits}×</span>
          <span class="d">{r.dwellMs >= 1000 ? duration(r.dwellMs) : '–'}</span>
        </button>
      </li>
    {:else}
      <li class="none">No pages match.</li>
    {/each}
  </ol>
  {#if rows.length > LIMIT}<p class="more">… and {(rows.length - LIMIT).toLocaleString()} more</p>{/if}
</div>

{#if hover}
  <HoverPreview shotId={hover.doc.shotId} title={hover.doc.title || shortUrl(hover.doc.url)} lines={[shortUrl(hover.doc.url)]} x={hover.x} y={hover.y} />
{/if}

<style>
  .top {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  header {
    display: flex;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
  }
  header p {
    margin: 0;
    opacity: 0.65;
    font-size: 12px;
  }
  .seg {
    display: flex;
    gap: 2px;
    background: color-mix(in srgb, CanvasText 8%, transparent);
    border-radius: 7px;
    padding: 2px;
  }
  .seg button {
    all: unset;
    cursor: pointer;
    padding: 3px 10px;
    border-radius: 5px;
    font-size: 12px;
  }
  .seg button.on {
    background: Canvas;
    box-shadow: 0 0 0 1px color-mix(in srgb, CanvasText 15%, transparent);
  }
  .seg button:focus-visible,
  .row:focus-visible {
    outline: 2px solid #2f7de1;
  }
  ol {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .row {
    all: unset;
    cursor: pointer;
    box-sizing: border-box;
    width: 100%;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px 6px;
    border-radius: 5px;
  }
  .row:hover {
    background: color-mix(in srgb, CanvasText 6%, transparent);
  }
  .rank {
    flex: none;
    width: 26px;
    text-align: right;
    opacity: 0.5;
    font-size: 11.5px;
    font-variant-numeric: tabular-nums;
  }
  .fav {
    flex: none;
    width: 16px;
    height: 16px;
  }
  .title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .sub,
  .last {
    flex: none;
    width: 150px;
    font-size: 11.5px;
    opacity: 0.6;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .last {
    width: 130px;
  }
  .meter {
    flex: none;
    width: 140px;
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
  .n,
  .d {
    flex: none;
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
  .n {
    width: 40px;
    font-size: 11.5px;
    opacity: 0.6;
  }
  .d {
    width: 76px;
  }
  .none,
  .more {
    opacity: 0.7;
  }
</style>
