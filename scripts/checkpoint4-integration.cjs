// SYNTHETIC ONLY. A new temporary PostgreSQL cluster; never connects to the project database.
require('dotenv').config({quiet:true});
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),net=require('node:net');
const crypto=require('node:crypto'),assert=require('node:assert/strict'),{execFileSync}=require('node:child_process'),vm=require('node:vm');
const {Client}=require('pg'),{PilotStore}=require('../dist/pilot/db.js');
const {parsePage}=require('../dist/pilot/model.js'),{queryAggregates,csv}=require('../dist/analysis-export.js');
const {createDashboard}=require('../dashboard/server.cjs');
const LABEL='Synthetic integration evidence — not real listens',DATABASE='checkpoint4_synthetic';
const BASE=path.resolve('analysis/integration');
async function fingerprint(dir){const rows=[];async function walk(p){for(const e of await fs.readdir(p,{withFileTypes:true})){const f=path.join(p,e.name);if(e.isDirectory())await walk(f);else rows.push([path.relative(dir,f),crypto.createHash('sha256').update(await fs.readFile(f)).digest('hex')]);}}await walk(dir);return crypto.createHash('sha256').update(JSON.stringify(rows.sort())).digest('hex');}
async function main(){
 const r=process.argv[2];if(!r)throw new Error('Pass full Rscript.exe path');
 const original={inputs:await fingerprint('analysis/inputs/pilot'),outputs:await fingerprint('analysis/outputs/pilot')};
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'lb-cp4-synthetic-'));
 const bin=process.env.PG_BIN_DIR||'C:/Program Files/PostgreSQL/17/bin';
 const data=path.join(temp,'data'),log=path.join(temp,'postgres.log');
 const env={SystemRoot:process.env.SystemRoot,WINDIR:process.env.WINDIR,TEMP:process.env.TEMP,TMP:process.env.TMP,PATH:process.env.PATH,LC_ALL:'English_United States.utf8',TZ:'UTC'};
 const pg=(exe,args)=>execFileSync(path.join(bin,exe+'.exe'),args,{env,stdio:'ignore',windowsHide:true});
 const socket=net.createServer();await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve));const port=socket.address().port;await new Promise(resolve=>socket.close(resolve));
 const config={host:'127.0.0.1',port,user:'synthetic_demo',password:'',database:DATABASE,ssl:false,connectionTimeoutMillis:5000};
 let started=false,db;
 const startedAt=new Date().toISOString(),checks=[];
 try{
  pg('initdb',['-D',data,'-U','synthetic_demo','--auth=trust','--encoding=UTF8','--locale=C']);
  pg('pg_ctl',['-D',data,'-l',log,'-o',`-h 127.0.0.1 -p ${port}`,'-w','-t','15','start']);started=true;
  const admin=new Client({...config,database:'postgres'});await admin.connect();try{await admin.query('CREATE DATABASE checkpoint4_synthetic');}finally{await admin.end();}
  db=new Client(config);await db.connect();assert.equal((await db.query('SELECT current_database() AS name')).rows[0].name,DATABASE);
  await db.query(await fs.readFile('migrations/003_listener_pilot.sql','utf8'));
  const pilotId=crypto.randomUUID(),accounts=[crypto.randomUUID(),crypto.randomUUID()];
  const start=new Date('2020-01-01T00:00:00.000Z'),end=new Date('2020-01-02T00:00:00.000Z');
  await db.query(`INSERT INTO pilot_private.pilots(pilot_id,cohort_version,starts_at,ends_at,config,finished_at)
   VALUES($1,'SYNTHETIC-CHECKPOINT4',$2,$3,'{"synthetic":true}',clock_timestamp())`,[pilotId,start,end]);
  for(let i=0;i<2;i++)await db.query(`INSERT INTO pilot_private.accounts(pilot_id,account_id,pseudonym,username,covered_until) VALUES($1,$2,$3,$4,$5)`,[pilotId,accounts[i],`P0${i+1}`,`synthetic_cp4_0${i+1}`,end]);
  const store=new PilotStore(db),artist='11111111-1111-4111-8111-111111111111';
  function listen(n){return {listened_at:1577836800+n*3600,recording_msid:`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`,
   track_metadata:{artist_name:'SYNTHETIC Artist',track_name:`SYNTHETIC Track ${n}`,mbid_mapping:{artist_mbids:[artist]}}};}
  const fixture=listen(5);await fs.mkdir(BASE,{recursive:true});
  await fs.writeFile(path.join(BASE,'fixture.json'),JSON.stringify({label:LABEL,fictional_event_window:true,response:{payload:{user_id:'synthetic_cp4_01',count:1,listens:[fixture]}}},null,2)+'\n');
  const slots=[0,0];
  async function save(accountIndex,raw){
   const name=`synthetic_cp4_0${accountIndex+1}`,response={payload:{user_id:name,count:1,listens:[raw]}};
   const entries=parsePage(response,name,1000,Date.now(),{}); // Existing real collector validator.
   const poll=crypto.randomUUID();await db.query('BEGIN');
   try{
    await db.query(`INSERT INTO pilot_private.polls(poll_id,pilot_id,account_id,slot,window_start,window_end,cursor,status,finished_at) VALUES($1,$2,$3,$4,$5,$6,'{}','complete',clock_timestamp())`,[poll,pilotId,accounts[accountIndex],slots[accountIndex]++,start,end]);
    const request=(await db.query(`INSERT INTO pilot_private.requests(pilot_id,account_id,poll_id,page,attempt,endpoint,parameters,status,finished_at,response_payload,returned_events) VALUES($1,$2,$3,0,1,'synthetic://checkpoint4/listens','{"fixture":true}','validated',clock_timestamp(),$4::jsonb,1) RETURNING request_id`,[pilotId,accounts[accountIndex],poll,JSON.stringify(response)])).rows[0];
    const added=await store.putEvents(String(request.request_id),{pilot_id:pilotId},{account_id:accounts[accountIndex]},entries,new Date());
    await db.query('UPDATE pilot_private.polls SET pages=1,new_events=$2 WHERE poll_id=$1',[poll,added]);
    await db.query('COMMIT');return {request_id:String(request.request_id),added};
   }catch(e){await db.query('ROLLBACK');throw e;}
  }
  await save(0,listen(1));await save(1,listen(2));
  async function snapshot(phase){
   const input=path.join(BASE,'inputs',phase,'synthetic'),output=path.join(BASE,phase,'synthetic');await fs.mkdir(input,{recursive:true});
   await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');let tables;try{tables=await queryAggregates(db,pilotId);await db.query('COMMIT');}catch(e){await db.query('ROLLBACK');throw e;}
   for(const [name,rows]of Object.entries(tables))await fs.writeFile(path.join(input,name+'.csv'),csv(rows));
   await fs.writeFile(path.join(input,'metadata.csv'),csv([{contract_version:1,dataset_kind:'synthetic',label:LABEL,start_utc:start.toISOString(),end_utc:end.toISOString(),accounts:2,archive_verified:false,archive_sha256:''}]));
   const stdout=execFileSync(r,['--vanilla','analysis/analyse.R',input,output],{env,encoding:'utf8'});
   const server=createDashboard(process.cwd(),{synthetic:true,outputDirectory:output});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
   try{
    const base='http://127.0.0.1:'+server.address().port,response=await fetch(base+'/api/pilot');assert.equal(response.status,200);
    const body=await response.json();assert.equal(body.label,LABEL);assert.equal(Number(body.tables.verified_totals[0].unique_listens),tables.summary[0].unique_listens);
    assert((await(await fetch(base+'/')).text()).includes(LABEL));assert((await(await fetch(base+'/app.js')).text()).includes(LABEL));
    // Exercise the real client renderer in a minimal DOM test harness, not a browser layout claim.
    function element(tag){return {tag,textContent:'',children:[],append(...nodes){this.children.push(...nodes);}};}
    const ids={status:element('div'),views:element('div'),commands:element('pre')};
    const document={documentElement:{dataset:{datasetKind:'synthetic'}},createElement:element,getElementById:id=>ids[id]};
    await vm.runInNewContext(await fs.readFile('dashboard/app.js','utf8'),{document,fetch:url=>fetch(base+url)});
    const flatten=n=>[n,...n.children.flatMap(flatten)];
    const metric=flatten(ids.views).find(n=>n.tag==='strong');assert.equal(Number(metric.textContent),tables.summary[0].unique_listens);
    assert(flatten(ids.views).filter(n=>n.tag==='h2').every(n=>n.textContent.includes(LABEL)));
    for(const figure of body.figures)assert.equal((await fetch(base+'/figures/'+figure+'.png')).status,200);
    const evidence={label:LABEL,total:tables.summary[0].unique_listens,dashboard_total:Number(body.tables.verified_totals[0].unique_listens),client_rendered_total:Number(metric.textContent),figures_loaded:body.figures.length,aggregation_and_R:'passed',dashboard_HTTP:'passed',client_DOM_harness:'passed; not browser layout verification'};
    await fs.writeFile(path.join(BASE,phase,'dashboard-evidence.json'),JSON.stringify(evidence,null,2)+'\n');return evidence;
   }finally{await new Promise(resolve=>server.close(resolve));}
  }
  const before=await snapshot('before');assert.equal(before.total,2);
  const first=await save(0,fixture);assert.equal(first.added,1);const after=await snapshot('after');assert.equal(after.total,3);
  const repeated=await save(0,fixture);assert.equal(repeated.added,0);const duplicate=await snapshot('duplicate');assert.equal(duplicate.total,3);
  const provenance=(await db.query(`SELECT count(DISTINCT e.event_id)::int AS unique_events,count(DISTINCT s.request_id)::int AS distinct_requests,count(*)::int AS sightings,bool_and(r.response_sha256=sha256(convert_to(r.response_payload::text,'UTF8'))) AS response_hashes_valid,bool_and(e.first_payload_sha256=sha256(convert_to(e.first_payload::text,'UTF8'))) AS event_hashes_valid,bool_and(s.payload_sha256=sha256(convert_to((r.response_payload->'payload'->'listens'->s.ordinal)::text,'UTF8'))) AS sighting_hashes_valid FROM pilot_private.events e JOIN pilot_private.sightings s USING(event_id) JOIN pilot_private.requests r ON r.request_id=s.request_id WHERE e.recording_msid=$1`,[fixture.recording_msid])).rows[0];
  assert.deepEqual(provenance,{unique_events:1,distinct_requests:2,sightings:2,response_hashes_valid:true,event_hashes_valid:true,sighting_hashes_valid:true});
  const originalsUnchanged={inputs:await fingerprint('analysis/inputs/pilot'),outputs:await fingerprint('analysis/outputs/pilot')};assert.deepEqual(originalsUnchanged,original);
  checks.push('existing validator + transactional store + JSONB request hashing','SQL aggregates + existing R analysis at all three stages','dashboard API, client DOM renderer, homepage, script and five figure HTTP checks at all three stages','duplicate retains two request sightings and one unique event','original pilot input/output hashes unchanged');
  const result={label:LABEL,started_at_utc:startedAt,finished_at_utc:new Date().toISOString(),database_isolation:'new disposable cluster and checkpoint4_synthetic database; project database never connected',fictional_window:{start:start.toISOString(),end:end.toISOString()},before,after,duplicate,new_fixture:first,repeat_fixture:repeated,provenance,checks,limitations:['Browser-rendered dashboard not verified; HTTP/content verified','Synthetic fixture does not prove live API, pagination, availability or assessed feasibility','Forecast not evaluated on three synthetic events'],cleanup:'pending'};
  await fs.writeFile(path.join(BASE,'results.json'),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify({label:LABEL,totals:[before.total,after.total,duplicate.total],provenance,checks}));
 }finally{
  if(db)await db.end();if(started)pg('pg_ctl',['-D',data,'-m','fast','-w','-t','15','stop']);
  const target=await fs.realpath(temp),parent=await fs.realpath(os.tmpdir());if(path.dirname(target)!==parent||!path.basename(target).startsWith('lb-cp4-synthetic-'))throw new Error('Unexpected temporary cleanup path');await fs.rm(target,{recursive:true,force:true});
 }
 const resultFile=path.join(BASE,'results.json');const saved=JSON.parse(await fs.readFile(resultFile,'utf8'));
 saved.cleanup='confirmed: disposable server stopped and temporary cluster removed';
 await fs.writeFile(resultFile,JSON.stringify(saved,null,2)+'\n');
}
main().catch(()=>{console.error('Synthetic integration failed; no project database operations were attempted. Check PostgreSQL/R paths and permissions.');process.exitCode=1;});
