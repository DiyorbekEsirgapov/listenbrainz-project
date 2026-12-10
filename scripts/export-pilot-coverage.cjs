// Derive retrospective coverage only from already-public archived pilot evidence.
const fs=require('node:fs');const crypto=require('node:crypto');
const file='docs/pilot/listener-group-final-2026-12-02.json';const raw=fs.readFileSync(file,'utf8'),p=JSON.parse(raw);
if(!p.pilot_complete||!p.final_reconciliation_complete||p.health.unresolved_gaps!==0||p.accounts!==20
 ||p.per_account.length!==20||p.per_account.some(a=>a.reconciliation?.status!=='complete'||!Number.isFinite(Date.parse(a.covered_until))||Date.parse(a.covered_until)<Date.parse(p.pilot_end_utc)))throw new Error('Complete reconciled coverage not established; do not invent zero counts');
const hash=crypto.createHash('sha256').update(raw).digest('hex');
const lines=['dataset_label,hour_index,coverage_known,availability,archive_sha256',...Array.from({length:24},(_,h)=>`Pilot \u2014 feasibility only,${h},TRUE,reconciled_retrospective_not_realtime,${hash}`)];
fs.writeFileSync('analysis/inputs/pilot/hourly_coverage.csv',lines.join('\n')+'\n');
console.log('24 retrospective reconciled coverage flags exported; not a claim of real-time availability.');
