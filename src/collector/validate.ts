export const ENDPOINT = 'https://api.listenbrainz.org/1/stats/sitewide/artists?count=100&offset=0&range=this_week';
export const CONTEXT = ['listenbrainz', 'sitewide', 'artists:this_week:count=100:offset=0'] as const;
export type ArtistEntry = { name: string; mbid: string | null; listens: number; position: number };
export type Report = { from: number; to: number; updated: number; entries: ArtistEntry[]; duplicateMbids: string[] };
export class ValidationError extends Error {
  constructor(public readonly code: string) { super(code); }
}
function requireValue(ok: unknown, code: string): asserts ok {
  if (!ok) throw new ValidationError(code);
}
function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function integer(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}
export function weekStart(now: number): number {
  const date = new Date(now);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  return date.getTime() / 1000;
}
export function validateResponse(value: unknown, now: number): Report {
  requireValue(object(value) && object(value.payload), 'INVALID_STRUCTURE');
  const p = value.payload;
  requireValue(p.range === 'this_week' && p.offset === 0, 'INVALID_REQUEST_CONTEXT');
  requireValue(Array.isArray(p.artists) && p.artists.length <= 100, 'INVALID_ARTISTS');
  requireValue(integer(p.count) && p.count === p.artists.length, 'INVALID_COUNT');
  requireValue(integer(p.total_artist_count) && p.total_artist_count >= p.count, 'INVALID_TOTAL_COUNT');
  for (const key of ['from_ts', 'to_ts', 'last_updated']) {
    requireValue(integer(p[key]) && (p[key] as number) > 0 && (p[key] as number) <= 253402300799, 'INVALID_TIMESTAMP');
  }
  const from = p.from_ts as number, to = p.to_ts as number, updated = p.last_updated as number;
  requireValue(to > from && to - from <= 7 * 86400, 'INVALID_PERIOD');
  // A report may describe a whole week, including a future reporting boundary.
  // Its generation time must not be materially in the future.
  requireValue(from <= now / 1000 + 300 && updated <= now / 1000 + 300, 'FUTURE_TIMESTAMP');
  const seen = new Set<string>(), duplicates = new Set<string>();
  const entries = p.artists.map((entry, index): ArtistEntry => {
    requireValue(object(entry), 'INVALID_ARTIST');
    requireValue(typeof entry.artist_name === 'string' && entry.artist_name.trim().length > 0
      && entry.artist_name.length <= 1000 && !/[\u0000-\u001f\u007f]/u.test(entry.artist_name), 'INVALID_NAME');
    requireValue(integer(entry.listen_count), 'INVALID_LISTEN_COUNT');
    const raw = entry.artist_mbid;
    requireValue(raw === undefined || raw === null || raw === '' ||
      (typeof raw === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw)), 'INVALID_MBID');
    const mbid = typeof raw === 'string' && raw !== '' ? raw.toLowerCase() : null;
    if (mbid) { if (seen.has(mbid)) duplicates.add(mbid); seen.add(mbid); }
    return { name: entry.artist_name, mbid, listens: entry.listen_count, position: index + 1 };
  });
  return { from, to, updated, entries, duplicateMbids: [...duplicates] };
}
export function classify(report: Report, now: number, maxAgeHours: number): 'fresh' | 'stale_response' | 'previous_period' {
  // Previous-period takes precedence over age; no rewriting of from_ts/to_ts.
  if (report.from < weekStart(now)) return 'previous_period';
  if (report.from !== weekStart(now)) throw new ValidationError('UNEXPECTED_PERIOD_START');
  return now / 1000 - report.updated > maxAgeHours * 3600 ? 'stale_response' : 'fresh';
}
