// Independent aggregate-only ranking cross-check; does not replace running R.
const fs = require('node:fs');
function parse(text) {
  const rows=[]; let row=[],value='',quoted=false;
  for(let i=0;i<text.length;i++) {
    const c=text[i];
    if(c==='"') {
      if(quoted&&text[i+1]==='"') {value+='"';i++;} else quoted=!quoted;
    } else if(!quoted&&(c===','||c==='\n')) {
      row.push(value.replace(/\r$/,''));value='';
      if(c==='\n') {rows.push(row);row=[];}
    } else value+=c;
  }
  const header=rows.shift();
  return rows.map(r=>Object.fromEntries(header.map((k,i)=>[k,r[i]])));
}
const rows=parse(fs.readFileSync('analysis/inputs/pilot/artists.csv','utf8'));
function ranks(field) {
  const values=rows.map(r=>Number(r[field]));
  return values.map(v=>v===0?null:1+values.filter(w=>w>v).length);
}
const baseline=ranks('listens');
const evidence=JSON.parse(fs.readFileSync('analysis/verification-2026-12-10.json','utf8'));
for(const field of ['without_largest','equal_account_share','mapped_listens']) {
  const ranksNow=ranks(field);
  const actual={changed_or_absent:ranksNow.filter((r,i)=>r===null||r!==baseline[i]).length,
    absent:ranksNow.filter(r=>r===null).length,
    top_rank_ties:rows.filter((_,i)=>ranksNow[i]===1).map(r=>r.artist_key)};
  if(JSON.stringify(actual)!==JSON.stringify(evidence.variants[field])) throw new Error('Aggregate sensitivity baseline mismatch');
}
console.log('Independent aggregate ranking cross-check passed for all three variants. This independent check does not execute R.');
