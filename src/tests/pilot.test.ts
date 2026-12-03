// All accounts and listens in this file are SYNTHETIC. No live API calls.
import 'dotenv/config';
import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID,createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { Client } from 'pg';
import { PilotStore } from '../pilot/db';
import { PilotRunner,Runtime,runtime } from '../pilot/runner';
import { pilotReport } from '../pilot/report';
import { advance,eligible,firstCursor,parseListen,parsePage,PILOT_CONFIG,Json } from '../pilot/model';

const A='11111111-1111-4111-8111-111111111111',B='22222222-2222-4222-8222-222222222222';
function listen(time:number,msid=A,artists:unknown=[A],artist='Synthetic credit') {
  return {listened_at:time,inserted_at:time+1,recording_msid:msid,user_name:'synthetic_01',
    track_metadata:{artist_name:artist,track_name:'Synthetic track',additional_info:{artist_mbids:artists},
      mbid_mapping:{artist_mbids:artists,recording_mbid:A}}};
}
test('SYNTHETIC: half-open event-time window and fractional-second boundaries',()=>{
  const start=new Date(1000000),end=new Date(1002000);
  assert(!eligible(999,start,end));assert(eligible(1000,start,end));assert(eligible(1001,start,end));assert(!eligible(1002,start,end));
  const fractional=new Date(1000001);
  assert(!eligible(1000,fractional,end));assert(eligible(1001,fractional,end));
  assert.deepEqual(firstCursor(fractional),{page:0,min_ts:1000});
});
test('SYNTHETIC: recording identities, unresolved IDs, collaborations and submitted IDs',()=>{
  const t=Math.floor(Date.now()/1000)-60;
  const parsed=parseListen(listen(t,A,[A,B]),'synthetic_01',Date.now());
  assert.deepEqual(parsed.artists,[A,B]);assert.equal(parsed.artistSource,'mapped');
  const unresolved=listen(t,A,[]);assert.equal(parseListen(unresolved,'synthetic_01',Date.now()).artistSource,'unresolved');
  const submitted=listen(t);submitted.track_metadata.mbid_mapping.artist_mbids=[];
  assert.equal(parseListen(submitted,'synthetic_01',Date.now()).artistSource,'submitted');
  const same=parseListen({...listen(t),inserted_at:t+100},'synthetic_01',Date.now());
  assert.deepEqual(same.identity,parseListen(listen(t),'synthetic_01',Date.now()).identity);
  assert.notDeepEqual(same.identity,parseListen(listen(t,B),'synthetic_01',Date.now()).identity);
});
test('SYNTHETIC: invalid responses and non-descending pages are rejected',()=>{
  const now=Date.now(),t=Math.floor(now/1000)-60;
  assert.throws(()=>parsePage({payload:{count:1,user_id:'wrong',listens:[listen(t)]}},'synthetic_01',2,now,{min_ts:t-1}));
  assert.throws(()=>parsePage({payload:{count:2,user_id:'synthetic_01',listens:[listen(t),listen(t+1)]}},'synthetic_01',2,now,{}));
  assert.throws(()=>parseListen({...listen(t),listened_at:1.5},'synthetic_01',now));
  assert.throws(()=>parsePage({payload:{count:1,user_id:'synthetic_01',listens:[listen(t)]}},'synthetic_01',2,now,{min_ts:t}));
});
test('SYNTHETIC: boundary-second overlap, page limits and saturation are explicit',()=>{
  const t=Math.floor(Date.now()/1000)-60;
  const p=[parseListen(listen(t),'synthetic_01',Date.now()),parseListen(listen(t-1,B),'synthetic_01',Date.now())];
  const a=advance(p,{page:0,min_ts:t-10},new Date((t-10)*1000),2,3);
  assert.deepEqual(a.cursor,{page:1,max_ts:t});assert.equal(a.status,'running');
  assert.equal(advance(p,{page:2,min_ts:t-10},new Date((t-10)*1000),2,3).gap,'PAGE_LIMIT');
  assert.equal(advance(p,{page:1,max_ts:t},new Date((t-10)*1000),2,3).gap,'TIMESTAMP_SATURATION');
  assert.equal(advance([],{page:0},new Date(t*1000),2,3).status,'complete');
});

async function fixture(run:(store:PilotStore,ctx:{start:number;now:number;data:Record<string,Json[]>;rt:Runtime;pilotId:string;accounts:string[]})=>Promise<void>,overrides:Json={}) {
  const db=new Client({connectionTimeoutMillis:5000}),schema=`pilot_test_${randomUUID().replaceAll('-','')}`;
  await db.connect();let created=false;
  const baseline=async()=> (await db.query(`SELECT
    (SELECT md5(coalesce(jsonb_agg(to_jsonb(t) ORDER BY artist_mbid)::text,'')) FROM public.artists t) a,
    (SELECT md5(coalesce(jsonb_agg(to_jsonb(t) ORDER BY snapshot_id)::text,'')) FROM public.snapshots t) s,
    (SELECT md5(coalesce(jsonb_agg(to_jsonb(t) ORDER BY observation_id)::text,'')) FROM public.artist_observations t) o,
    (SELECT md5(coalesce(jsonb_agg(to_jsonb(t) ORDER BY run_id)::text,'')) FROM public.collection_runs t) r`)).rows[0];
  const before=await baseline();
  try {
    const migration=await readFile(path.resolve(__dirname,'../../migrations/003_listener_pilot.sql'),'utf8');
    await db.query('BEGIN');await db.query(migration.replaceAll('pilot_private',schema));await db.query('COMMIT');created=true;
    const store=new PilotStore(db,schema),start=Math.floor(Date.now()/1000)*1000-25*3600000;
    const pilotId=randomUUID(),accounts=[randomUUID(),randomUUID()];
    const config={...PILOT_CONFIG,page_size:2,max_pages_per_poll:10,...overrides};
    await db.query(`INSERT INTO ${schema}.pilots(pilot_id,cohort_version,starts_at,ends_at,config,next_request_at)
      VALUES($1,'synthetic-only',$2,$3,$4::jsonb,$2)`,[pilotId,new Date(start),new Date(start+86400000),JSON.stringify(config)]);
    for(let i=0;i<2;i++)await db.query(`INSERT INTO ${schema}.accounts(pilot_id,account_id,pseudonym,username,covered_until)
      VALUES($1,$2,$3,$4,$5)`,[pilotId,accounts[i],`P0${i+1}`,`synthetic_0${i+1}`,new Date(start)]);
    const ctx={start,now:start+10000,data:{} as Record<string,Json[]>,rt:{} as Runtime,pilotId,accounts};
    ctx.rt={...runtime,now:()=>ctx.now,sleep:async ms=>{ctx.now+=ms;},request:async(url)=>{
      const u=new URL(url),name=decodeURIComponent(u.pathname.split('/').at(-2)!);
      const min=u.searchParams.get('min_ts'),max=u.searchParams.get('max_ts'),count=Number(u.searchParams.get('count'));
      const listens=(ctx.data[name]??[]).filter(l=>(min===null||Number(l.listened_at)>Number(min))&&(max===null||Number(l.listened_at)<Number(max)))
        .sort((a,b)=>Number(b.listened_at)-Number(a.listened_at)).slice(0,count).map(l=>({...l,user_name:name}));
      return {status:200,text:JSON.stringify({payload:{user_id:name,count:listens.length,listens}}),error:null,retryAfterSeconds:0,headers:{}};
    }};
    await run(store,ctx);
    assert.deepEqual(await baseline(),before,'Assessed rows are unchanged by pilot operations');
    // The special PUBLIC role is represented by ACL grantee 0, not a login role.
    const acl=await db.query(`SELECT count(*)::int AS n FROM pg_namespace n,
      aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) a WHERE n.nspname=$1 AND a.grantee=0`,[schema]);
    assert.equal(acl.rows[0].n,0);
  } finally {
    await db.query('ROLLBACK').catch(()=>undefined);
    if(created)await db.query(`DROP SCHEMA ${schema} CASCADE`);
    await db.end();
  }
}

test('SYNTHETIC DB: repeat retrieval keeps one listen and two request sightings; report totals',async()=>fixture(async(store,c)=>{
  const t=c.start/1000;
  c.data.synthetic_01=[listen(t+1),listen(t+2,B,[A,B])];c.data.synthetic_02=[listen(t+3,A,[])];
  const runner=new PilotRunner(store,'Synthetic fixture',[],c.rt);
  await runner.cycle();
  let report=await pilotReport(store,c.now);
  assert.equal(report.unique_eligible_listens,3);assert.equal(report.distinct_identifiable_artist_entities,2);
  assert.equal(report.distinct_unresolved_credited_names,1);assert.equal(report.contributing_accounts,2);
  assert.equal(report.most_active_account?.pseudonym,'P01');assert.equal(report.most_active_account?.listens,2);
  assert(Math.abs(report.most_active_account!.percentage-200/3)<0.001);
  c.now=c.start+1800000;await runner.cycle();
  report=await pilotReport(store,c.now);
  assert.equal(report.unique_eligible_listens,3);assert(report.health!.duplicate_retrievals>=3);
  assert.equal(report.worked_deduplication_example!.unique_listens,1);
  assert((report.worked_deduplication_example as {distinct_requests:number}).distinct_requests>=2);
  assert(!JSON.stringify(report).includes('synthetic_01'));assert(!JSON.stringify(report).includes('Synthetic credit'));
}));
test('SYNTHETIC DB: quiet requires validated full coverage; failure is unknown',async()=>fixture(async(store,c)=>{
  const rt={...c.rt,request:async(url:string,agent:string,timeout:number)=>url.includes('synthetic_02')
    ?{status:503,text:'{}',error:'HTTP_503',retryAfterSeconds:0,headers:{}}:c.rt.request(url,agent,timeout)};
  await new PilotRunner(store,'Synthetic',[],rt).cycle();
  const r=await pilotReport(store,c.now);
  assert.equal(r.per_account![0].quiet_polls,1);assert.equal(r.per_account![1].quiet_polls,0);
  assert.equal(r.per_account![1].failed_polls,1);assert(r.per_account![1].current_coverage_unknown);
  assert.equal(r.health!.failures,3);
}));
test('SYNTHETIC DB: retries persist both attempts and can complete coverage',async()=>fixture(async(store,c)=>{
  let attempts=0;
  const rt={...c.rt,request:async(url:string,agent:string,timeout:number)=>{
    if(++attempts===1)return {status:429,text:'{}',error:'RATE_LIMITED',retryAfterSeconds:2,headers:{'retry-after':'2'}};
    return c.rt.request(url,agent,timeout);
  }};
  await new PilotRunner(store,'Synthetic',[],rt).cycle();
  const r=await pilotReport(store,c.now);
  assert.equal(r.health!.rate_limited_requests,1);assert.equal(r.per_account![0].complete_polls,1);
  assert.equal(r.per_account![0].unresolved_gaps.length,0);
}));
test('SYNTHETIC DB: same-second saturation is uncertain, never quiet',async()=>fixture(async(store,c)=>{
  const t=c.start/1000+1;c.data.synthetic_01=[listen(t),listen(t,B),listen(t,'33333333-3333-4333-8333-333333333333')];
  await new PilotRunner(store,'Synthetic',[],c.rt).cycle();
  const r=await pilotReport(store,c.now);
  assert.equal(r.per_account![0].uncertain_polls,1);assert.equal(r.per_account![0].quiet_polls,0);
  assert.equal(r.per_account![0].unresolved_gaps[0].reason,'TIMESTAMP_SATURATION');
}));
test('SYNTHETIC DB: multiple indistinguishable entries flag collision without inflating unique listens',async()=>fixture(async(store,c)=>{
  c.data.synthetic_01=[listen(c.start/1000+1),listen(c.start/1000+1)];
  await new PilotRunner(store,'Synthetic',[],c.rt).cycle();
  const r=await pilotReport(store,c.now);assert.equal(r.unique_eligible_listens,1);
  assert.equal(r.health!.composite_identity_ambiguous_events,1);
  assert(r.health!.ambiguous_same_response_collisions>0);
}));
test('SYNTHETIC DB: bounded pagination gap and expanded subsequent recovery',async()=>fixture(async(store,c)=>{
  for(let i=1;i<=6;i++)(c.data.synthetic_01??=[]).push(listen(c.start/1000+i,i%2?A:B));
  const runner=new PilotRunner(store,'Synthetic',[],c.rt);await runner.cycle();
  let r=await pilotReport(store,c.now);assert.equal(r.per_account![0].uncertain_polls,1);
  // Stop the source burst, then a full later response recovers the old gap.
  c.data.synthetic_01=[listen(c.start/1000+1)];c.now=c.start+1800000;await runner.cycle();
  r=await pilotReport(store,c.now);assert.equal(r.per_account![0].recovered_intervals,1);
  assert.equal(r.per_account![0].unresolved_gaps.length,0);
},{max_pages_per_poll:1}));
test('SYNTHETIC DB: restart resumes the same window and interrupted page, without a new pilot',async()=>fixture(async(store,c)=>{
  const {db,s}=store,p=await store.current();
  const pollId=randomUUID();
  await db.query(`INSERT INTO ${s}.polls(poll_id,pilot_id,account_id,slot,window_start,window_end,cursor)
    VALUES($1,$2,$3,0,$4,$5,$6::jsonb)`,[pollId,c.pilotId,c.accounts[0],p.starts_at,new Date(c.now),JSON.stringify(firstCursor(p.starts_at))]);
  await db.query(`INSERT INTO ${s}.requests(pilot_id,account_id,poll_id,page,attempt,endpoint,parameters)
    VALUES($1,$2,$3,0,1,'synthetic://interrupted','{}')`,[c.pilotId,c.accounts[0],pollId]);
  await new PilotRunner(store,'Synthetic',[],c.rt).cycle();
  const r=await pilotReport(store,c.now);assert.equal(r.health!.interrupted_requests,1);
  assert.equal((await store.current()).pilot_id,c.pilotId);assert.equal(r.per_account![0].complete_polls,1);
  await assert.rejects(()=>db.query(`UPDATE ${s}.pilots SET starts_at=starts_at-interval '1 second' WHERE pilot_id=$1`,[c.pilotId]));
}));
test('SYNTHETIC DB: missed polls stay visible after recovery; final reconciliation excludes end and old listens',async()=>fixture(async(store,c)=>{
  const start=c.start/1000,end=start+86400;
  c.now=c.start+86400000+600000;
  c.data.synthetic_01=[listen(start-1),listen(start),listen(end-1,B),listen(end)];
  await new PilotRunner(store,'Synthetic',[],c.rt).cycle();
  const r=await pilotReport(store,c.now);
  assert.equal(r.unique_eligible_listens,2);assert.equal(r.health!.missed_polls,96);
  assert.equal(r.final_reconciliation_complete,true);assert.equal(r.pilot_complete,true);
  assert(r.per_account![0].per_utc_day.some(x=>x.partial_day));
  assert.equal(r.event_time_range!.first.getTime(),c.start);
  await assert.rejects(()=>store.db.query(`UPDATE ${store.s}.events SET listened_at=$1 WHERE pilot_id=$2`,[end,c.pilotId]));
}));
