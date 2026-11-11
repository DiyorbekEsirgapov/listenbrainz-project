import 'dotenv/config';
import { Client } from 'pg';

export async function inspectSchema(client: Client) {
  const counts = await client.query(`SELECT
    (SELECT count(*)::int FROM artists) AS artists,
    (SELECT count(*)::int FROM snapshots) AS snapshots,
    (SELECT count(*)::int FROM artist_observations) AS artist_observations,
    (SELECT count(*)::int FROM collection_runs) AS collection_runs`);
  const conflicts = await client.query(`SELECT array_agg(snapshot_id ORDER BY snapshot_id) AS snapshot_ids
    FROM snapshots GROUP BY source, scope, report_type, source_period_start, source_period_end, source_updated_at
    HAVING count(*) > 1`);
  const invalidMetadata = await client.query(`SELECT snapshot_id FROM snapshots
    WHERE source_period_start IS NULL OR source_period_end IS NULL OR source_updated_at IS NULL
      OR source_period_end <= source_period_start ORDER BY snapshot_id`);
  const duplicateArtists = await client.query(`SELECT snapshot_id, array_agg(observation_id ORDER BY observation_id) AS observation_ids
    FROM artist_observations WHERE artist_mbid IS NOT NULL
    GROUP BY snapshot_id, artist_mbid HAVING count(*) > 1`);
  return {
    counts: counts.rows[0],
    identityConflicts: conflicts.rows,
    invalidPublishedMetadata: invalidMetadata.rows,
    duplicateResolvedArtists: duplicateArtists.rows,
  };
}

if (require.main === module) {
  const client = new Client({ connectionTimeoutMillis: 5000 });
  (async () => {
    try {
      await client.connect();
      const db = await client.query('SELECT current_database() AS name');
      if (db.rows[0].name !== 'listenbrainz_project') throw new Error('Unexpected database');
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      console.log(JSON.stringify(await inspectSchema(client), null, 2));
      await client.query('COMMIT');
    } finally { await client.end(); }
  })().catch(() => { console.error('Schema inspection failed; no changes made.'); process.exitCode = 1; });
}
