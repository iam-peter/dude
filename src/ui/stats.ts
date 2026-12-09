// "Most read" (src/ui/TopPages.svelte): the recorded pages added up per page or per site.

import type { SearchDoc } from '@/search';
import { withoutHash } from '@/core/url';

export interface TopRow {
  key: string;
  /** The latest visit: what a click shows. */
  doc: SearchDoc;
  visits: number;
  dwellMs: number;
  lastAt: number;
  /** By site: the number of different pages. */
  pages: number;
}

export type TopBy = 'page' | 'site';
export type TopSort = 'time' | 'visits';

/** `docs` in any order; inherited copies should be filtered out before. */
export function topPages(docs: SearchDoc[], by: TopBy, sort: TopSort): TopRow[] {
  const rows = new Map<string, TopRow>();
  const pages = new Map<string, Set<string>>();
  for (const d of docs) {
    const page = withoutHash(d.url);
    const key = by === 'site' ? d.host : page;
    let r = rows.get(key);
    if (!r) {
      rows.set(key, (r = { key, doc: d, visits: 0, dwellMs: 0, lastAt: 0, pages: 0 }));
      pages.set(key, new Set());
    }
    r.visits++;
    r.dwellMs += d.dwellMs ?? 0;
    if (d.lastAt > r.lastAt) {
      r.lastAt = d.lastAt;
      r.doc = d;
    }
    pages.get(key)!.add(page);
  }
  for (const r of rows.values()) r.pages = pages.get(r.key)!.size;
  const n = (r: TopRow) => (sort === 'time' ? r.dwellMs : r.visits);
  return [...rows.values()].sort((a, b) => n(b) - n(a) || b.lastAt - a.lastAt);
}
