// Small formatting helpers shared by the sessions app's views.

/** "45 s", "6 min", "1 h 12 min": how long something was looked at. */
export function duration(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  return m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`;
}

/** Local calendar day as YYYY-MM-DD (sorts, and keys the calendar). */
export function dayKey(t: number): string {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Local midnight at the start of the day of `t`. */
export function dayStart(t: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Start of the day `key` names. */
export function dayOfKey(key: string): number {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d).getTime();
}

/** Start of the next day (days have 23 to 25 hours). */
export function nextDay(start: number): number {
  const d = new Date(start);
  d.setDate(d.getDate() + 1);
  return d.getTime();
}

export const clock = (t: number) => new Date(t).toLocaleTimeString([], { timeStyle: 'short' });

/** A steady colour per site, readable on light and dark. */
export function hostColor(host: string): string {
  let h = 0;
  for (let i = 0; i < host.length; i++) h = (h * 31 + host.charCodeAt(i)) >>> 0;
  return `hsl(${h % 360} 55% 48%)`;
}
