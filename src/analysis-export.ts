import 'dotenv/config';
import { Client } from 'pg';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';

export function sections(sql:string):Map<string,string> {
  const result=new Map<string,string>();
  for(const part of sql.split(/^-- name: /m).slice(1)) {
    const end=part.indexOf('\n');result.set(part.slice(0,end).trim(),part.slice(end+1));
  }
  return result;
}
export function csv(rows:Record<string,unknown>[]):string {
  if(!rows.length) throw new Error('Empty aggregate result');
  const keys=Object.keys(rows[0]);
  const cell=(v:unknown)=>`"${String(v??'').replaceAll('"','""')}"`;
  return [keys.map(cell).join(','),...rows.map(r=>keys.map(k=>cell(r[k])).join(','))].join('\n')+'\n';
}
export async function queryAggregates(db:Client,id:string) {
  const queries=sections(await readFile(resolve('analysis/sql/pilot-aggregates.sql'),'utf8'));
  const tables:Record<string,Record<string,unknown>[]>={};
  for(const [name,sql] of queries) tables[name]=(await db.query(sql,[id])).rows;
  return tables;
}
export async function exportPilot(id:string,out:string) {
  if(!/^[0-9a-f-]{36}$/i.test(id)) throw new Error('Explicit pilot UUID required');
  const db=new Client({connectionTimeoutMillis:5000});
  try {
    await db.connect();await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await db.query("SET LOCAL statement_timeout='30s'");
    const p=(await db.query('SELECT starts_at,ends_at,finished_at FROM pilot_private.pilots WHERE pilot_id=$1',[id])).rows[0];
    if(!p?.finished_at) throw new Error('Completed pilot required');
    const tables=await queryAggregates(db,id);
    const archivePath=resolve('docs/pilot/listener-group-final-2026-12-02.json');
    const raw=await readFile(archivePath,'utf8'),archive=JSON.parse(raw),s=tables.summary[0];
    if(id!==archive.pilot_id) throw new Error('Pilot has no matching archived baseline');
    const pairs:[unknown,unknown][]=[
      [s.unique_listens,archive.unique_eligible_listens],[s.contributing_accounts,archive.contributing_accounts],
      [s.artist_entities,archive.distinct_identifiable_artist_entities],
      [s.missing_artist_ids,archive.identifier_coverage.missing_artist_id_listens],
      [s.largest_contribution,archive.most_active_account.listens],
      [s.mapped_listens,archive.identifier_coverage.mapped_artist_id_listens],
      [p.starts_at.toISOString(),archive.pilot_start_utc],[p.ends_at.toISOString(),archive.pilot_end_utc]];
    if(pairs.some(([a,b])=>a!==b)) throw new Error('Archived pilot totals mismatch');
    if(tables.hourly.reduce((n,r)=>n+Number(r.listens),0)!==s.unique_listens) throw new Error('Hourly sum mismatch');
    for(const a of archive.per_account) {
      if(tables.accounts.find(r=>r.pseudonym===a.pseudonym)?.listens!==a.listens) throw new Error('Account baseline mismatch');
    }
    await db.query('COMMIT');
    // Output directory is exclusively for pilot data; never writes assessed inputs.
    await mkdir(out,{recursive:true});
    for(const [name,rows] of Object.entries(tables)) await writeFile(join(out,`${name}.csv`),csv(rows));
    await writeFile(join(out,'metadata.csv'),csv([{contract_version:1,dataset_kind:'pilot',
      label:'Pilot — feasibility only',start_utc:p.starts_at.toISOString(),end_utc:p.ends_at.toISOString(),
      accounts:tables.accounts.length,archive_verified:true,archive_sha256:createHash('sha256').update(raw).digest('hex')}]));
    console.log(`Read-only aggregate export verified against archive: ${s.unique_listens} listens; ${s.artist_entities} artist entities.`);
  } finally {await db.end();}
}
if(require.main===module) {
  const id=process.argv[2];
  exportPilot(id,resolve('analysis/inputs/pilot')).catch(()=>{
    console.error('Aggregate export failed: check database, explicit pilot ID and archived baseline. No private details logged.');process.exitCode=1;
  });
}
