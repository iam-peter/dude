<!--
  Details of one page (SPEC §8.4): screenshots, facts about the visit, related tabs,
  the stored page text, and actions. In network mode a row stands for several visits of
  the same page; the latest is shown, the others are listed.
-->
<script lang="ts">
  import type { Visit } from '@/core/model';
  import type { SessionSummary } from '@/background/protocol';
  import { shortUrl } from '@/core/describe';
  import { getText } from '@/storage/db';
  import { gunzip } from '@/background/imaging';
  import { ShotScope } from './shots';
  import { untrack } from 'svelte';
  import { duration } from './format';

  interface Props {
    visits: Visit[]; // oldest first
    children: SessionSummary[]; // tabs opened from these visits
    onOpen: (v: Visit) => void;
    onOpenPath: (v: Visit) => void;
    onShowSession: (id: string) => void;
    onDelete: (v: Visit) => void;
    /** Star the page or put a note on it. */
    onMark: (v: Visit, m: { starred?: boolean; note?: string }) => void;
    /** In a narrow column beside the graph: screenshot above the facts. */
    side?: boolean;
  }
  let { visits, children, onOpen, onOpenPath, onShowSession, onDelete, onMark, side = false }: Props = $props();

  // The note is saved when the field is left; typing doesn't fight with reloads of the session.
  let note = $state('');
  let noteFor: string | undefined;
  $effect(() => {
    const id = visits.at(-1)?.id;
    const stored = visits.at(-1)?.note ?? '';
    if (id !== noteFor || document.activeElement?.id !== 'visit-note') note = stored;
    noteFor = id;
  });
  const saveNote = () => note.trim() !== (v.note ?? '') && onMark(v, { note: note.trim() });

  const v = $derived(visits.at(-1)!);
  const lookedAt = $derived(visits.reduce((n, x) => n + x.dwellMs, 0));
  const shots = $derived(visits.flatMap((x) => x.screenshots));
  let shown = $state<string | undefined>();
  let big = $state<string | undefined>();
  let text = $state<string | null>(null);
  let copied = $state(false);

  $effect(() => {
    // new selection: show the latest screenshot, hide the text
    shown = shots.at(-1)?.id;
    text = null;
  });
  // Only the shown preview and the strip of the selected visits keep their URLs.
  const scope = new ShotScope();
  $effect(() => () => scope.dispose());
  $effect(() => {
    const id = shown;
    big = undefined;
    scope.keepOnly(id ? [id] : [], 'preview');
    if (id) scope.url(id, 'preview').then((u) => id === shown && (big = u));
  });

  let strip = $state<Record<string, string>>({});
  $effect(() => {
    const ids = shots.map((s) => s.id);
    scope.keepOnly(ids);
    const have = untrack(() => strip);
    strip = Object.fromEntries(Object.entries(have).filter(([id]) => ids.includes(id)));
    for (const id of ids) if (!have[id]) scope.url(id).then((u) => u && ids.includes(id) && (strip = { ...strip, [id]: u }));
  });

  async function showText() {
    if (text !== null) {
      text = null;
      return;
    }
    const rec = v.text ? await getText(v.text.id) : undefined;
    text = rec ? await gunzip(rec.gz) : '(no text stored)';
  }

  async function copy() {
    await navigator.clipboard.writeText(v.url);
    copied = true;
    setTimeout(() => (copied = false), 1200);
  }

  const time = (t: number) => new Date(t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  const how: Record<string, string> = {
    link: 'followed a link',
    typed: 'typed the address',
    generated: 'searched from the address bar',
    bookmark: 'opened a bookmark',
    form: 'submitted a form',
    spa: 'in-page navigation',
    reload: 'reload',
    existing: 'already open when recording started',
    unknown: 'from before recording started',
  };
</script>

<section class="details" class:side>
  <div class="shot">
    {#if big}<img src={big} alt="Screenshot of {v.title ?? v.url}" />{:else}<div class="noshot">{shots.length ? 'loading…' : 'No screenshot of this page'}</div>{/if}
    {#if shots.length > 1}
      <div class="strip">
        {#each shots as s (s.id)}
          <button class:on={s.id === shown} onclick={() => (shown = s.id)} title={time(s.at)}>
            {#if strip[s.id]}<img src={strip[s.id]} alt="" />{/if}
          </button>
        {/each}
      </div>
    {/if}
  </div>

  <div class="facts">
    <h2>
      <button class="star" class:on={v.starred} aria-pressed={!!v.starred} onclick={() => onMark(v, { starred: !v.starred })} title={v.starred ? 'Remove the star' : 'Star this page'}>{v.starred ? '★' : '☆'}</button>
      {v.title || shortUrl(v.url)}
    </h2>
    <a class="url" href={v.url} onclick={(e) => { e.preventDefault(); onOpen(v); }}>{v.url}</a>
    <dl>
      <dt>When</dt>
      <dd>{time(v.firstAt)}{#if v.lastAt - v.firstAt > 60_000} – {time(v.lastAt)}{/if}</dd>
      {#if lookedAt >= 1000}<dt>Looked at</dt><dd>{duration(lookedAt)}{#if visits.length > 1} in {visits.length} visits{/if}</dd>{/if}
      <dt>How</dt>
      <dd>{how[v.transition] ?? v.transition}{#if v.inheritedFrom} (copied from the tab this one was duplicated from){/if}</dd>
      {#if v.anchorText}<dt>Link text</dt><dd>“{v.anchorText}”</dd>{/if}
      {#if v.searchQuery}<dt>Search</dt><dd>“{v.searchQuery}”</dd>{/if}
      {#if v.redirectChain.length || v.redirected}<dt>Redirects</dt><dd>{v.redirectChain.length ? v.redirectChain.map(shortUrl).join(' → ') + ' →' : 'server redirect'}</dd>{/if}
      {#if v.method === 'post'}<dt>Form</dt><dd>result of a POST form — reopening may not show the same page; the screenshot is the record</dd>{/if}
      {#if v.reloadCount}<dt>Reloads</dt><dd>{v.reloadCount}</dd>{/if}
      {#if v.fragments.length}<dt>Anchors</dt><dd>{v.fragments.map((f) => f.hash).join(' ')}</dd>{/if}
      {#if visits.length > 1}<dt>Visits</dt><dd>{visits.length}: {visits.map((x) => new Date(x.firstAt).toLocaleTimeString([], { timeStyle: 'short' })).join(', ')}</dd>{/if}
    </dl>
    <textarea id="visit-note" class="note" rows="2" placeholder="Add a note (searchable)…" bind:value={note} onblur={saveNote} onkeydown={(e) => (e.ctrlKey || e.metaKey) && e.key === 'Enter' && e.currentTarget.blur()} aria-label="Note on this page"></textarea>
    {#if children.length}
      <h3>Opened from here</h3>
      {#each children as c (c.id)}
        <button class="link" onclick={() => onShowSession(c.id)}>{c.kind === 'duplicate' ? '⧉' : '↗'} {c.title ?? '…'}</button>
      {/each}
    {/if}
    <div class="actions">
      <button class="primary" onclick={() => onOpen(v)}>Open in new tab</button>
      {#if v.parentId && !v.excluded}
        <button onclick={() => onOpenPath(v)} title="Opens a new tab and loads the pages that led here one after another, so the tab's Back button works (GET pages only)">Open with path</button>
      {/if}
      <button onclick={copy}>{copied ? 'Copied' : 'Copy URL'}</button>
      {#if v.text}<button onclick={showText}>{text === null ? 'Show page text' : 'Hide text'}</button>{/if}
      <button class="bad" onclick={() => onDelete(v)} title="Removes this page from dude's history, with its screenshots and text">Delete this page</button>
    </div>
    {#if text !== null}<pre class="text">{text}</pre>{/if}
  </div>
</section>

<style>
  .star {
    all: unset;
    cursor: pointer;
    font-size: 17px;
    line-height: 1;
    margin-right: 2px;
    opacity: 0.6;
  }
  .star.on {
    color: #e0a100;
    opacity: 1;
  }
  .star:focus-visible {
    outline: 2px solid #2f7de1;
    border-radius: 3px;
  }
  .note {
    display: block;
    width: 100%;
    box-sizing: border-box;
    margin: 8px 0 0;
    padding: 5px 7px;
    font: inherit;
    font-size: 12px;
    resize: vertical;
    border-radius: 6px;
    border: 1px solid color-mix(in srgb, CanvasText 18%, transparent);
    background: Canvas;
    color: CanvasText;
  }
  .details {
    display: grid;
    grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
    gap: 16px;
    align-items: start;
  }
  @media (max-width: 900px) {
    .details {
      grid-template-columns: 1fr;
    }
  }
  .details.side {
    grid-template-columns: 1fr;
  }
  .shot > img {
    max-height: 62vh;
    object-fit: contain;
    object-position: top left;
  }
  .shot img {
    width: 100%;
    border-radius: 8px;
    border: 1px solid color-mix(in srgb, CanvasText 15%, transparent);
    display: block;
  }
  .noshot {
    aspect-ratio: 16 / 9;
    display: grid;
    place-items: center;
    border-radius: 8px;
    background: color-mix(in srgb, CanvasText 6%, Canvas);
    opacity: 0.8;
  }
  .strip {
    display: flex;
    gap: 6px;
    margin-top: 6px;
    overflow-x: auto;
  }
  .strip button {
    all: unset;
    cursor: pointer;
    width: 96px;
    height: 54px;
    border-radius: 5px;
    overflow: hidden;
    flex: none;
    outline: 2px solid transparent;
    background: color-mix(in srgb, CanvasText 8%, Canvas);
  }
  .strip button.on {
    outline-color: #e8912d;
  }
  .strip img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    object-position: top;
    border: 0;
    border-radius: 0;
  }
  h2 {
    font-size: 16px;
    margin: 0 0 4px;
  }
  h3 {
    font-size: 12px;
    margin: 12px 0 4px;
    opacity: 0.7;
  }
  .url {
    font-size: 12px;
    word-break: break-all;
    color: #2f7de1;
  }
  dl {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: 3px 10px;
    margin: 10px 0 0;
    font-size: 12.5px;
  }
  dt {
    opacity: 0.6;
  }
  dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
  .link {
    all: unset;
    cursor: pointer;
    color: #2f7de1;
    display: block;
    font-size: 12.5px;
  }
  .link:hover {
    text-decoration: underline;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 14px;
  }
  .actions button {
    padding: 5px 10px;
    border-radius: 6px;
    border: 1px solid color-mix(in srgb, CanvasText 20%, transparent);
    background: Canvas;
    color: CanvasText;
    cursor: pointer;
    font: inherit;
    font-size: 12.5px;
  }
  .actions button.bad {
    color: #c0392b;
    border-color: color-mix(in srgb, #c0392b 50%, transparent);
    margin-left: auto;
  }
  .actions button.primary {
    background: #2f7de1;
    border-color: #2f7de1;
    color: white;
  }
  .text {
    white-space: pre-wrap;
    font: 12px/1.45 system-ui, sans-serif;
    max-height: 320px;
    overflow: auto;
    padding: 8px;
    border-radius: 6px;
    background: color-mix(in srgb, CanvasText 5%, Canvas);
  }
</style>
