import { PilotStore } from './db';

export async function pilotReport(store:PilotStore,now=Date.now()) {
  const {db,s}=store,p=await store.current();
  if(!p) return {initialized:false,purpose:'feasibility_only',assessed:false};
  const accounts=(await db.query(`SELECT account_id,pseudonym,next_slot,covered_until FROM ${s}.accounts WHERE pilot_id=$1 ORDER BY pseudonym`,[p.pilot_id])).rows;
  const events=(await db.query(`SELECT account_id,listened_at,recording_msid,recording_mbid,artist_mbids,artist_credit,artist_id_source,
    ambiguity_flags FROM ${s}.events WHERE pilot_id=$1 ORDER BY listened_at`,[p.pilot_id])).rows;
  const polls=(await db.query(`SELECT account_id,slot,status,pages,new_events,quiet,window_start,window_end,
    finished_at,recovered_at,gap_reason FROM ${s}.polls WHERE pilot_id=$1 ORDER BY slot`,[p.pilot_id])).rows;
  const requests=(await db.query(`SELECT account_id,status,http_status,error_code FROM ${s}.requests WHERE pilot_id=$1 ORDER BY request_id`,[p.pilot_id])).rows;
  const total=events.length,entities=new Set<string>(),unresolved=new Set<string>(),credits=new Set<string>();
  let missing=0,mapped=0,submitted=0,multi=0,ambiguous=0;
  for(const e of events) {
    credits.add(e.artist_credit);
    if(e.artist_mbids.length===0) {missing++;unresolved.add(e.artist_credit);}
    else e.artist_mbids.forEach((id:string)=>entities.add(id));
    if(e.artist_id_source==='mapped') mapped++;if(e.artist_id_source==='submitted') submitted++;
    if(e.artist_mbids.length>1) multi++;if(e.ambiguity_flags.length) ambiguous++;
  }
  const start=p.starts_at.getTime(),end=p.ends_at.getTime(),until=Math.min(now,end);
  const perAccount=accounts.map(a=>{
    const ap=polls.filter(x=>x.account_id===a.account_id),ae=events.filter(x=>x.account_id===a.account_id);
    const final=ap.find(x=>x.slot===48);
    const ar=requests.filter(x=>x.account_id===a.account_id);
    const due=Math.max(0,Math.min(47,Math.floor((now-start)/1800000)));
    const notAttempted=Math.max(0,due+1-ap.filter(x=>x.slot<48).length);
    const unrecovered=ap.filter(x=>['failed','uncertain','missed'].includes(x.status)&&!x.recovered_at);
    const perDay=[];
    for(let day=Math.floor(start/86400000)*86400000;day<Math.max(start+1,until);day+=86400000) {
      const from=Math.max(day,start),to=Math.min(day+86400000,end,now);
      perDay.push({utc_day:new Date(day).toISOString().slice(0,10),listens:ae.filter(e=>Number(e.listened_at)*1000>=from&&Number(e.listened_at)*1000<to).length,
        partial_day:from!==day||to!==day+86400000});
    }
    return {pseudonym:a.pseudonym,listens:ae.length,percentage:total?ae.length/total*100:null,
      activity:ae.length?'eligible_events_observed':final?.status==='complete'?'no_activity_in_reconciled_pilot_window':ap.some(x=>x.status==='complete')?'no_eligible_activity_observed':'activity_unknown',
      request_failures:ar.filter(x=>['failed','invalid','interrupted'].includes(x.status)).length,
      account_not_found_responses:ar.filter(x=>x.http_status===404).length,last_http_status:ar.at(-1)?.http_status??null,
      covered_until:a.covered_until,complete_polls:ap.filter(x=>x.status==='complete').length,
      quiet_polls:ap.filter(x=>x.quiet&&x.slot<48).length,failed_polls:ap.filter(x=>x.status==='failed').length,
      uncertain_polls:ap.filter(x=>x.status==='uncertain').length,missed_polls:ap.filter(x=>x.status==='missed').length,
      overdue_unattempted_polls:notAttempted,recovered_intervals:ap.filter(x=>x.recovered_at).length,
      unresolved_gaps:unrecovered.map(x=>({slot:x.slot,reason:x.gap_reason,from:x.window_start,to:x.window_end})),
      current_coverage_unknown:unrecovered.length>0||notAttempted>0||ap.some(x=>x.status==='running'),
      reconciliation:final?{status:final.status,occurred_at:final.finished_at}:null,per_utc_day:perDay};
  });
  const busiest=total?[...perAccount].sort((a,b)=>b.listens-a.listens||a.pseudonym.localeCompare(b.pseudonym))[0]:null;
  const sightingStats=(await db.query(`SELECT count(*)::int AS n,count(DISTINCT (si.request_id,si.event_id))::int AS pairs
    FROM ${s}.sightings si JOIN ${s}.requests r USING(request_id) WHERE r.pilot_id=$1`,[p.pilot_id])).rows[0];
  const sightings=sightingStats.n;
  const worked=(await db.query(`SELECT count(*)::int AS retrievals,count(DISTINCT si.request_id)::int AS requests
    FROM ${s}.sightings si JOIN ${s}.events e USING(event_id) WHERE e.pilot_id=$1 GROUP BY e.event_id
    HAVING count(DISTINCT si.request_id)>1 ORDER BY count(*) DESC LIMIT 1`,[p.pilot_id])).rows[0];
  const allFinal=perAccount.every(a=>a.reconciliation?.status==='complete');
  const perDay=[];
  for(let day=Math.floor(start/86400000)*86400000;day<Math.max(start+1,until);day+=86400000) {
    const from=Math.max(start,day),to=Math.min(day+86400000,end,now);
    perDay.push({utc_day:new Date(day).toISOString().slice(0,10),
      listens:events.filter(e=>Number(e.listened_at)*1000>=from&&Number(e.listened_at)*1000<to).length,
      partial_day:from!==day||to!==day+86400000});
  }
  return {initialized:true,pilot_id:p.pilot_id,cohort_version:p.cohort_version,purpose:'feasibility_only',assessed:false,
    reported_at_utc:new Date(now).toISOString(),pilot_start_utc:p.starts_at,pilot_end_utc:p.ends_at,
    elapsed_seconds:Math.max(0,Math.min(now,end)-start)/1000,time_window_closed:now>=end,
    pilot_complete:now>=end&&!!p.finished_at&&allFinal,protocol_finished_at:p.finished_at,
    reconciliation_due_utc:new Date(end+p.config.reconciliation_grace_seconds*1000),
    final_reconciliation_complete:allFinal,
    accounts:accounts.length,contributing_accounts:perAccount.filter(a=>a.listens>0).length,
    unique_eligible_listens:total,event_time_range:total?{first:new Date(Number(events[0].listened_at)*1000),last:new Date(Number(events.at(-1).listened_at)*1000)}:null,
    distinct_identifiable_artist_entities:entities.size,distinct_credited_name_strings:credits.size,
    distinct_unresolved_credited_names:unresolved.size,
    identifier_coverage:{missing_artist_id_listens:missing,missing_artist_id_percentage:total?missing/total*100:null,
      mapped_artist_id_listens:mapped,submitted_only_artist_id_listens:submitted,multi_artist_listens:multi,
      missing_recording_msid_listens:events.filter(e=>!e.recording_msid).length,
      missing_recording_mbid_listens:events.filter(e=>!e.recording_mbid).length},
    most_active_account:busiest?{pseudonym:busiest.pseudonym,listens:busiest.listens,percentage:busiest.listens/total*100}:null,
    per_account:perAccount,per_utc_day:perDay,
    health:{requests:requests.length,validated_requests:requests.filter(r=>r.status==='validated').length,
      failures:requests.filter(r=>['failed','invalid','interrupted'].includes(r.status)).length,
      interrupted_requests:requests.filter(r=>r.status==='interrupted').length,
      rate_limited_requests:requests.filter(r=>r.http_status===429).length,
      duplicate_retrievals:Math.max(0,sightingStats.pairs-total),retrieval_sightings:sightings,
      ambiguous_same_response_collisions:sightings-sightingStats.pairs,
      successful_pages:polls.reduce((n,x)=>n+x.pages,0),pagination_uncertain_polls:polls.filter(x=>x.status==='uncertain').length,
      missed_polls:polls.filter(x=>x.status==='missed').length,recovered_intervals:polls.filter(x=>x.recovered_at).length,
      unresolved_gaps:perAccount.reduce((n,a)=>n+a.unresolved_gaps.length,0),
      composite_identity_ambiguous_events:ambiguous,recorded_worker_pid:p.worker_pid,heartbeat_at:p.heartbeat_at,
      stop_requested:p.stop_requested},
    worked_deduplication_example:worked?{evidence:'actual private pilot retrieval counts; no track/user identifiers exported',
      unique_listens:1,retrievals:worked.retrievals,distinct_requests:worked.requests}:
      {evidence:'synthetic worked example; not a claim about live data',unique_listens:1,retrievals:2,
        explanation:'Same account + event second + recording identity on requests R1 and R2 => one event and two sighting rows; tested with fixtures.'},
    limitations:[
      'This is an authorized 24-hour feasibility pilot, not assessed collection. Amendment and pilot results require module-leader approval before assessed collection; cutoff remains 6 December.',
      'Similarity-based cohort selection is biased; possible shared account ownership means accounts are not proven independent listeners.',
      'Accounts were screened on 18 November; continuing activity is unverified. Zero observed activity is not proof of inactivity when coverage is unknown.',
      'No documented unique source listen-event ID: counts use operational composite identities, not guaranteed ground truth. Identical same-second events can collapse; changes in fallback recording metadata can split an event. Observable collisions and metadata variants are flagged.',
      'Artist identifier coverage uses first-observed metadata; later variants remain in private request evidence and are flagged rather than silently rewriting an event.',
      'Each collaboration contributes once to each available artist MBID, but remains one listen. Credited-name strings are not merged into artist entities. Submitted IDs are unverified; mapped IDs are preferred.',
      'Polling is every 30 minutes with one-hour overlap; restart failures expand recovery from the last complete checkpoint. Recovered event coverage does not erase a missed poll.',
      'Final reconciliation re-queries only the original event window after ten minutes. Arrivals after the actual reconciliation request, source deletions, capped pagination and saturated seconds may remain unrecoverable.',
      'Pseudonyms are not a guarantee of anonymity. Public output contains pseudonyms and aggregates, not mappings or individual raw events.',
      'Feasibility is not inferred from row count; coverage, sustained contributions, dominance, identifier coverage and approval must be reviewed.'
    ]};
}
