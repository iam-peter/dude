<script lang="ts">
  import { untrack } from 'svelte';
  // Sessions app (SPEC §8.2): all recorded tab sessions by day, search (F8, F9), the flat
  // history and the thumbnail wall; for the selected session its graph with screenshots
  // and the details of the selected page.
  import { request, type ChangedMessage, type SessionCard, type SessionPayload } from '@/background/protocol';
  import { buildView, foldRuns, type Row, type ViewMode } from '@/core/views';
  import VisitDetails from '@/ui/VisitDetails.svelte';
  import SearchResults from '@/ui/SearchResults.svelte';
  import ThumbWall from '@/ui/ThumbWall.svelte';
  import HistoryFlow from '@/ui/HistoryFlow.svelte';
  import TimelineView from '@/ui/TimelineView.svelte';
  import TopPages from '@/ui/TopPages.svelte';
  import Splitter from '@/ui/Splitter.svelte';
  import { groupCards, type GroupBy } from '@/ui/session-list';
  import FlowGraph from '@/ui/flow/FlowGraph.svelte';
  import { ShotScope } from '@/ui/shots';
  import { loadDocs, resync, searchIndex } from '@/ui/search-client';
  import type { Hit, SearchDoc, SearchIndex } from '@/search';
  import type { Visit } from '@/core/model';
  import type { OpenPathProgress } from '@/background/navigate';
  import Playback from '@/ui/Playback.svelte';
  import { buildTimeline, scoped, type Scope, type Timeline } from '@/core/timeline';
  import type { Observation } from '@/core/observations';
  import { replay } from '@/storage/db';

  const MODES: { id: ViewMode; label: string }[] = [
    { id: 'tree', label: 'Tree' },
    { id: 'moves', label: '+ Moves' },
    { id: 'network', label: 'Network' },
  ];

  const params = new URLSearchParams(location.search);
  let cards = $state<SessionCard[]>([]);
  let selectedId = $state<string | null>(params.get('session'));
  let data = $state<SessionPayload | null>(null);
  let mode = $state<ViewMode>((params.get('mode') ?? localStorage.getItem('dude.sessions.mode') ?? 'tree') as ViewMode);
  let selectedKey = $state<string | undefined>();
  let thumbs = $state<Record<string, string>>({});

  // Search and wall
  let q = $state(params.get('q') ?? '');
  let range = $state<'any' | 'day' | 'week' | 'month'>('any');
  let host = $state('');
  let familyOnly = $state(false);
  let openOnly = $state(false);
  type Panel = 'sessions' | 'history' | 'timeline' | 'top' | 'wall';
  const PANELS: { id: Panel; label: string; title: string }[] = [
    { id: 'sessions', label: 'Sessions', title: 'Every tab with its graph' },
    { id: 'history', label: 'History', title: 'Every page by time, as screenshot cards' },
    { id: 'timeline', label: 'Timeline', title: 'What was looked at when, and for how long' },
    { id: 'top', label: 'Most read', title: 'Pages and sites by time and visits' },
    { id: 'wall', label: 'Wall', title: 'Every screenshot' },
  ];
  // A link names the panel (or a session); otherwise the app opens where it was left.
  const asPanel = (id: string | null) => PANELS.find((p) => p.id === id)?.id;
  let panel = $state<Panel>(asPanel(params.get('panel')) ?? (params.get('session') ? undefined : asPanel(localStorage.getItem('dude.sessions.panel'))) ?? 'sessions');
  $effect(() => localStorage.setItem('dude.sessions.panel', panel));
  let starredOnly = $state(false);
  let timelineAt = $state<{ t: number; url?: string }>();

  // Playback (SPEC §10)
  let playScope = $state<Scope | null>((params.get('play') as Scope | null) ?? null);
  let tl = $state<Timeline | null>(null);
  let building = $state(false);
  let ix = $state<SearchIndex | null>(null);
  // Every recorded visit, for the history, the timeline, most read and the wall. They don't
  // wait for the search index: indexing the page texts of a long history takes minutes.
  let docs = $state.raw<SearchDoc[]>([]);
  let docsLoaded = $state(false);
  async function refreshDocs() {
    docs = await loadDocs();
    docsLoaded = true;
  }
  let indexing = $state<{ done: number; total: number } | null>(null);
  let hits = $state<Hit[]>([]);
  let pendingVisit: string | undefined;
  let job = $state<OpenPathProgress | null>(null);

  $effect(() => localStorage.setItem('dude.sessions.mode', mode));

  // Graph height from the splitter, per view mode (the network is usually more compact).
  const graphKey = (m: ViewMode) => `dude.sessions.graphH.${m}`;
  let graphH = $state<Record<string, number | undefined>>(Object.fromEntries(MODES.map((m) => [m.id, Number(localStorage.getItem(graphKey(m.id))) || undefined])));
  let graphEl = $state<HTMLElement>();

  // Wide windows: details in a column beside the graph, which then takes the full height.
  const WIDE = '(min-width: 1600px)';
  let wide = $state(matchMedia(WIDE).matches);
  $effect(() => {
    const m = matchMedia(WIDE);
    const update = () => (wide = m.matches);
    m.addEventListener('change', update);
    return () => m.removeEventListener('change', update);
  });
  let winH = $state(window.innerHeight);
  let graphTop = $state(0);
  $effect(() => {
    void winH;
    void data?.session.id;
    if (wide && graphEl) graphTop = graphEl.getBoundingClientRect().top + (document.querySelector('main')?.scrollTop ?? 0);
  });
  // Width of the details column, set with the splitter between it and the graph.
  const DETAILS_W = 420;
  let detailsW = $state<number | undefined>(Number(localStorage.getItem('dude.sessions.detailsW')) || undefined);
  function setDetailsW(w: number | undefined) {
    detailsW = w;
    if (w === undefined) localStorage.removeItem('dude.sessions.detailsW');
    else localStorage.setItem('dude.sessions.detailsW', String(w));
  }
  let workEl = $state<HTMLElement>();
  // room for the hint line above, the legend below and main's bottom padding
  const sideH = $derived(Math.max(360, winH - graphTop - 104));
  function setGraphH(h: number | undefined) {
    graphH[mode] = h;
    if (h === undefined) localStorage.removeItem(graphKey(mode));
    else localStorage.setItem(graphKey(mode), String(h));
  }

  // Straight runs and consent/login bounces fold into one card in the tree views; a
  // double-click opens a fold up again (per session).
  let folding = $state(localStorage.getItem('dude.sessions.fold') !== '0');
  $effect(() => localStorage.setItem('dude.sessions.fold', folding ? '1' : '0'));
  let expanded = $state<ReadonlySet<string>>(new Set());
  const view = $derived.by(() => {
    if (!data) return null;
    const v = buildView(data, mode);
    return mode === 'network' || !folding ? v : foldRuns(v, data.visits, { expanded, keep: (r) => spawnedFrom(r) > 0 });
  });
  const unfold = (r: Row) => (expanded = new Set([...expanded, r.key]));
  // The switch folds everything again, including folds opened by a double-click.
  function setFolding(on: boolean) {
    folding = on;
    expanded = new Set();
  }
  /** Key of the row showing a visit, opening its fold if it's in one. */
  function reveal(visitId: string): string | undefined {
    const r = view?.rows.find((x) => x.visitIds.includes(visitId));
    if (!r?.fold) return r?.key;
    unfold(r);
    return visitId; // in the tree views a visit's own row has its id as key
  }
  const selectedRow = $derived(view?.rows.find((r) => r.key === selectedKey) ?? view?.rows.find((r) => r.cursor) ?? view?.rows.at(-1));
  const selectedVisits = $derived(selectedRow && data ? selectedRow.visitIds.map((id) => data!.visits[id]).filter(Boolean).sort((a, b) => a.firstAt - b.firstAt) : []);

  async function loadList() {
    cards = await request<SessionCard[]>({ cmd: 'dude.sessions', limit: 300, open: openOnly || undefined });
    if (!selectedId && cards.length) select(cards[0].id);
  }

  async function loadSession() {
    if (!selectedId) return;
    data = await request<SessionPayload | null>({ cmd: 'dude.session', sessionId: selectedId });
    if (data && pendingVisit) {
      const id = pendingVisit;
      pendingVisit = undefined;
      selectedKey = reveal(id);
    }
  }

  // Thumbnails of the session list, the open session and the first search hits; any
  // other URL is released, so browsing many sessions doesn't pile up images.
  const shots = new ShotScope();
  $effect(() => () => shots.dispose());
  const neededShots = $derived.by(() => {
    const need = new Set<string>();
    for (const c of cards) for (const id of c.thumbs) need.add(id);
    if (data) for (const v of Object.values(data.visits)) for (const x of v.screenshots) need.add(x.id);
    if (ix) {
      for (const h of hits.slice(0, 60)) {
        if (h.doc.shotId) need.add(h.doc.shotId);
        for (const a of ix.ancestors(h.doc.id)) if (a.shotId) need.add(a.shotId);
      }
    }
    return need;
  });
  $effect(() => {
    const need = neededShots;
    shots.keepOnly(need);
    const have = untrack(() => thumbs);
    thumbs = Object.fromEntries(Object.entries(have).filter(([id]) => need.has(id)));
    const missing = [...need].filter((id) => !have[id]);
    if (missing.length) {
      shots.urls(missing).then((u) => {
        const current = neededShots;
        thumbs = { ...thumbs, ...Object.fromEntries(Object.entries(u).filter(([id]) => current.has(id))) };
      });
    }
  });

  function select(id: string) {
    if (id !== selectedId) expanded = new Set();
    selectedId = id;
    selectedKey = undefined;
    history.replaceState(null, '', `?session=${id}${q ? `&q=${encodeURIComponent(q)}` : ''}`);
    loadSession();
  }

  /** From a search hit or a wall tile: its session, with that page selected. */
  function showDoc(d: SearchDoc) {
    panel = 'sessions';
    pendingVisit = d.id;
    if (d.sessionId === selectedId && data) {
      pendingVisit = undefined;
      selectedKey = reveal(d.id);
    } else select(d.sessionId);
  }

  async function ensureIndex() {
    if (ix) return ix;
    indexing = { done: 0, total: 0 };
    const index = await searchIndex((done, total) => (indexing = { done, total }));
    indexing = null;
    ix = index;
    return index;
  }

  // Sessions linked by "opened from" (both directions) — the tab family filter.
  const family = $derived.by(() => {
    if (!selectedId) return undefined;
    const ids = new Set([selectedId]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const c of cards) {
        const p = c.spawnedFrom?.sessionId;
        if (!p) continue;
        if (ids.has(p) !== ids.has(c.id)) {
          ids.add(p);
          ids.add(c.id);
          grew = true;
        }
      }
    }
    return ids;
  });
  // Search and wall follow the list: only the sessions whose tab is open, and/or the tab family.
  const scopeIds = $derived.by(() => {
    const open = openOnly ? new Set(cards.map((c) => c.id)) : undefined;
    const fam = familyOnly ? family : undefined;
    return open && fam ? new Set([...fam].filter((id) => open.has(id))) : (open ?? fam);
  });
  const since = $derived(range === 'any' ? undefined : Date.now() - { day: 864e5, week: 7 * 864e5, month: 30 * 864e5 }[range]);

  $effect(() => {
    const query = q;
    const filters = { since, host, sessionIds: scopeIds };
    if (!query.trim()) {
      hits = [];
      return;
    }
    ensureIndex().then((index) => {
      if (query !== q) return;
      hits = index.search(query, filters);
    });
  });

  // Every page of every tab, newest first, within the filters: the flat history, and
  // (those with a screenshot) the wall. With a search running, the history shows its hits.
  const inFilters = (d: SearchDoc, h = host.trim().toLowerCase()) =>
    !d.inherited && (since === undefined || d.lastAt >= since) && (!h || d.host.toLowerCase().includes(h)) && (!scopeIds || scopeIds.has(d.sessionId)) && (!starredOnly || !!d.starred);
  const browseDocs = $derived.by(() => {
    if (panel === 'sessions' || panel === 'timeline') return [];
    const h = host.trim().toLowerCase();
    const pool = panel !== 'wall' && q.trim() ? shownHits.map((x) => x.doc) : docs;
    return pool.filter((d) => inFilters(d, h)).sort((a, b) => b.lastAt - a.lastAt);
  });
  const shownHits = $derived(starredOnly ? hits.filter((x) => x.doc.starred) : hits);
  const hitTerms = $derived(q.trim() ? new Map(hits.map((x) => [x.doc.id, x.terms])) : undefined);

  // Timeline: the replayed visits meet the live ones by address and first-visit time.
  const visitKey = (v: { url: string; firstAt: number }) => `${v.firstAt}|${v.url}`;
  const liveDocs = $derived(new Map(docs.filter((d) => !d.inherited).map((d) => [visitKey(d), d])));
  const filtering = $derived(!!q.trim() || !!host.trim() || !!scopeIds || starredOnly);
  const hitIds = $derived(new Set(hits.map((x) => x.doc.id)));
  const timelineMatch = $derived(
    filtering ? (d: SearchDoc | undefined) => !!d && (!q.trim() || hitIds.has(d.id)) && inFilters({ ...d, lastAt: Infinity }) : undefined,
  );
  // Replayed anew whenever the timeline is opened, so it includes what happened since.
  $effect(() => {
    if (panel === 'timeline') untrack(() => !building && loadTimeline());
  });
  function showTimeline(d: SearchDoc) {
    timelineAt = { t: d.lastAt, url: d.url };
    panel = 'timeline';
  }

  async function mark(visitId: string, m: { starred?: boolean; note?: string }) {
    await request({ cmd: 'dude.mark', visitId, ...m });
    await loadSession();
    if (docsLoaded) await refreshDocs();
    if (ix) await resync();
  }
  const wallDocs = $derived(panel === 'wall' ? browseDocs.filter((d) => d.shotId) : []);
  $effect(() => {
    if (panel !== 'sessions' && !docsLoaded) untrack(refreshDocs);
  });

  /** Replay the whole log into a timeline (fresh each time playback or the timeline opens). */
  async function loadTimeline() {
    building = true;
    const obs: Observation[] = [];
    await replay(0, (_, o) => obs.push(o));
    tl = buildTimeline(obs);
    building = false;
  }
  function play(scope: Scope) {
    playScope = scope;
    return loadTimeline();
  }
  $effect(() => {
    if (playScope && !tl && !building) play(playScope);
  });
  // The live session's counterpart in the replay: same creation time and first tab.
  const replaySession = $derived.by(() => {
    if (!tl || !data) return undefined;
    const live = data.session;
    if (tl.st.sessions[live.id]?.createdAt === live.createdAt) return live.id;
    return Object.values(tl.st.sessions).find((x) => x.createdAt === live.createdAt && x.lastTabId === live.lastTabId)?.id;
  });
  const playing = $derived.by(() => {
    if (!tl || !playScope || !replaySession) return undefined;
    const start = new Date(data!.session.createdAt);
    start.setHours(0, 0, 0, 0);
    return scoped(tl, playScope, replaySession, { start: start.getTime(), end: start.getTime() + 864e5 });
  });

  async function deleteVisit(v: Visit) {
    if (!confirm(`Delete “${v.title ?? v.url}” from dude's history, with its screenshots and text?`)) return;
    await request({ cmd: 'dude.delete', what: { kind: 'visit', visitId: v.id } });
    selectedKey = undefined;
    await Promise.all([loadList(), loadSession()]);
  }
  async function deleteSession() {
    if (!data || !confirm('Delete this whole tab session from dude\'s history, with its screenshots and texts?')) return;
    await request({ cmd: 'dude.delete', what: { kind: 'session', sessionId: data.session.id } });
    selectedId = null;
    data = null;
    await loadList();
  }

  async function openPath(v: Visit) {
    const r = await request<{ job: string; total: number }>({ cmd: 'dude.openPath', visitId: v.id });
    job = { type: 'dude.openPath', job: r.job, step: 0, total: r.total, done: false };
  }
  const cancelPath = () => job && request({ cmd: 'dude.openPath.cancel', job: job.job });

  $effect(() => {
    untrack(() => {
      loadList();
      loadSession();
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onMessage = (m: ChangedMessage | OpenPathProgress) => {
      if (m?.type === 'dude.openPath') {
        if (job && m.job === job.job) {
          job = m;
          if (m.done) setTimeout(() => job?.job === m.job && (job = null), 2500);
        }
        return;
      }
      if (m?.type !== 'dude.changed') return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        loadList();
        if (selectedId && m.sessionIds.includes(selectedId)) loadSession();
        if (docsLoaded) refreshDocs();
        if (ix) {
          resync().then(() => {
            if (ix && q) hits = ix.search(q, { since, host, sessionIds: scopeIds });
          });
        }
      }, 300);
    };
    browser.runtime.onMessage.addListener(onMessage);
    return () => browser.runtime.onMessage.removeListener(onMessage);
  });

  // Rows show the latest screenshot of their (latest) visit.
  function thumbOf(row: Row): string | undefined {
    if (!data) return undefined;
    for (let i = row.visitIds.length - 1; i >= 0; i--) {
      const shot = data.visits[row.visitIds[i]]?.screenshots.at(-1);
      if (shot && thumbs[shot.id]) return thumbs[shot.id];
    }
    return undefined;
  }

  const open = (url: string, visitId?: string) => request({ cmd: 'dude.open', url, visitId });

  /** Tabs opened from the visits of a row (↗ badge). */
  const spawnedFrom = (row: Row) => (data ? data.children.filter((c) => c.spawnedFromVisitId && row.visitIds.includes(c.spawnedFromVisitId)).length : 0);

  // Cards by day of last activity or by site; tabs opened from another tab below it.
  let groupBy = $state<GroupBy>(localStorage.getItem('dude.sessions.groupBy') === 'site' ? 'site' : 'day');
  $effect(() => localStorage.setItem('dude.sessions.groupBy', groupBy));
  const groups = $derived(groupCards(cards, groupBy));
  const hm = (t: number) => new Date(t).toLocaleTimeString([], { timeStyle: 'short' });
  const selectedCard = $derived(cards.find((c) => c.id === selectedId));
</script>

<svelte:window bind:innerHeight={winH} />

<div class="app">
  <aside>
    <header><h1>dude</h1><span class="sub">tab sessions</span><a class="settings" href={browser.runtime.getURL('/options.html')}>settings</a></header>
    <input class="search" type="search" placeholder="Search titles, addresses, page text…" bind:value={q} aria-label="Search" />
    <div class="filters">
      <select bind:value={range} aria-label="Time range">
        <option value="any">any time</option>
        <option value="day">last 24 h</option>
        <option value="week">last 7 days</option>
        <option value="month">last 30 days</option>
      </select>
      <input type="text" placeholder="domain" bind:value={host} aria-label="Domain" />
      <label title="Only the selected session and the tabs linked to it by 'opened from'"><input type="checkbox" bind:checked={familyOnly} disabled={!selectedId} /> this tab family</label>
      <label title="Only sessions whose tab is still open"><input type="checkbox" bind:checked={openOnly} onchange={loadList} /> open tabs</label>
      <label title="Only the pages you starred (search, History, Most read, Wall; picked out in the Timeline)"><input type="checkbox" bind:checked={starredOnly} /> ★ starred</label>
      <select bind:value={groupBy} aria-label="Group sessions">
        <option value="day">by day</option>
        <option value="site">by site</option>
      </select>
    </div>
    <div class="panels" role="tablist">
      {#each PANELS as p}
        <button role="tab" aria-selected={panel === p.id} class:on={panel === p.id} title={p.title} onclick={() => ((panel = p.id), p.id === 'timeline' && (timelineAt = undefined))}>{p.label}</button>
      {/each}
    </div>
    {#if indexing}<p class="empty">Preparing the search: indexing page text… {indexing.total ? `${indexing.done.toLocaleString()} of ${indexing.total.toLocaleString()}` : ''}</p>{/if}
    {#if q.trim()}
      {#if ix}<SearchResults hits={shownHits} ancestors={(id) => ix!.ancestors(id)} {thumbs} onShow={showDoc} onOpen={(d) => open(d.url, d.id)} />{/if}
    {:else}
    {#each groups as group (group.label)}
      <h2 class:site={groupBy === 'site'}>{group.label}</h2>
      {#each group.items as { card: c, depth } (c.id)}
        <button class="card" class:on={c.id === selectedId} class:nested={depth > 0} style:--depth={depth} onclick={() => select(c.id)}>
          <span class="top">
            <span class="title">{c.title ?? '…'}</span>
            {#if c.open}<span class="live" title="The tab is still open">open</span>{/if}
            <span class="time">{hm(c.createdAt)}{c.lastAt - c.createdAt > 60_000 ? `–${hm(c.lastAt)}` : ''}</span>
          </span>
          {#if c.spawnedFrom && depth === 0}<span class="from">{c.spawnedFrom.kind === 'duplicate' ? '⧉ duplicate of' : '↳ from'} {c.spawnedFrom.title ?? '…'}</span>{/if}
          <span class="strip">
            {#each c.thumbs as id (id)}{#if thumbs[id]}<img src={thumbs[id]} alt="" />{/if}{/each}
          </span>
          <span class="meta">{c.visitCount} page{c.visitCount === 1 ? '' : 's'}{c.imported ? ' · imported' : ''}</span>
        </button>
      {/each}
    {:else}
      <p class="empty">{openOnly ? 'No open tab has a recorded session.' : 'Nothing recorded yet. Browse a little and come back.'}</p>
    {/each}
    {/if}
  </aside>

  <main>
    {#if job}
      <div class="toast" role="status">
        {#if job.cancelled}Open with path cancelled.
        {:else if job.done}Opened {job.total} page{job.total === 1 ? '' : 's'} — the new tab's Back button now walks back through them.
        {:else}Opening page {job.step} of {job.total}… <button class="link" onclick={cancelPath}>Cancel</button>{/if}
      </div>
    {/if}
    {#if panel === 'history'}
      {#if docsLoaded}<HistoryFlow visits={browseDocs} terms={hitTerms} onShow={showDoc} onOpen={(d) => open(d.url, d.id)} onStar={(d, starred) => mark(d.id, { starred })} onTimeline={showTimeline} />{:else}<p class="empty">Loading…</p>{/if}
    {:else if panel === 'top'}
      {#if docsLoaded}<TopPages docs={browseDocs} onShow={showDoc} onOpen={(d) => open(d.url, d.id)} />{:else}<p class="empty">Loading…</p>{/if}
    {:else if panel === 'timeline'}
      {#if tl && docsLoaded}
        {#key timelineAt}
          <TimelineView {tl} docOf={(v) => liveDocs.get(visitKey(v))} matches={timelineMatch} at={timelineAt} onShow={showDoc} onOpen={(url, d) => open(url, d?.id)} />
        {/key}
      {:else}<p class="empty">Replaying the log…</p>{/if}
    {:else if panel === 'wall'}
      {#if docsLoaded}<ThumbWall docs={wallDocs} onShow={showDoc} />{:else}<p class="empty">Loading…</p>{/if}
    {:else if data && view}
      <header class="head">
        <div>
          <h1>{selectedCard?.title ?? 'Session'}</h1>
          <p class="sub">
            {new Date(data.session.createdAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}
            · {data.session.closedAt === undefined ? 'tab open' : 'tab closed'}
            {#if data.parent}· <button class="link" onclick={() => select(data!.parent!.id)}>{data.session.spawnedFrom?.kind === 'duplicate' ? 'duplicated from' : 'opened from'} {data.spawnVisit?.title ?? data.parent.title ?? '…'}</button>{/if}
            {#if data.children.length}· {data.children.length} tab{data.children.length === 1 ? '' : 's'} opened from here{/if}
            {#if data.session.imported}· imported from Chrome's history{/if}
            · <button class="link bad" onclick={deleteSession}>delete session</button>
          </p>
        </div>
        <div class="head-tools">
          <label class="play-pick">
            <select aria-label="What to play back" onchange={(e) => play(e.currentTarget.value as Scope)} value={playScope ?? ''}>
              <option value="" disabled>▶ Play back…</option>
              <option value="session">this tab</option>
              <option value="family">this tab and the tabs opened from it</option>
              <option value="day">the whole day, all tabs</option>
            </select>
          </label>
          {#if playScope}
            <button class="close-play" onclick={() => ((playScope = null), (tl = null))}>Close playback</button>
          {:else}
            <div class="modes" role="tablist">
              {#each MODES as m}
                <button role="tab" aria-selected={mode === m.id} class:on={mode === m.id} onclick={() => (mode = m.id)}>{m.label}</button>
              {/each}
            </div>
          {/if}
        </div>
      </header>
      {#if playScope}
        {#if building || !tl}<p class="empty">Replaying the log…</p>
        {:else if playing}
          {#key playScope + replaySession}
            <Playback {tl} steps={playing.steps} lanes={playing.lanes} />
          {/key}
        {:else}<p class="empty">This session isn't in the log (it may predate a rebuild).</p>{/if}
      {:else}
      <div class="work" class:wide bind:this={workEl} style:--details-w="{detailsW ?? DETAILS_W}px">
      <div class="graph" bind:this={graphEl}>
        {#key data.session.id + mode}
          <FlowGraph {view} {mode} {folding} onFolding={setFolding} onUnfold={unfold} sessionId={data.session.id} height={wide ? sideH : graphH[mode]} thumb={thumbOf} spawned={spawnedFrom} selected={selectedRow?.key} onSelect={(r) => (selectedKey = r.key)} onOpen={(r) => open(r.url, r.visitIds.at(-1))} />
        {/key}
      </div>
      {#if wide}
        <Splitter vertical value={detailsW} measure={() => DETAILS_W} min={280} max={Math.max(320, (workEl?.clientWidth ?? 1200) - 420)} label="Details width" onChange={setDetailsW} />
      {:else}
        <Splitter value={graphH[mode]} measure={() => graphEl?.querySelector('.flow')?.clientHeight ?? 300} label="Graph height" onChange={setGraphH} />
      {/if}
      {#if selectedVisits.length}
        <VisitDetails
          side={wide}
          visits={selectedVisits}
          children={data.children.filter((c) => selectedVisits.some((v) => v.id === c.spawnedFromVisitId))}
          onOpen={(v) => open(v.url, v.id)}
          onOpenPath={openPath}
          onShowSession={select}
          onDelete={deleteVisit}
          onMark={(v, m) => mark(v.id, m)}
        />
      {/if}
      </div>
      {/if}
    {:else if selectedId}
      <p class="empty">Loading…</p>
    {/if}
  </main>
</div>

<style>
  :global(body) {
    margin: 0;
    font: 13px/1.4 system-ui, sans-serif;
    color-scheme: light dark;
    background: Canvas;
    color: CanvasText;
  }
  .app {
    display: grid;
    grid-template-columns: 320px minmax(0, 1fr);
    height: 100vh;
  }
  aside {
    overflow-y: auto;
    border-right: 1px solid color-mix(in srgb, CanvasText 12%, transparent);
    padding: 12px 10px 24px;
    background: color-mix(in srgb, CanvasText 2%, Canvas);
  }
  aside header {
    display: flex;
    align-items: baseline;
    gap: 8px;
    padding: 0 4px 6px;
  }
  aside h1 {
    font-size: 18px;
    margin: 0;
  }
  .sub {
    opacity: 0.6;
    font-size: 12px;
    margin: 2px 0 0;
  }
  aside h2 {
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    opacity: 0.6;
    margin: 14px 4px 4px;
  }
  .card {
    all: unset;
    box-sizing: border-box;
    cursor: pointer;
    display: flex;
    flex-direction: column;
    gap: 3px;
    width: 100%;
    padding: 7px 8px;
    border-radius: 8px;
    margin-bottom: 2px;
  }
  aside h2.site {
    text-transform: none;
  }
  /* opened from the card above: indented, with a line back to it */
  .card.nested {
    margin-left: calc(var(--depth) * 14px);
    width: calc(100% - var(--depth) * 14px);
    border-left: 2px solid color-mix(in srgb, #2f7de1 35%, transparent);
    border-radius: 0 8px 8px 0;
  }
  .card:hover {
    background: color-mix(in srgb, CanvasText 6%, transparent);
  }
  .card.on {
    background: color-mix(in srgb, #2f7de1 14%, transparent);
  }
  .card:focus-visible {
    outline: 2px solid #2f7de1;
  }
  .top {
    display: flex;
    gap: 8px;
    align-items: baseline;
  }
  .card .title {
    flex: 1;
    min-width: 0;
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .live {
    flex: none;
    font-size: 10px;
    font-weight: 600;
    line-height: 16px;
    padding: 0 6px;
    border-radius: 8px;
    color: #1a7f37;
    background: color-mix(in srgb, #1a7f37 14%, transparent);
  }
  .time,
  .meta,
  .from {
    font-size: 11px;
    opacity: 0.6;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .strip {
    display: flex;
    gap: 3px;
    overflow: hidden;
  }
  .strip img {
    width: 46px;
    height: 26px;
    object-fit: cover;
    object-position: top;
    border-radius: 3px;
    flex: none;
    border: 1px solid color-mix(in srgb, CanvasText 10%, transparent);
  }
  .work {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .work.wide {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto var(--details-w);
    gap: 8px;
    align-items: start;
  }
  .work.wide > :global(.splitter) {
    align-self: stretch;
  }
  main {
    overflow-y: auto;
    padding: 14px 18px 32px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .head {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 12px;
  }
  .head h1 {
    font-size: 17px;
    margin: 0;
  }
  .head-tools {
    display: flex;
    gap: 8px;
    align-items: center;
    flex: none;
  }
  .play-pick select,
  .close-play {
    font: inherit;
    font-size: 12px;
    padding: 3px 8px;
    border-radius: 6px;
    border: 1px solid color-mix(in srgb, #2f7de1 45%, transparent);
    background: color-mix(in srgb, #2f7de1 10%, Canvas);
    color: CanvasText;
    cursor: pointer;
  }
  .modes {
    display: flex;
    gap: 2px;
    background: color-mix(in srgb, CanvasText 8%, transparent);
    border-radius: 7px;
    padding: 2px;
    flex: none;
  }
  .modes button {
    all: unset;
    cursor: pointer;
    padding: 3px 10px;
    border-radius: 5px;
    font-size: 12px;
  }
  .modes button.on {
    background: Canvas;
    box-shadow: 0 0 0 1px color-mix(in srgb, CanvasText 15%, transparent);
  }
  .link {
    all: unset;
    cursor: pointer;
    color: #2f7de1;
  }
  .link:hover {
    text-decoration: underline;
  }
  .link.bad {
    color: #c0392b;
  }
  .settings {
    margin-left: auto;
    font-size: 12px;
    color: #2f7de1;
  }
  .empty {
    opacity: 0.7;
    padding: 8px 4px;
  }
  .search {
    width: 100%;
    box-sizing: border-box;
    padding: 7px 9px;
    border-radius: 7px;
    border: 1px solid color-mix(in srgb, CanvasText 20%, transparent);
    background: Canvas;
    color: CanvasText;
    font: inherit;
  }
  .filters {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    align-items: center;
    margin: 6px 0;
    font-size: 11.5px;
  }
  .filters select,
  .filters input[type='text'] {
    font: inherit;
    padding: 2px 5px;
    border-radius: 5px;
    border: 1px solid color-mix(in srgb, CanvasText 18%, transparent);
    background: Canvas;
    color: CanvasText;
  }
  .filters input[type='text'] {
    width: 90px;
  }
  .panels {
    display: flex;
    gap: 2px;
    background: color-mix(in srgb, CanvasText 8%, transparent);
    border-radius: 7px;
    padding: 2px;
    margin: 4px 0 6px;
  }
  .panels button {
    all: unset;
    cursor: pointer;
    flex: 1;
    text-align: center;
    white-space: nowrap;
    padding: 3px 4px;
    border-radius: 5px;
    font-size: 12px;
  }
  .panels button.on {
    background: Canvas;
    box-shadow: 0 0 0 1px color-mix(in srgb, CanvasText 15%, transparent);
  }
  .toast {
    position: sticky;
    top: 0;
    z-index: 2;
    padding: 8px 12px;
    border-radius: 8px;
    background: color-mix(in srgb, #2f7de1 16%, Canvas);
    border: 1px solid color-mix(in srgb, #2f7de1 40%, transparent);
  }
</style>
