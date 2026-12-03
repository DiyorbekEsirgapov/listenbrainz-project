export const PILOT_CONFIG = Object.freeze({ duration_seconds: 86400, interval_seconds: 1800,
  overlap_seconds: 3600, reconciliation_grace_seconds: 600, page_size: 1000,
  max_pages_per_poll: 20, max_attempts: 3, timeout_ms: 20000, max_inline_wait_ms: 30000 });
export type PilotConfig = typeof PILOT_CONFIG;
export type Json = Record<string, unknown>;
export class PilotError extends Error { constructor(public code: string) { super(code); } }
export function object(v: unknown): v is Json { return !!v && typeof v==='object' && !Array.isArray(v); }
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function id(v: unknown): string | null { return typeof v==='string' && uuid.test(v) ? v.toLowerCase() : null; }
function ids(v: unknown): string[] { return Array.isArray(v) ? [...new Set(v.map(id).filter((v): v is string=>!!v))] : []; }
function text(v: unknown): v is string { return typeof v==='string' && !!v.trim() && v.length<=4096 && !/[\u0000-\u001f\u007f]/.test(v); }
export type ParsedListen = { time: number; identity: Json; raw: Json; msid: string|null; recording: string|null;
  ordinal?: number;
  artist: string; track: string; mapped: string[]; submitted: string[]; artists: string[];
  artistSource: 'mapped'|'submitted'|'unresolved' };
export function parseListen(value: unknown, username: string, now: number): ParsedListen {
  if (!object(value) || !Number.isSafeInteger(value.listened_at) || Number(value.listened_at)<=0
    || Number(value.listened_at)>Math.floor(now/1000)+300 || !object(value.track_metadata)) throw new PilotError('INVALID_LISTEN');
  if (value.user_name!==undefined && (typeof value.user_name!=='string' || value.user_name.toLowerCase()!==username.toLowerCase())) throw new PilotError('WRONG_ACCOUNT');
  const m=value.track_metadata;
  if (!text(m.artist_name) || !text(m.track_name)) throw new PilotError('INVALID_METADATA');
  const additional=object(m.additional_info)?m.additional_info:{};
  const mapping=object(m.mbid_mapping)?m.mbid_mapping:{};
  const mapped=ids([...(Array.isArray(mapping.artist_mbids)?mapping.artist_mbids:[]),
    ...(Array.isArray(mapping.artists)?mapping.artists.filter(object).map(a=>a.artist_mbid):[])]), submitted=ids(additional.artist_mbids);
  const msid=id(value.recording_msid)??id(additional.recording_msid);
  const recording=id(mapping.recording_mbid)??id(additional.recording_mbid);
  // Neither recording_msid nor inserted_at is a documented unique listen-event ID.
  // Exclude mutable server MBID mapping from the fallback key.
  const recordingIdentity=msid?{recording_msid:msid}:id(additional.recording_mbid)
    ?{submitted_recording_mbid:id(additional.recording_mbid)}
    :{artist_credit:m.artist_name,track_name:m.track_name,release_name:typeof m.release_name==='string'?m.release_name:null};
  return {time:Number(value.listened_at),identity:{listened_at:value.listened_at,...recordingIdentity},raw:value,
    msid,recording,artist:m.artist_name,track:m.track_name,mapped,submitted,
    artists:mapped.length?mapped:submitted,artistSource:mapped.length?'mapped':submitted.length?'submitted':'unresolved'};
}
export function parsePage(value: unknown, username: string, count: number, now: number, params: Json): ParsedListen[] {
  if (!object(value)||!object(value.payload)) throw new PilotError('INVALID_RESPONSE');
  const p=value.payload;
  if (!Array.isArray(p.listens)||p.listens.length>count||p.count!==p.listens.length
    ||typeof p.user_id!=='string'||p.user_id.toLowerCase()!==username.toLowerCase()) throw new PilotError('INVALID_RESPONSE');
  const entries=p.listens.map((v,i)=>({...parseListen(v,username,now),ordinal:i}));
  for (let i=0;i<entries.length;i++) {
    if (i>0&&entries[i].time>entries[i-1].time) throw new PilotError('UNSORTED_RESPONSE');
    if (typeof params.min_ts==='number'&&entries[i].time<=params.min_ts) throw new PilotError('MIN_TS_VIOLATION');
    if (typeof params.max_ts==='number'&&entries[i].time>=params.max_ts) throw new PilotError('MAX_TS_VIOLATION');
  }
  return entries;
}
export function eligible(time: number,start: Date,end: Date): boolean { return time*1000>=start.getTime()&&time*1000<end.getTime(); }
export type Cursor = { page: number; min_ts?: number; max_ts?: number };
export function firstCursor(lower: Date): Cursor { return {page:0,min_ts:Math.ceil(lower.getTime()/1000)-1}; }
export function advance(entries: ParsedListen[],cursor: Cursor,lower: Date,pageSize: number,maxPages: number) {
  if (entries.length<pageSize || (entries.length>0&&entries.at(-1)!.time*1000<lower.getTime())) {
    return {status:'complete' as const,cursor,gap:null};
  }
  const oldest=entries.at(-1)!.time;
  // Re-read the whole boundary second rather than silently skip tied listens.
  if (cursor.max_ts!==undefined&&oldest+1>=cursor.max_ts) return {status:'uncertain' as const,cursor,gap:'TIMESTAMP_SATURATION'};
  if (cursor.page+1>=maxPages) return {status:'uncertain' as const,cursor,gap:'PAGE_LIMIT'};
  return {status:'running' as const,cursor:{page:cursor.page+1,max_ts:oldest+1},gap:null};
}
export function schemaName(value='pilot_private'): string {
  if (!/^(pilot_private|pilot_test_[a-f0-9]{32})$/.test(value)) throw new PilotError('INVALID_SCHEMA');
  return value;
}
