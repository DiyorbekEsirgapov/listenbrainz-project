import { randomUUID, createHash } from 'node:crypto';
import { Client } from 'pg';
import { PILOT_CONFIG, Json, ParsedListen, PilotError, schemaName } from './model';

export class PilotStore {
  readonly s: string;
  constructor(readonly db: Client,schema='pilot_private') { this.s=schemaName(schema); }
  async current() { return (await this.db.query(`SELECT * FROM ${this.s}.pilots ORDER BY starts_at DESC LIMIT 1`)).rows[0]; }
  async initialize(usernames: string[],version: string,agent: string) {
    if (usernames.length!==20||new Set(usernames.map(u=>u.toLowerCase())).size!==20
      ||usernames.some(u=>!u.trim()||u!==u.trim()||u==='.'||u==='..'||/[\u0000-\u001f/\\]/.test(u))||!version.trim()) throw new PilotError('INVALID_COHORT');
    await this.db.query('BEGIN');
    try {
      await this.db.query('SELECT pg_advisory_xact_lock(71204724)');
      const existing=await this.current();
      if (existing) {
        const stored=await this.db.query(`SELECT username FROM ${this.s}.accounts WHERE pilot_id=$1 ORDER BY pseudonym`,[existing.pilot_id]);
        if (existing.cohort_version!==version||JSON.stringify(stored.rows.map(r=>r.username))!==JSON.stringify(usernames)) throw new PilotError('COHORT_CHANGED');
        await this.db.query('COMMIT'); return existing;
      }
      const pilotId=randomUUID();
      // Database clock is the real UTC instant. No backdating or silent fresh window on resume.
      const row=(await this.db.query(`WITH t AS (SELECT clock_timestamp()::timestamptz(3) AS start)
        INSERT INTO ${this.s}.pilots(pilot_id,cohort_version,starts_at,ends_at,config)
        SELECT $1,$2,start,start+interval '24 hours',$3::jsonb FROM t RETURNING *`,
      [pilotId,version,JSON.stringify({...PILOT_CONFIG,user_agent_sha256:createHash('sha256').update(agent).digest('hex')})])).rows[0];
      for(let i=0;i<usernames.length;i++) await this.db.query(`INSERT INTO ${this.s}.accounts
        (pilot_id,account_id,pseudonym,username,covered_until) VALUES($1,$2,$3,$4,$5)`,
      [pilotId,randomUUID(),`P${String(i+1).padStart(2,'0')}`,usernames[i],row.starts_at]);
      await this.db.query('COMMIT'); return row;
    } catch(error) { await this.db.query('ROLLBACK'); throw error; }
  }
  async hash(value: unknown): Promise<Buffer> {
    return (await this.db.query(`SELECT sha256(convert_to($1::jsonb::text,'UTF8')) AS hash`,[JSON.stringify(value)])).rows[0].hash;
  }
  async putEvents(request: string,pilot: Json,account: Json,entries: ParsedListen[],retrieved: Date): Promise<number> {
    let added=0;
    const seen=new Set<string>();
    for(let ordinal=0;ordinal<entries.length;ordinal++) {
      const e=entries[ordinal];
      const hash=await this.hash(e.raw),key=await this.hash(e.identity),keyHex=key.toString('hex');
      const inserted=await this.db.query(`INSERT INTO ${this.s}.events(event_id,pilot_id,account_id,identity_data,
        listened_at,first_retrieved_at,last_retrieved_at,recording_msid,recording_mbid,artist_credit,track_name,
        artist_mbids,mapped_artist_mbids,submitted_artist_mbids,artist_id_source,first_payload)
        VALUES($1,$2,$3,$4::jsonb,$5,$6,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb)
        ON CONFLICT(pilot_id,account_id,event_key) DO NOTHING RETURNING event_id`,
      [randomUUID(),pilot.pilot_id,account.account_id,JSON.stringify(e.identity),e.time,retrieved,e.msid,e.recording,e.artist,e.track,
        e.artists,e.mapped,e.submitted,e.artistSource,JSON.stringify(e.raw)]);
      let eventId=inserted.rows[0]?.event_id;
      if (eventId) added++;
      const wasNew=!!eventId;
      if (!eventId) eventId=(await this.db.query(`SELECT event_id FROM ${this.s}.events WHERE pilot_id=$1 AND account_id=$2 AND event_key=$3`,
        [pilot.pilot_id,account.account_id,key])).rows[0].event_id;
      await this.db.query(`UPDATE ${this.s}.events SET last_retrieved_at=greatest(last_retrieved_at,$2),
        ambiguity_flags=ARRAY(SELECT DISTINCT f FROM unnest(ambiguity_flags ||
          CASE WHEN first_payload_sha256<>$3 THEN ARRAY['METADATA_VARIANT'] ELSE '{}'::text[] END ||
          CASE WHEN $4::boolean THEN ARRAY['SAME_RESPONSE_COLLISION'] ELSE '{}'::text[] END) f)
        WHERE event_id=$1`,[eventId,retrieved,hash,seen.has(keyHex)]);
      await this.db.query(`INSERT INTO ${this.s}.sightings(request_id,pilot_id,account_id,ordinal,event_id,payload_sha256,was_new)
        VALUES($1,$2,$3,$4,$5,$6,$7)`,[request,pilot.pilot_id,account.account_id,e.ordinal??ordinal,eventId,hash,wasNew]);
      seen.add(keyHex);
    }
    return added;
  }
}
