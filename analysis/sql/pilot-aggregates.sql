-- Read-only adapter. $1 is the explicitly selected pilot UUID.
-- Each section returns aggregates only; run together in a repeatable-read snapshot.
-- name: summary
WITH e AS (SELECT * FROM pilot_private.events WHERE pilot_id=$1),
counts AS (SELECT account_id,count(*) AS n FROM e GROUP BY account_id)
SELECT count(*)::int AS unique_listens,count(DISTINCT account_id)::int AS contributing_accounts,
 count(*) FILTER (WHERE cardinality(artist_mbids)=0)::int AS missing_artist_ids,
 count(*) FILTER (WHERE cardinality(mapped_artist_mbids)>0)::int AS mapped_listens,
 count(*) FILTER (WHERE cardinality(ambiguity_flags)>0)::int AS flagged_listens,
 (SELECT count(DISTINCT id)::int FROM e CROSS JOIN LATERAL unnest(artist_mbids) id) AS artist_entities,
 (SELECT coalesce(max(n),0)::int FROM counts) AS largest_contribution
FROM e;
-- name: accounts
SELECT a.pseudonym,count(e.event_id)::int AS listens,
 count(e.event_id) FILTER (WHERE cardinality(e.artist_mbids)=0)::int AS missing_artist_ids
FROM pilot_private.accounts a LEFT JOIN pilot_private.events e
 ON e.pilot_id=a.pilot_id AND e.account_id=a.account_id
WHERE a.pilot_id=$1 GROUP BY a.pseudonym ORDER BY a.pseudonym;
-- name: hourly
WITH p AS (SELECT starts_at,ends_at FROM pilot_private.pilots WHERE pilot_id=$1)
SELECT h AS hour_index,count(e.event_id)::int AS listens
FROM p CROSS JOIN generate_series(0,23) h
LEFT JOIN pilot_private.events e ON e.pilot_id=$1
 AND to_timestamp(e.listened_at)>=p.starts_at+h*interval '1 hour'
 AND to_timestamp(e.listened_at)<least(p.ends_at,p.starts_at+(h+1)*interval '1 hour')
GROUP BY h ORDER BY h;
-- name: artists
WITH e AS (SELECT * FROM pilot_private.events WHERE pilot_id=$1),
ac AS (SELECT account_id,count(*)::float8 AS n FROM e GROUP BY account_id),
largest AS (SELECT a.account_id FROM ac JOIN pilot_private.accounts a USING(account_id)
 WHERE a.pilot_id=$1 ORDER BY ac.n DESC,a.pseudonym LIMIT 1),
credits AS (
 SELECT e.event_id,e.account_id,'mbid:'||id::text AS artist_key,'identified' AS identity_kind,
 id::text AS label,id=ANY(e.mapped_artist_mbids) AS mapped
 FROM e CROSS JOIN LATERAL (SELECT DISTINCT unnest(e.artist_mbids) AS id) ids
 UNION ALL
 SELECT event_id,account_id,'credit:'||artist_credit,'unresolved',artist_credit,false
 FROM e WHERE cardinality(artist_mbids)=0)
SELECT artist_key,identity_kind,label,count(*)::int AS listens,
 count(*) FILTER (WHERE c.account_id<>(SELECT account_id FROM largest))::int AS without_largest,
 sum(1.0/ac.n)/(SELECT count(*) FROM ac) AS equal_account_share,
 count(*) FILTER (WHERE mapped)::int AS mapped_listens
FROM credits c JOIN ac USING(account_id)
GROUP BY artist_key,identity_kind,label ORDER BY artist_key;
