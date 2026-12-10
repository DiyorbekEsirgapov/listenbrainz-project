// Extract the Git index, not working-tree files, to a fresh isolated review copy.
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {execFileSync}=require('node:child_process');const assert=require('node:assert/strict');
async function main(){
 const r=process.argv[2];if(!r)throw new Error('Pass full Rscript.exe path');
 const source=process.cwd(),gitArgs=['-c',`safe.directory=${source.replaceAll('\\','/')}`];
 const git=(args,encoding)=>execFileSync('git',[...gitArgs,...args],{cwd:source,encoding,maxBuffer:32*1024*1024});
 const entries=git(['ls-files','--stage','-z'],'utf8').split('\0').filter(Boolean);
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'lb-staged-checkpoint-'));let server;
 try{
  for(const entry of entries){const [info,file]=entry.split('\t');const [mode,,stage]=info.split(' ');
   if(stage!=='0'||mode==='120000'||path.isAbsolute(file)||file.split('/').includes('..'))throw new Error('Unsafe index entry');
   if((/(^|\/)\.env($|\.)/.test(file)&&file!=='.env.example')||/(^|\/)(\.pilot-private|responses|node_modules)\//.test(file))throw new Error('Private or installed files in index');
   const dest=path.join(root,file);await fs.mkdir(path.dirname(dest),{recursive:true});await fs.writeFile(dest,git(['show',':'+file]));
  }
  const env={SystemRoot:process.env.SystemRoot,WINDIR:process.env.WINDIR,TEMP:process.env.TEMP,TMP:process.env.TMP,
   PATH:process.env.PATH,LC_ALL:'English_United States.utf8',TZ:'UTC'};
  const run=(exe,args)=>process.stdout.write(execFileSync(exe,args,{cwd:root,env,encoding:'utf8'}));
  const {csv,createDashboard}=require(path.join(root,'dashboard/server.cjs'));
  const metricsBefore=csv(await fs.readFile(path.join(root,'analysis/outputs/pilot/forecast_metrics.csv'),'utf8'));
  run(process.execPath,['scripts/export-pilot-coverage.cjs']);
  for(const args of [['analysis/analyse.R','--self-test'],['analysis/analyse.R','analysis/inputs/pilot','analysis/outputs/pilot'],
    ['analysis/check-outputs.R'],['analysis/forecast.R','--self-test'],
    ['analysis/forecast.R','analysis/inputs/pilot','analysis/outputs/pilot'],['analysis/check-forecast.R']])run(r,['--vanilla',...args]);
  assert.deepEqual(csv(await fs.readFile(path.join(root,'analysis/outputs/pilot/forecast_metrics.csv'),'utf8')),metricsBefore);
  run(process.execPath,['--test','dashboard/dashboard.test.cjs']);
  run(process.execPath,['analysis/verify-scores.cjs']);
  run(process.execPath,['scripts/verify-clean-dashboard.cjs',r]);
  server=createDashboard(root);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base='http://127.0.0.1:'+server.address().port;
  const response=await fetch(base+'/api/pilot/forecast');assert.equal(response.status,200);
  const d=await response.json();assert.equal(d.tables.forecast_metrics.length,3);assert.equal(d.tables.forecast_predictions.length,6);
  assert.equal((await fetch(base+'/figures/'+d.figure+'.png')).status,200);
  assert.equal((await fetch(base+'/format.js')).status,200);
  console.log('STAGED CHECKPOINT PASSED: index-only copy regenerated R outputs, unchanged scoring, five dashboard tests, clean-copy checks and forecast HTTP assets. No private inputs or database.');
 }finally{
  if(server)await new Promise(resolve=>server.close(resolve));
  const target=await fs.realpath(root),parent=await fs.realpath(os.tmpdir());
  if(path.dirname(target)!==parent||!path.basename(target).startsWith('lb-staged-checkpoint-'))throw new Error('Unexpected cleanup path');
  await fs.rm(target,{recursive:true,force:true});
 }
}
main().catch(()=>{console.error('Staged checkpoint verification failed. Check staged content and R path; private details suppressed.');process.exitCode=1;});
