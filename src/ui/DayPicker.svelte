<!--
  Jump to a day: a button showing the current day that opens a month calendar. Days with
  activity are tinted by how much there was; the others can't be picked.
-->
<script lang="ts">
  import { dayKey, dayOfKey } from './format';
  import { dayLabel } from './session-list';

  interface Props {
    /** Activity per day (YYYY-MM-DD → any measure: pages, milliseconds). */
    counts: Map<string, number>;
    value?: string;
    onPick: (key: string) => void;
    /** What a day's number means, for its tooltip. */
    describe?: (n: number) => string;
    /** Which edge of the button the calendar hangs from. */
    align?: 'left' | 'right';
  }
  let { counts, value, onPick, describe = (n) => `${n} page${n === 1 ? '' : 's'}`, align = 'left' }: Props = $props();

  let open = $state(false);
  let root = $state<HTMLElement>();
  // first day of the month shown
  let month = $state(new Date());
  function toggle() {
    open = !open;
    if (open) {
      const d = value ? new Date(dayOfKey(value)) : new Date();
      month = new Date(d.getFullYear(), d.getMonth(), 1);
    }
  }
  const max = $derived(Math.max(1, ...counts.values()));
  const keys = $derived([...counts.keys()].sort());
  const cells = $derived.by(() => {
    const y = month.getFullYear();
    const m = month.getMonth();
    const lead = (new Date(y, m, 1).getDay() + 6) % 7; // weeks start on Monday
    const days = new Date(y, m + 1, 0).getDate();
    const out: ({ key: string; day: number; n: number } | null)[] = Array.from({ length: lead }, () => null);
    for (let d = 1; d <= days; d++) {
      const key = dayKey(new Date(y, m, d).getTime());
      out.push({ key, day: d, n: counts.get(key) ?? 0 });
    }
    return out;
  });
  const monthKey = (d: Date) => dayKey(d.getTime()).slice(0, 7);
  const hasBefore = $derived(keys.length > 0 && keys[0].slice(0, 7) < monthKey(month));
  const hasAfter = $derived(keys.length > 0 && keys.at(-1)!.slice(0, 7) > monthKey(month));
  const shift = (by: number) => (month = new Date(month.getFullYear(), month.getMonth() + by, 1));
  function pick(key: string) {
    open = false;
    onPick(key);
  }
  const WEEK = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
</script>

<svelte:window
  onpointerdown={(e) => open && root && !root.contains(e.target as Node) && (open = false)}
  onkeydown={(e) => open && e.key === 'Escape' && (open = false)}
/>

<span class="picker" bind:this={root}>
  <button class="now" onclick={toggle} aria-expanded={open} aria-haspopup="dialog" title="Jump to a day">
    <span aria-hidden="true">▦</span> {value ? dayLabel(dayOfKey(value)) : 'Pick a day'}
  </button>
  {#if open}
    <div class="pop" class:right={align === 'right'} role="dialog" aria-label="Pick a day">
      <div class="head">
        <button onclick={() => shift(-1)} disabled={!hasBefore} aria-label="Previous month">‹</button>
        <strong>{month.toLocaleDateString([], { month: 'long', year: 'numeric' })}</strong>
        <button onclick={() => shift(1)} disabled={!hasAfter} aria-label="Next month">›</button>
      </div>
      <div class="grid">
        {#each WEEK as w}<span class="wd">{w}</span>{/each}
        {#each cells as c}
          {#if c}
            <button
              class="day"
              class:on={c.key === value}
              disabled={!c.n}
              style:--heat={c.n ? 0.12 + 0.5 * (c.n / max) : 0}
              title={c.n ? describe(c.n) : 'nothing recorded'}
              aria-label={`${new Date(dayOfKey(c.key)).toLocaleDateString([], { dateStyle: 'long' })}, ${c.n ? describe(c.n) : 'nothing recorded'}`}
              onclick={() => pick(c.key)}>{c.day}</button
            >
          {:else}<span></span>{/if}
        {/each}
      </div>
    </div>
  {/if}
</span>

<style>
  .picker {
    position: relative;
    display: inline-block;
  }
  .now {
    font: inherit;
    font-size: 12px;
    padding: 3px 9px;
    border-radius: 6px;
    border: 1px solid color-mix(in srgb, CanvasText 20%, transparent);
    background: Canvas;
    color: CanvasText;
    cursor: pointer;
    white-space: nowrap;
  }
  .pop {
    position: absolute;
    z-index: 40;
    top: calc(100% + 4px);
    left: 0;
    width: 236px;
    padding: 8px;
    border-radius: 10px;
    background: Canvas;
    border: 1px solid color-mix(in srgb, CanvasText 20%, transparent);
    box-shadow: 0 8px 24px rgb(0 0 0 / 0.25);
  }
  .pop.right {
    left: auto;
    right: 0;
  }
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 6px;
  }
  .head button {
    all: unset;
    cursor: pointer;
    width: 24px;
    height: 24px;
    text-align: center;
    border-radius: 6px;
    font-size: 16px;
  }
  .head button:disabled {
    opacity: 0.3;
    cursor: default;
  }
  .head button:not(:disabled):hover {
    background: color-mix(in srgb, CanvasText 8%, transparent);
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(7, 1fr);
    gap: 2px;
  }
  .wd {
    text-align: center;
    font-size: 10.5px;
    opacity: 0.55;
  }
  .day {
    all: unset;
    cursor: pointer;
    text-align: center;
    line-height: 28px;
    border-radius: 6px;
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    background: color-mix(in srgb, #2f7de1 calc(var(--heat) * 100%), transparent);
  }
  .day:disabled {
    opacity: 0.35;
    cursor: default;
  }
  .day:not(:disabled):hover,
  .day:focus-visible,
  .head button:focus-visible {
    outline: 2px solid #2f7de1;
  }
  .day.on {
    outline: 2px solid #2f7de1;
    font-weight: 700;
  }
</style>
