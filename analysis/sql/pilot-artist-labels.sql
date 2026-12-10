-- Display evidence only, not identity resolution. Execute inside BEGIN READ ONLY.
-- $1 = completed pilot UUID; $2 = equal-weight leader MBID from aggregate R results.
-- One row per artist entity: no accounts, tracks, events or raw histories exported.
WITH credits AS (
 SELECT id FROM pilot_private.events e CROSS JOIN LATERAL unnest(e.artist_mbids) id
 WHERE pilot_id=$1
), chosen AS (
 SELECT id FROM credits GROUP BY id ORDER BY count(*) DESC,id LIMIT 10
)
SELECT 'Pilot — feasibility only' AS dataset_label,'mbid:'||id::text AS artist_key,
 CASE WHEN count(DISTINCT artist_credit)=1 THEN min(artist_credit) ELSE NULL END AS observed_credit,
 count(*)::int AS artist_listens
FROM pilot_private.events e CROSS JOIN LATERAL unnest(e.artist_mbids) id
WHERE pilot_id=$1 AND (id IN (SELECT id FROM chosen) OR id=$2::uuid)
GROUP BY id ORDER BY id;
