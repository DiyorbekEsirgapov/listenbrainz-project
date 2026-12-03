import 'dotenv/config';
import { readFile,writeFile,rename,mkdir } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { Client } from 'pg';
import { userAgent } from './collector/http';
import { PilotStore } from './pilot/db';
import { PilotRunner,runtime } from './pilot/runner';
import { pilotReport } from './pilot/report';
import { PilotError } from './pilot/model';

async function main() {
  const mode=process.argv[2];
  if(!['init','start','run','once','status','report','stop'].includes(mode)) throw new PilotError('INVALID_COMMAND');
  for(const key of ['PGHOST','PGPORT','PGDATABASE','PGUSER','PGPASSWORD']) if(!process.env[key]) throw new PilotError('DATABASE_CONFIGURATION_REQUIRED');
  if(process.env.NODE_TLS_REJECT_UNAUTHORIZED==='0') throw new PilotError('TLS_VERIFICATION_MUST_REMAIN_ENABLED');
  const client=new Client({connectionTimeoutMillis:5000});
  let worker=false,stop=false;
  process.on('SIGINT',()=>{stop=true;});process.on('SIGTERM',()=>{stop=true;});
  try {
    await client.connect();
    if((await client.query('SELECT current_database() AS name')).rows[0].name!=='listenbrainz_project') throw new PilotError('WRONG_DATABASE');
    const store=new PilotStore(client);
    const agent=['init','start','run','once'].includes(mode)?userAgent(process.env.LB_CONTACT):'';
    if(mode==='init'||mode==='start') {
      const cohort=JSON.parse(await readFile(path.resolve(__dirname,'../.pilot-private/cohort.json'),'utf8'));
      const p=await store.initialize(cohort.usernames,cohort.cohort_version,agent);
      console.log(JSON.stringify({purpose:'feasibility_only',pilot_id:p.pilot_id,start_utc:p.starts_at,end_utc:p.ends_at,cohort_accounts:20}));
      if(mode==='init') return;
    }
    const p=await store.current();if(!p) throw new PilotError('INITIALIZE_PILOT_FIRST');
    if(mode==='stop') {
      await client.query('UPDATE pilot_private.pilots SET stop_requested=true WHERE pilot_id=$1',[p.pilot_id]);
      console.log('Stop requested. The worker saves progress and exits between bounded requests.');return;
    }
    if(mode==='status'||mode==='report') {
      const report=await pilotReport(store);
      const available=(await client.query('SELECT pg_try_advisory_lock(71204723) AS available')).rows[0].available;
      if(available) await client.query('SELECT pg_advisory_unlock(71204723)');
      const output={...report,polling_worker_active:!available};
      if(mode==='report') {
        await mkdir('docs/pilot',{recursive:true});
        await writeFile('docs/pilot/listener-group-latest.json',JSON.stringify(output,null,2)+'\n','utf8');
        console.log('Pseudonymous aggregate report saved: docs/pilot/listener-group-latest.json');
      }
      console.log(JSON.stringify(output,null,2));return;
    }
    if(p.config.user_agent_sha256!==createHash('sha256').update(agent).digest('hex')) throw new PilotError('CONFIGURED_USER_AGENT_CHANGED');
    worker=(await client.query('SELECT pg_try_advisory_lock(71204723) AS available')).rows[0].available;
    if(!worker) throw new PilotError('PILOT_WORKER_ALREADY_RUNNING');
    await client.query(`UPDATE pilot_private.pilots SET stop_requested=false,worker_pid=$2,
      heartbeat_at=clock_timestamp() WHERE pilot_id=$1`,[p.pilot_id,process.pid]);
    const cooldown=path.resolve(__dirname,'../.collector-cooldown.json');
    const runner=new PilotRunner(store,agent,
      Object.entries(process.env).filter(([key,v])=>/PASSWORD|TOKEN|SECRET|API_KEY/.test(key)&&v).map(([,v])=>v!),{
        ...runtime,stopped:()=>stop,
        loadCooldown:async()=>{
          try {const state=JSON.parse(await readFile(cooldown,'utf8'));
            if(!Number.isFinite(state.notBefore)||state.notBefore<0) throw new PilotError('INVALID_COOLDOWN');
            return state.notBefore;
          } catch(error) {if((error as NodeJS.ErrnoException).code==='ENOENT')return 0;throw error;}
        },
        saveCooldown:async(notBefore)=>{await writeFile(`${cooldown}.tmp`,JSON.stringify({notBefore}),'utf8');await rename(`${cooldown}.tmp`,cooldown);}
      });
    do {
      const result=await runner.cycle();
      console.log(JSON.stringify({at_utc:new Date().toISOString(),...result}));
      if(mode==='once'||result.protocol_finished||stop) break;
      const state=await store.current();
      if(state.stop_requested) break;
      // Short sleeps allow graceful stop and recovery without changing the fixed schedule.
      await runtime.sleep(5000);
    } while(!stop);
  } finally {
    if(worker) {
      await client.query('UPDATE pilot_private.pilots SET worker_pid=NULL WHERE worker_pid=$1',[process.pid]).catch(()=>undefined);
      await client.query('SELECT pg_advisory_unlock(71204723)').catch(()=>undefined);
    }
    await client.end();
  }
}
main().catch((error:unknown)=>{console.error(error instanceof PilotError?error.code:'Pilot command failed; inspect private database health. No usernames or raw errors logged.');process.exitCode=1;});
