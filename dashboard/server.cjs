// Local, aggregate-only dashboard. No dependencies, database or API access.
const http=require('node:http');
const fs=require('node:fs/promises');
const path=require('node:path');
const LABEL='Pilot — feasibility only';
const FIGURES=['hourly_activity','account_contributions','identifier_coverage','ranking_sensitivity','top10_artists'];
const FORECAST_FIGURE='forecast_actual_predicted';
const REGENERATE=`$env:LC_ALL = 'English_United States.utf8'
$r = Join-Path $env:LOCALAPPDATA 'Programs/R/R-4.6.2/bin/Rscript.exe'
& $r analysis/analyse.R --self-test
& $r analysis/analyse.R analysis/inputs/pilot analysis/outputs/pilot
& $r analysis/check-outputs.R
& $r analysis/forecast.R --self-test
& $r analysis/forecast.R analysis/inputs/pilot analysis/outputs/pilot
& $r analysis/check-forecast.R`;
const FORECAST_REGENERATE=`$env:LC_ALL = 'English_United States.utf8'
$r = Join-Path $env:LOCALAPPDATA 'Programs/R/R-4.6.2/bin/Rscript.exe'
node scripts/export-pilot-coverage.cjs
& $r analysis/forecast.R --self-test
& $r analysis/forecast.R analysis/inputs/pilot analysis/outputs/pilot`;
const FORECAST_TABLES={forecast_predictions:['hour_index','actual','persistence','ridge','shallow_tree'],
 forecast_metrics:['method','eligible_test_hours','MAE_listens','RMSE_listens'],
 forecast_design:['training_period_hours','training_rows','training_excluded','test_period_hours','test_rows','test_excluded','lags','ridge_lambda','tree_maxdepth','evaluation'],
 forecast_eligibility:['hour_index','period','coverage_known','eligible','exclusion']};
function csv(text) {
  const rows=[];let row=[],value='',quoted=false;
  for(let i=0;i<text.length;i++) {
    const c=text[i];
    if(c==='"') {if(quoted&&text[i+1]==='"'){value+='"';i++;}else quoted=!quoted;}
    else if(!quoted&&(c===','||c==='\n')) {row.push(value.replace(/\r$/,''));value='';if(c==='\n'){rows.push(row);row=[];}}
    else value+=c;
  }
  if(quoted)throw new Error('Invalid CSV');
  if(value||row.length){row.push(value);rows.push(row);}
  const header=rows.shift();if(!header||new Set(header).size!==header.length)throw new Error('Invalid header');
  return rows.filter(r=>r.some(Boolean)).map(r=>{
    if(r.length!==header.length)throw new Error('Invalid row');
    return Object.fromEntries(header.map((k,i)=>[k,r[i]]));
  });
}
const TABLES={
  verified_totals:['unique_listens','contributing_accounts','artist_entities','missing_artist_ids'],
  account_contributions:['pseudonym','listens'],
  hourly_activity:['hour_index','listens'],identifier_coverage:['category','listens'],
  top10_artists:['display_label','listens','original_rank'],
  ranking_leaders:['display_label','listens','original_rank','equal_account_share','equal_account_rank'],
  ranking_changes:['variant','changed_or_absent']
};
function createDashboard(root=path.resolve(__dirname,'..'),options={}) {
  const label=options.synthetic?'Synthetic integration evidence — not real listens':LABEL;
  const output=options.outputDirectory||path.join(root,options.synthetic?'analysis/integration/after/synthetic':'analysis/outputs/pilot');
  return http.createServer(async(req,res)=>{
    res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Cache-Control','no-store');
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'");
    const url=new URL(req.url,'http://localhost');
    if(req.method!=='GET'){res.writeHead(405);res.end('Read-only dashboard');return;}
    try {
      if(url.pathname==='/api/pilot/forecast') {
        if(options.synthetic){res.writeHead(404,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify({label,error:'No forecast evaluation for three synthetic events.'}));return;}
        const tables={};
        for(const [name,fields] of Object.entries(FORECAST_TABLES)) {
          const rows=csv(await fs.readFile(path.join(output,name+'.csv'),'utf8'));
          if(options.synthetic||!rows.length||rows.some(r=>r.dataset_label!==label||fields.some(f=>!(f in r))))throw new Error('Invalid forecast dataset');
          tables[name]=rows.map(r=>Object.fromEntries(fields.map(f=>[f,r[f]])));
        }
        await fs.access(path.join(output,FORECAST_FIGURE+'.png'));
        res.setHeader('Content-Type','application/json; charset=utf-8');
        res.end(JSON.stringify({label,tables,figure:FORECAST_FIGURE,regenerate:FORECAST_REGENERATE}));return;
      }
      if(url.pathname==='/api/pilot') {
        const tables={};
        for(const [name,fields] of Object.entries(TABLES)) {
          const rows=csv(await fs.readFile(path.join(output,name+'.csv'),'utf8'));
          if(!rows.length||rows.some(r=>r.dataset_label!==label||fields.some(f=>!(f in r)))) throw new Error('Wrong dataset or invalid aggregate');
          tables[name]=rows.map(r=>Object.fromEntries(fields.map(f=>[f,r[f]])));
        }
        const missing=[];
        for(const f of FIGURES)try{await fs.access(path.join(output,f+'.png'));}catch{missing.push(f);}
        res.setHeader('Content-Type','application/json; charset=utf-8');
        res.end(JSON.stringify({label,tables,figures:FIGURES,missing_figures:missing,regenerate:options.synthetic?'npm.cmd run integration:synthetic -- "FULL_PATH_TO_Rscript.exe"':REGENERATE}));return;
      }
      const staticFiles={'/':'index.html','/app.js':'app.js','/format.js':'format.js','/style.css':'style.css'};
      let file,type;
      if(staticFiles[url.pathname]) {file=path.join(root,'dashboard',staticFiles[url.pathname]);type=url.pathname.endsWith('.js')?'text/javascript':url.pathname.endsWith('.css')?'text/css':'text/html';}
      else {
        const match=url.pathname.match(/^\/figures\/([a-z0-9_]+)\.png$/);
        if(!match||(!FIGURES.includes(match[1])&&match[1]!==FORECAST_FIGURE)){res.writeHead(404);res.end('Not available');return;}
        file=path.join(output,match[1]+'.png');type='image/png';
      }
      let data=await fs.readFile(file);
      if(options.synthetic&&type==='text/html')data=Buffer.from(`<!doctype html><html lang="en" data-dataset-kind="synthetic"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${label}</title><link rel="stylesheet" href="/style.css"><script src="/format.js" defer></script><script src="/app.js" defer></script></head><body><header><h1>${label}</h1><p>Checkpoint 4 disposable-database demonstration. Fictional accounts and event window; not pilot or assessed records.</p></header><main><div id="status" role="status"></div><div id="views"></div><details><summary>Regenerate synthetic integration</summary><pre id="commands"></pre></details></main></body></html>`);
      res.setHeader('Content-Type',type+'; charset=utf-8');res.end(data);
    }catch(error){
      res.writeHead(error.code==='ENOENT'?503:422,{'Content-Type':'application/json; charset=utf-8'});
      res.end(JSON.stringify({label,error:options.synthetic?'Synthetic integration outputs are missing or invalid. Run the isolated synthetic demonstration.':'Pilot aggregate outputs are missing or invalid. Regenerate from permitted aggregate inputs; no credentials are needed.',regenerate:options.synthetic?'npm.cmd run integration:synthetic -- "FULL_PATH_TO_Rscript.exe"':url.pathname==='/api/pilot/forecast'?FORECAST_REGENERATE:REGENERATE}));
    }
  });
}
if(require.main===module) {
  const synthetic=process.argv.includes('--synthetic');
  const port=synthetic?4174:4173;
  const server=createDashboard(undefined,{synthetic});
  server.on('error',()=>{console.error(`Dashboard could not start. Check whether port ${port} is already in use.`);process.exitCode=1;});
  server.listen(port,'127.0.0.1',()=>console.log((synthetic?'Synthetic integration evidence — not real listens':'Pilot — feasibility only')+`: http://127.0.0.1:${port} (Ctrl+C to stop)`));
}
module.exports={createDashboard,csv,FIGURES};
