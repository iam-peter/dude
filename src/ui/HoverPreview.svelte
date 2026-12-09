<!--
  A small card next to the pointer: the page's screenshot, its title and a line or two.
  Used where a row or a bar is too small to say what it stands for.
-->
<script lang="ts">
  import { ShotScope } from './shots';

  interface Props {
    shotId?: string;
    title: string;
    lines?: string[];
    x: number;
    y: number;
  }
  let { shotId, title, lines = [], x, y }: Props = $props();

  const W = 260;
  const shots = new ShotScope();
  $effect(() => () => shots.dispose());
  let src = $state<{ id: string; url: string }>();
  $effect(() => {
    const id = shotId;
    shots.keepOnly(id ? [id] : []);
    if (id) shots.url(id).then((u) => u && id === shotId && (src = { id, url: u }));
  });
  let h = $state(200);
  // beside the pointer, flipped where the window ends
  const left = $derived(x + 16 + W > window.innerWidth ? x - 16 - W : x + 16);
  const top = $derived(Math.max(4, y + 16 + h > window.innerHeight ? y - 8 - h : y + 16));
</script>

<div class="hover" style:left="{left}px" style:top="{top}px" style:width="{W}px" bind:clientHeight={h} role="tooltip">
  {#if shotId}
    {#if src?.id === shotId}<img src={src.url} alt="" />{:else}<span class="ph"></span>{/if}
  {/if}
  <strong>{title}</strong>
  {#each lines as l}<span>{l}</span>{/each}
</div>

<style>
  .hover {
    position: fixed;
    z-index: 50;
    pointer-events: none;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 6px;
    border-radius: 8px;
    background: Canvas;
    color: CanvasText;
    border: 1px solid color-mix(in srgb, CanvasText 20%, transparent);
    box-shadow: 0 6px 20px rgb(0 0 0 / 0.25);
    font-size: 12px;
  }
  img,
  .ph {
    display: block;
    width: 100%;
    aspect-ratio: 16 / 10;
    object-fit: cover;
    object-position: top left;
    border-radius: 5px;
    margin-bottom: 3px;
    background: color-mix(in srgb, CanvasText 8%, Canvas);
  }
  strong {
    overflow: hidden;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
  }
  span {
    opacity: 0.7;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
