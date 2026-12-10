// Reproduce from an explicit allowlist in a fresh temporary directory, without .env or private data.
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {execFileSync}=require('node:child_process');const assert=require('node:assert/strict');
async function main(){
 const r=process.argv[2];if(!r)throw new Error('Pass the full Rscript.exe path');
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'lb-clean-dashboard-'));
 let server;
 try{
  for(const file of ['dashboard/server.cjs','dashboard/index.html','dashboard/app.js','dashboard/format.js','dashboard/style.css',
   'analysis/analyse.R','analysis/check-outputs.R','analysis/forecast.R','analysis/check-forecast.R',...['metadata','summary','accounts','hourly','artists','artist_labels','hourly_coverage'].map(n=>'analysis/inputs/pilot/'+n+'.csv')]){
    const dest=path.join(root,file);await fs.mkdir(path.dirname(dest),{recursive:true});await fs.copyFile(file,dest);
  }
  // Do not inherit PG settings, contacts, NODE_OPTIONS, R profiles or user environment files.
  const env={SystemRoot:process.env.SystemRoot,WINDIR:process.env.WINDIR,TEMP:process.env.TEMP,TMP:process.env.TMP,
    PATH:process.env.PATH,LC_ALL:'English_United States.utf8',TZ:'UTC'};
  for(const args of [['--vanilla','analysis/analyse.R','--self-test'],
    ['--vanilla','analysis/analyse.R','analysis/inputs/pilot','analysis/outputs/pilot'],
    ['--vanilla','analysis/check-outputs.R'],['--vanilla','analysis/forecast.R','--self-test'],
    ['--vanilla','analysis/forecast.R','analysis/inputs/pilot','analysis/outputs/pilot'],
    ['--vanilla','analysis/check-forecast.R']]){
    process.stdout.write(execFileSync(r,args,{cwd:root,env,encoding:'utf8'}));
  }
  assert.equal(await fs.access(path.join(root,'.env')).then(()=>true,()=>false),false);
  server=require(path.join(root,'dashboard/server.cjs')).createDashboard(root);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base='http://127.0.0.1:'+server.address().port;
  const result=await (await fetch(base+'/api/pilot')).json();assert.equal(result.tables.verified_totals[0].unique_listens,'566');
  assert.equal(result.figures.length,5);assert.equal(result.missing_figures.length,0);
  assert.equal((await fetch(base+'/')).status,200);
  for(const f of result.figures)assert.equal((await fetch(base+'/figures/'+f+'.png')).status,200);
  const forecast=await(await fetch(base+'/api/pilot/forecast')).json();assert.equal(forecast.tables.forecast_predictions.length,6);
  assert.equal((await fetch(base+'/figures/'+forecast.figure+'.png')).status,200);
  console.log('Clean-copy reproduction passed: allowlisted aggregates + R + Node only; no credentials, database or private files.');
 }finally{
  if(server)await new Promise(resolve=>server.close(resolve));
  // Only the explicit mkdtemp directory created above; never a supplied project path.
  const tempParent=await fs.realpath(os.tmpdir()),target=await fs.realpath(root);
  if(path.dirname(target)!==tempParent||!path.basename(target).startsWith('lb-clean-dashboard-'))throw new Error('Unexpected temporary cleanup target');
  await fs.rm(target,{recursive:true,force:true});
 }
}
main().catch(()=>{console.error('Clean dashboard reproduction failed; check Rscript path and permitted aggregate files.');process.exitCode=1;});
