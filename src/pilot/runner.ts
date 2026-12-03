import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { evidence } from '../collector/evidence';
import { HttpResult, requestOnce } from '../collector/http';
import { PilotStore } from './db';
import { advance, Cursor, eligible, firstCursor, Json, parsePage, PilotError } from './model';

export type Reply = HttpResult & { headers: Record<string,string|null> };
export type Runtime = {
  now: ()=>number; sleep:(ms:number)=>Promise<void>; stopped:()=>boolean;
  request:(url:string,agent:string,timeout:number)=>Promise<Reply>;
  loadCooldown:()=>Promise<number>; saveCooldown:(at:number)=>Promise<void>;
};
export const runtime: Runtime = {now:Date.now,sleep:ms=>new Promise(r=>setTimeout(r,ms)),stopped:()=>false,
  loadCooldown:async()=>0,saveCooldown:async()=>undefined,
  request:async(url,agent,timeout)=>{
    let headers: Record<string,string|null>={};
    const response=await requestOnce(agent,timeout,(async(_input,init)=>{
      const result=await fetch(url,init); // Default HTTPS trust and certificate verification remain enabled.
      headers=Object.fromEntries(['date','retry-after','x-ratelimit-limit','x-ratelimit-remaining',
        'x-ratelimit-reset-in','x-ratelimit-reset','content-type'].map(k=>[k,result.headers.get(k)]));
      return result;
    }) as typeof fetch);
    return {...response,headers};
  }};

export class PilotRunner {
  constructor(readonly store:PilotStore,readonly agent:string,readonly secrets:string[]=[],readonly rt:Runtime=runtime) {}
  private async stopped(pilot:Json) {
    return this.rt.stopped()||(await this.store.db.query(`SELECT stop_requested FROM ${this.store.s}.pilots WHERE pilot_id=$1`,[pilot.pilot_id])).rows[0].stop_requested;
  }
  private async finish(pilot:Json,account:Json,poll:Json,status:string,gap:string|null) {
    const {db,s}=this.store;
    await db.query(`UPDATE ${s}.polls SET status=$2,finished_at=clock_timestamp(),gap_reason=$3,
      quiet=($2='complete' AND new_events=0) WHERE poll_id=$1`,[poll.poll_id,status,gap]);
    await db.query(`UPDATE ${s}.accounts SET next_slot=$3+1,
      covered_until=CASE WHEN $4='complete' THEN greatest(covered_until,$5) ELSE covered_until END
      WHERE pilot_id=$1 AND account_id=$2`,[pilot.pilot_id,account.account_id,poll.slot,status,poll.window_end]);
    if(status==='complete') await db.query(`UPDATE ${s}.polls SET recovered_at=clock_timestamp()
      WHERE pilot_id=$1 AND account_id=$2 AND status IN ('failed','uncertain','missed') AND recovered_at IS NULL
      AND window_start >= $3 AND window_end <= $4`,[pilot.pilot_id,account.account_id,poll.window_start,poll.window_end]);
  }
  private async fail(pilot:Json,account:Json,poll:Json,code:string|null) {
    await this.store.db.query('BEGIN');
    try {await this.finish(pilot,account,poll,'failed',code);await this.store.db.query('COMMIT');}
    catch(error) {await this.store.db.query('ROLLBACK');throw error;}
  }
  private async page(pilot:Json,account:Json,poll:Json):Promise<'next'|'done'|'deferred'> {
    const {db,s}=this.store;
    const config=pilot.config as Record<string,number>;
    const cursor=poll.cursor as Cursor;
    const parameters:Json={count:config.page_size,...(cursor.min_ts===undefined?{max_ts:cursor.max_ts}:{min_ts:cursor.min_ts})};
    const endpoint=`https://api.listenbrainz.org/1/user/${encodeURIComponent(String(account.username))}/listens`;
    const url=new URL(endpoint); for(const [k,v] of Object.entries(parameters)) url.searchParams.set(k,String(v));
    let attempt=Number((await db.query(`SELECT coalesce(max(attempt),0)::int AS n FROM ${s}.requests WHERE poll_id=$1 AND page=$2`,[poll.poll_id,cursor.page])).rows[0].n)+1;
    while(attempt<=config.max_attempts) {
      if(await this.stopped(pilot)) return 'deferred';
      await db.query('SELECT pg_advisory_lock(71204722)');
      let response:Reply; let requestId:string;
      try {
        const gate=(await db.query(`SELECT next_request_at FROM ${s}.pilots WHERE pilot_id=$1`,[pilot.pilot_id])).rows[0].next_request_at as Date;
        const wait=Math.max(gate.getTime(),await this.rt.loadCooldown())-this.rt.now();
        if(wait>config.max_inline_wait_ms) return 'deferred';
        if(wait>0) await this.rt.sleep(wait);
        if(await this.stopped(pilot)) return 'deferred';
        const request=await db.query(`INSERT INTO ${s}.requests(pilot_id,account_id,poll_id,page,attempt,endpoint,parameters)
          VALUES($1,$2,$3,$4,$5,$6,$7::jsonb) RETURNING request_id`,
        [pilot.pilot_id,account.account_id,poll.poll_id,cursor.page,attempt,endpoint,JSON.stringify(parameters)]);
        requestId=request.rows[0].request_id;
        response=await this.rt.request(url.toString(),this.agent,config.timeout_ms);
        const backoff=response.error?Math.min(30,2**attempt):0;
        const nextAt=this.rt.now()+Math.max(response.retryAfterSeconds,backoff,1.1)*1000;
        await db.query(`UPDATE ${s}.pilots SET next_request_at=$2,heartbeat_at=clock_timestamp() WHERE pilot_id=$1`,[pilot.pilot_id,new Date(nextAt)]);
        await this.rt.saveCooldown(nextAt);
      } finally {await db.query('SELECT pg_advisory_unlock(71204722)');}
      const saved=evidence(response.text,this.secrets);
      let code=response.error; let entries: ReturnType<typeof parsePage>=[];
      if(!code) {
        try {
          if(!saved.parsed) throw new PilotError('INVALID_JSON');
          parsePage(JSON.parse(response.text),String(account.username),config.page_size,this.rt.now(),parameters);
          entries=parsePage(saved.value,String(account.username),config.page_size,this.rt.now(),parameters);
        } catch(error) {code=error instanceof PilotError?error.code:'INVALID_RESPONSE';}
      }
      await db.query('BEGIN');
      try {
        await db.query(`UPDATE ${s}.requests SET status=$2,finished_at=clock_timestamp(),http_status=$3,error_code=$4,
          response_payload=$5::jsonb,response_headers=$6::jsonb,returned_events=$7 WHERE request_id=$1`,
        [requestId,code?(response.error?'failed':'invalid'):'validated',response.status,code,JSON.stringify(saved.value),JSON.stringify(response.headers),code?null:entries.length]);
        if(!code) {
          const picked=entries.filter(e=>eligible(e.time,pilot.starts_at as Date,pilot.ends_at as Date)
            &&e.time*1000>=(poll.window_start as Date).getTime()&&e.time*1000<(poll.window_end as Date).getTime());
          const added=await this.store.putEvents(requestId,pilot,account,picked,new Date(this.rt.now()));
          const next=advance(entries,cursor,poll.window_start as Date,config.page_size,config.max_pages_per_poll);
          await db.query(`UPDATE ${s}.polls SET cursor=$2::jsonb,pages=pages+1,new_events=new_events+$3 WHERE poll_id=$1`,[poll.poll_id,JSON.stringify(next.cursor),added]);
          poll.cursor=next.cursor;
          if(next.status!=='running') await this.finish(pilot,account,poll,next.status,next.gap);
          await db.query('COMMIT');
          return next.status==='running'?'next':'done';
        }
        await db.query('COMMIT');
      } catch(error) {await db.query('ROLLBACK');throw error;}
      const transient=response.status===null||response.status===429||(response.status!==null&&response.status>=500);
      if(!transient||attempt===config.max_attempts) {
        await this.fail(pilot,account,poll,code);return 'done';
      }
      attempt++;
    }
    await this.fail(pilot,account,poll,'RETRY_LIMIT_AFTER_RESTART');return 'done';
  }
  async cycle() {
    const {db,s}=this.store;
    const pilot=await this.store.current();
    if(!pilot) throw new PilotError('INITIALIZE_PILOT_FIRST');
    if(pilot.finished_at) return {protocol_finished:true,accounts_polled:0};
    const config=pilot.config;
    await db.query(`UPDATE ${s}.requests SET status='interrupted',finished_at=clock_timestamp(),error_code='PROCESS_INTERRUPTED'
      WHERE pilot_id=$1 AND status='running'`,[pilot.pilot_id]);
    const accounts=(await db.query(`SELECT * FROM ${s}.accounts WHERE pilot_id=$1 ORDER BY pseudonym`,[pilot.pilot_id])).rows;
    let polled=0,deferred=false;
    for(const account of accounts) {
      if(await this.stopped(pilot)) break;
      const now=this.rt.now(),start=pilot.starts_at.getTime(),end=pilot.ends_at.getTime();
      const due=now>=end+config.reconciliation_grace_seconds*1000?48:Math.min(47,Math.floor((now-start)/(config.interval_seconds*1000)));
      let poll=(await db.query(`SELECT * FROM ${s}.polls WHERE pilot_id=$1 AND account_id=$2 AND status='running' ORDER BY slot LIMIT 1`,[pilot.pilot_id,account.account_id])).rows[0];
      if(!poll&&account.next_slot>due) continue;
      if(!poll) {
        // Missed scheduled polls remain explicit even if a later overlap recovers their events.
        for(let slot=account.next_slot;slot<due;slot++) await db.query(`INSERT INTO ${s}.polls
          (poll_id,pilot_id,account_id,slot,window_start,window_end,status,cursor,finished_at,gap_reason)
          VALUES($1,$2,$3,$4,$5,$6,'missed','{}',clock_timestamp(),'MISSED_SCHEDULED_POLL') ON CONFLICT DO NOTHING`,
        [randomUUID(),pilot.pilot_id,account.account_id,slot,new Date(start+Math.max(0,slot-1)*config.interval_seconds*1000),new Date(Math.min(end,start+slot*config.interval_seconds*1000))]);
        const lower=due===48?new Date(start):new Date(Math.max(start,account.covered_until.getTime()-config.overlap_seconds*1000));
        const upper=new Date(Math.min(now,end));
        const cursor=due===48?{page:0,max_ts:Math.ceil(end/1000)}:firstCursor(lower);
        poll=(await db.query(`INSERT INTO ${s}.polls(poll_id,pilot_id,account_id,slot,window_start,window_end,cursor)
          VALUES($1,$2,$3,$4,$5,$6,$7::jsonb) RETURNING *`,
        [randomUUID(),pilot.pilot_id,account.account_id,due,lower,upper,JSON.stringify(cursor)])).rows[0];
      }
      let outcome: 'next'|'done'|'deferred';
      do {outcome=await this.page(pilot,account,poll);} while(outcome==='next');
      polled++;
      if(outcome==='deferred') {deferred=true;break;}
    }
    const unfinished=(await db.query(`SELECT count(*)::int AS n FROM ${s}.accounts WHERE pilot_id=$1 AND next_slot<=48`,[pilot.pilot_id])).rows[0].n;
    if(unfinished===0&&this.rt.now()>=pilot.ends_at.getTime()) await db.query(`UPDATE ${s}.pilots SET finished_at=clock_timestamp() WHERE pilot_id=$1`,[pilot.pilot_id]);
    return {protocol_finished:unfinished===0,accounts_polled:polled,deferred};
  }
}
