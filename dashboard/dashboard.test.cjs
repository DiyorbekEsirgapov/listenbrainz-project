const test=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs/promises');const os=require('node:os');const path=require('node:path');
const {createDashboard,csv,FIGURES}=require('./server.cjs');
test('Predictions display two decimals without mutating full-precision scoring inputs',()=>{
 const original=[{actual:'0',persistence:'3',ridge:'15.1684949865639',shallow_tree:'19.25'}];
 const before=JSON.stringify(original),formatted=require('./format.js').predictions(original);
 assert.deepEqual(formatted,[{actual:'0',persistence:'3.00',ridge:'15.17',shallow_tree:'19.25'}]);
 assert.equal(JSON.stringify(original),before);
});
async function running(root,fn){const s=createDashboard(root);await new Promise(r=>s.listen(0,'127.0.0.1',r));try{await fn('http://127.0.0.1:'+s.address().port);}finally{await new Promise(r=>s.close(r));}}
test('CSV safely retains quoted aggregate names and embedded newlines',()=>{
 assert.deepEqual(csv('name,n\n"Synthetic, ""credit""\nline",2\n'),[{name:'Synthetic, "credit"\nline',n:'2'}]);
 assert.throws(()=>csv('name\n"unclosed'));
});
test('Saved permitted aggregates serve pilot metrics and five distinct figures; private paths are inaccessible',async()=>{
 await running(path.resolve(__dirname,'..'),async base=>{
  const d=await (await fetch(base+'/api/pilot')).json();assert.equal(d.label,'Pilot — feasibility only');
  assert.equal(d.tables.verified_totals[0].unique_listens,'566');assert.equal(d.tables.verified_totals[0].contributing_accounts,'15');
  assert.equal(d.figures.length,5);assert.equal(d.missing_figures.length,0);
  assert.match(d.regenerate,/analysis\/forecast.R analysis\/inputs\/pilot analysis\/outputs\/pilot/);
  assert.equal((await fetch(base+'/format.js')).status,200);
  const hashes=new Set();for(const f of FIGURES){const response=await fetch(base+'/figures/'+f+'.png');assert.equal(response.status,200);hashes.add(require('node:crypto').createHash('sha256').update(Buffer.from(await response.arrayBuffer())).digest('hex'));}assert.equal(hashes.size,5);
  for(const route of ['/.env','/.pilot-private/cohort.json','/analysis/inputs/pilot/artists.csv','/figures/unknown.png'])assert.equal((await fetch(base+route)).status,404);
  assert(!JSON.stringify(d).includes('account_id'));assert(!JSON.stringify(d).includes('listened_at'));
 });
});
test('Forecast panel serves six common test targets, three metrics and separate sixth image',async()=>{
 await running(path.resolve(__dirname,'..'),async base=>{
  const response=await fetch(base+'/api/pilot/forecast');assert.equal(response.status,200);
  const d=await response.json();assert.equal(d.label,'Pilot — feasibility only');
  assert.equal(d.tables.forecast_predictions.length,6);assert.equal(d.tables.forecast_metrics.length,3);
  assert.equal(d.tables.forecast_design[0].training_rows,'15');
  assert.equal(d.tables.forecast_design[0].test_rows,'6');
  assert.equal((await fetch(base+'/figures/'+d.figure+'.png')).status,200);
 });
});
test('Synthetic mode rejects pilot-labelled tables instead of mixing datasets',async()=>{
 const server=createDashboard(path.resolve(__dirname,'..'),{synthetic:true,outputDirectory:path.resolve(__dirname,'../analysis/outputs/pilot')});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 try{const response=await fetch('http://127.0.0.1:'+server.address().port+'/api/pilot');assert.equal(response.status,422);assert.equal((await response.json()).label,'Synthetic integration evidence — not real listens');}
 finally{await new Promise(r=>server.close(r));}
});
test('Missing outputs give actionable offline command; wrong dataset label is rejected',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'lb-dashboard-test-'));
 try{await running(root,async base=>{const response=await fetch(base+'/api/pilot');assert.equal(response.status,503);assert.match((await response.json()).regenerate,/analysis\/analyse.R/);
 const forecast=await fetch(base+'/api/pilot/forecast');assert.equal(forecast.status,503);assert.match((await forecast.json()).regenerate,/analysis\/forecast.R/);});
  await fs.mkdir(path.join(root,'analysis/outputs/pilot'),{recursive:true});
  for(const f of ['verified_totals','account_contributions','hourly_activity','identifier_coverage','top10_artists','ranking_leaders','ranking_changes'])await fs.copyFile(path.resolve(__dirname,'../analysis/outputs/pilot',f+'.csv'),path.join(root,'analysis/outputs/pilot',f+'.csv'));
  await running(root,async base=>{const response=await fetch(base+'/api/pilot');assert.equal(response.status,200);assert.equal((await response.json()).missing_figures.length,5);});
  await fs.writeFile(path.join(root,'analysis/outputs/pilot/verified_totals.csv'),'dataset_label,unique_listens,contributing_accounts,artist_entities,missing_artist_ids\nAssessed,1,1,1,0\n');
  await running(root,async base=>assert.equal((await fetch(base+'/api/pilot')).status,422));
 }finally{
  const target=await fs.realpath(root),parent=await fs.realpath(os.tmpdir());
  assert.equal(path.dirname(target),parent);assert(path.basename(target).startsWith('lb-dashboard-test-'));
  await fs.rm(target,{recursive:true,force:true});
 } // Only this verified, freshly created temporary test directory.
});
