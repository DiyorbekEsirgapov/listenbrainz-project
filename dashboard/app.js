'use strict';
const synthetic=document.documentElement.dataset.datasetKind==='synthetic';
const label=synthetic?'Synthetic integration evidence — not real listens':'Pilot — feasibility only';
function node(tag,text){const e=document.createElement(tag);if(text!==undefined)e.textContent=text;return e;}
function table(rows){const t=node('table');if(!rows.length)return t;const head=node('tr');for(const k of Object.keys(rows[0]))head.append(node('th',k.replaceAll('_',' ')));const thead=node('thead');thead.append(head);t.append(thead);const body=node('tbody');for(const r of rows){const tr=node('tr');for(const v of Object.values(r))tr.append(node('td',v));body.append(tr);}t.append(body);const wrap=node('div');wrap.className='table-scroll';wrap.append(t);return wrap;}
function section(title){const s=node('section');s.append(node('h2',title+' · '+label));document.getElementById('views').append(s);return s;}
async function forecastPanel(){
  const s=section('Next-hour cohort forecast');
  s.append(node('p','Retrospective demonstration using reconciled counts, including counts recovered after the original forecast time. Six test hours cannot establish reliable live performance. No test-outcome refitting or model tuning.'));
  try{
    const response=await fetch('/api/pilot/forecast');const d=await response.json();
    if(!response.ok){s.append(node('p',d.error),node('pre',d.regenerate));return;}
    s.append(node('h3','Design and eligible rows'),table(d.tables.forecast_design));
    s.append(node('h3','Errors in listens — same eligible test hours'),table(d.tables.forecast_metrics));
    const img=node('img');img.src='/figures/'+d.figure+'.png';img.alt='Actual versus one-step-ahead predicted cohort counts — '+label;s.append(img);
    s.append(node('h3','Actual and predicted counts'),table(pilotFormat.predictions(d.tables.forecast_predictions)));
    const details=node('details');details.append(node('summary','Coverage and exclusions'),table(d.tables.forecast_eligibility));s.append(details);
    s.append(node('p','Lag 1/2/3 counts for both fitted models. Ridge lambda 10; tree depth at most 2. Training hours 0–17; test hours 18–23. Earlier observed test counts may be features for later forecasts; both fits stay frozen. Predictions display two decimal places; scoring uses full precision.'));
  }catch{s.append(node('p','Forecast unavailable. Regenerate with Rscript analysis/forecast.R analysis/inputs/pilot analysis/outputs/pilot using the Windows UTF-8 locale.'));}
}
fetch('/api/pilot').then(async response=>{const d=await response.json();document.getElementById('commands').textContent=d.regenerate;if(!response.ok)throw new Error(d.error);
  const status=document.getElementById('status');status.textContent=synthetic?'Synthetic integration aggregates loaded. No live collection.':'Saved pilot aggregates loaded. Collection is not running from this dashboard.';
  const summary=section('Overview'),totals=d.tables.verified_totals[0];
  const cards=node('div');cards.className='cards';for(const [key,value] of Object.entries(totals)){const card=node('div');card.append(node('strong',value),node('span',key.replaceAll('_',' ')));cards.append(card);}summary.append(cards);
  const leaders=section('Ranking leaders');leaders.append(table(d.tables.ranking_leaders));
  const names={hourly_activity:'Hourly activity',account_contributions:'Account contributions',identifier_coverage:'Artist-ID coverage',ranking_sensitivity:'Ranking sensitivity',top10_artists:'Top artists'};
  for(const key of d.figures){const s=section(names[key]);if(d.missing_figures.includes(key)){s.append(node('p','Figure missing. Use the regeneration commands below.'));}else{const img=node('img');img.src='/figures/'+key+'.png';img.alt=names[key]+' — '+label;s.append(img);}if(d.tables[key])s.append(table(d.tables[key]));if(key==='ranking_sensitivity')s.append(table(d.tables.ranking_changes));}
  if(synthetic)section('Synthetic scope').append(node('p','Only three synthetic events: no forecast evaluation is attempted. This demonstration does not replace the pilot analysis.'));
  else await forecastPanel();
}).catch(error=>{document.getElementById('status').textContent=label+' — '+error.message;});
