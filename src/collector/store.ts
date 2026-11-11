import { Client } from 'pg';
import { CONTEXT, Report, classify, validateResponse, ValidationError } from './validate';
import { HttpResult, requestOnce } from './http';
import { evidence } from './evidence';

export type Settings = { agent: string; timeoutMs: number; maxAgeHours: number; secrets: string[] };
export type Dependencies = {
  now: () => number;
  request: (agent: string, timeoutMs: number) => Promise<HttpResult>;
  loadCooldown: () => Promise<number>;
  saveCooldown: (notBefore: number) => Promise<void>;
  sleep: (ms: number) => Promise<void>;
};
export const defaultDependencies: Dependencies = {
  now: Date.now, request: requestOnce, loadCooldown: async () => 0,
  saveCooldown: async () => undefined, sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};
export async function collectOnce(client: Client, settings: Settings, deps: Dependencies = defaultDependencies) {
  // Session lock covers the HTTP call and publication, including competing manual invocations.
  await client.query('SELECT pg_advisory_lock(71204722)');
  let runId: string | undefined;
  let body: unknown = null;
  let status: number | null = null;
  try {
    const run = await client.query(`INSERT INTO collection_runs (source,scope,report_type)
      VALUES ($1,$2,$3) RETURNING run_id`, [...CONTEXT]);
    runId = run.rows[0].run_id;
    const finish = async (outcome: string, link: string | null, errorCode: string | null) => {
      await client.query(`UPDATE collection_runs SET status=$2,outcome=$3,snapshot_id=$4,
        finished_at=clock_timestamp(),error_code=$5,response_payload=$6::jsonb,http_status=$7 WHERE run_id=$1`,
      [runId, errorCode ? 'failed' : 'succeeded', outcome, link, errorCode, body === null ? null : JSON.stringify(body), status]);
    };
    const last = await client.query(`SELECT max(coalesce(finished_at,started_at)) AS last_at
      FROM collection_runs WHERE source=$1 AND scope=$2 AND report_type=$3 AND run_id<>$4`, [...CONTEXT, runId]);
    const lastAt = last.rows[0].last_at as Date | null;
    const notBefore = Math.max(await deps.loadCooldown(), lastAt ? lastAt.getTime() + 1100 : 0);
    const wait = notBefore - deps.now();
    if (wait > 30_000) {
      body = { diagnostic: { retry_at: new Date(notBefore).toISOString(), reason: 'rate_limit_cooldown' } };
      await finish('request_failed', null, 'RATE_LIMIT_COOLDOWN');
      return { run_id: runId, outcome: 'request_failed', error_code: 'RATE_LIMIT_COOLDOWN', retry_at: new Date(notBefore).toISOString() };
    }
    if (wait > 0) await deps.sleep(wait);
    const response = await deps.request(settings.agent, settings.timeoutMs);
    status = response.status;
    const cooldown = deps.now() + response.retryAfterSeconds * 1000;
    const saved = evidence(response.text, settings.secrets);
    body = saved.value;
    await deps.saveCooldown(cooldown);
    if (response.error) {
      // The envelope preserves sanitized error evidence and server cooldown, never request headers.
      body = { diagnostic: { response: body, error_code: response.error, retry_at: new Date(cooldown).toISOString() } };
      await finish(response.error === 'RESPONSE_TOO_LARGE' ? 'invalid_response' : 'request_failed', null, response.error);
      return { run_id: runId, outcome: response.error === 'RESPONSE_TOO_LARGE' ? 'invalid_response' : 'request_failed',
        error_code: response.error, http_status: status, retry_at: new Date(cooldown).toISOString() };
    }
    let report: Report;
    let freshness: ReturnType<typeof classify>;
    try {
      if (!saved.parsed) throw new ValidationError('INVALID_JSON');
      // Reject invalid original names/control characters before evidence redaction/encoding repairs.
      validateResponse(JSON.parse(response.text), deps.now());
      report = validateResponse(body, deps.now());
      freshness = classify(report, deps.now(), settings.maxAgeHours);
    } catch (error) {
      await finish('invalid_response', null, error instanceof ValidationError ? error.code : 'INVALID_RESPONSE');
      return { run_id: runId, outcome: 'invalid_response', error_code: error instanceof ValidationError ? error.code : 'INVALID_RESPONSE' };
    }
    const identity = [...CONTEXT, new Date(report.from * 1000), new Date(report.to * 1000), new Date(report.updated * 1000)];
    const identityQuery = `SELECT snapshot_id,payload_sha256 FROM snapshots WHERE source=$1 AND scope=$2
      AND report_type=$3 AND source_period_start=$4 AND source_period_end=$5 AND source_updated_at=$6`;
    const hashResult = await client.query('SELECT sha256(convert_to($1::jsonb::text,\'UTF8\')) AS hash', [JSON.stringify(body)]);
    const hash: Buffer = hashResult.rows[0].hash;
    let existing = (await client.query(identityQuery, identity)).rows[0];
    const newest = await client.query(`SELECT max(source_updated_at) AS updated FROM snapshots
      WHERE source=$1 AND scope=$2 AND report_type=$3`, [...CONTEXT]);
    const newestUpdate = newest.rows[0].updated as Date | null;
    if (freshness === 'fresh' && newestUpdate && report.updated * 1000 < newestUpdate.getTime()) freshness = 'stale_response';
    const details = { source_period_start: new Date(report.from * 1000).toISOString(),
      source_period_end: new Date(report.to * 1000).toISOString(), source_updated_at: new Date(report.updated * 1000).toISOString(),
      entry_count: report.entries.length, missing_mbids: report.entries.filter((entry) => !entry.mbid).length,
      duplicate_mbids: report.duplicateMbids, freshness };
    if (freshness !== 'fresh') {
      await finish(freshness, existing?.snapshot_id ?? null, null);
      return { run_id: runId, outcome: freshness, snapshot_id: existing?.snapshot_id ?? null, ...details };
    }
    await client.query('BEGIN');
    try {
      let created = false;
      if (!existing) {
        const inserted = await client.query(`INSERT INTO snapshots
          (source,scope,report_type,source_period_start,source_period_end,source_updated_at,payload)
          VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb) ON CONFLICT ON CONSTRAINT snapshots_report_unique DO NOTHING
          RETURNING snapshot_id,payload_sha256`, [...identity, JSON.stringify(body)]);
        existing = inserted.rows[0]; created = !!existing;
        if (!existing) existing = (await client.query(identityQuery, identity)).rows[0];
      }
      if (!existing) throw new Error('Snapshot conflict could not be resolved');
      if (created) {
        for (const entry of report.entries) {
          if (entry.mbid) await client.query(`INSERT INTO artists (artist_mbid,name) VALUES ($1,$2)
            ON CONFLICT (artist_mbid) DO NOTHING`, [entry.mbid, entry.name]);
          await client.query(`INSERT INTO artist_observations
            (snapshot_id,position,reported_artist_name,artist_mbid,listen_count) VALUES ($1,$2,$3,$4,$5)`,
          [existing.snapshot_id, entry.position, entry.name, entry.mbid, entry.listens]);
        }
      }
      const outcome = created ? 'new_snapshot' : hash.equals(existing.payload_sha256) ? 'repeated_snapshot' : 'revision_detected';
      await finish(outcome, existing.snapshot_id, null);
      await client.query('COMMIT');
      return { run_id: runId, outcome, snapshot_id: existing.snapshot_id, ...details };
    } catch {
      await client.query('ROLLBACK');
      await finish('request_failed', null, 'PERSISTENCE_FAILED');
      return { run_id: runId, outcome: 'request_failed', error_code: 'PERSISTENCE_FAILED' };
    }
  } catch {
    await client.query('ROLLBACK').catch(() => undefined);
    if (runId) await client.query(`UPDATE collection_runs SET status='failed',outcome='request_failed',
      finished_at=clock_timestamp(),error_code='COLLECTION_FAILED',response_payload=$2::jsonb,http_status=$3
      WHERE run_id=$1 AND status='running'`, [runId, body === null ? null : JSON.stringify(body), status]).catch(() => undefined);
    throw new Error('Collection failed; check database availability and configuration. No raw error details were logged.');
  } finally { await client.query('SELECT pg_advisory_unlock(71204722)'); }
}

export async function latestSnapshot(client: Client) {
  const result = await client.query(`SELECT s.snapshot_id,s.source_period_start,s.source_period_end,s.source_updated_at,
    s.first_collected_at,count(o.observation_id)::int AS entry_count FROM snapshots s
    LEFT JOIN artist_observations o USING(snapshot_id) WHERE s.source=$1 AND s.scope=$2 AND s.report_type=$3
    GROUP BY s.snapshot_id ORDER BY s.source_period_start DESC,s.source_updated_at DESC,s.snapshot_id DESC LIMIT 1`, [...CONTEXT]);
  if (!result.rows[0]) return null;
  const artists = await client.query(`SELECT position,reported_artist_name,artist_mbid,listen_count
    FROM artist_observations WHERE snapshot_id=$1 ORDER BY position LIMIT 5`, [result.rows[0].snapshot_id]);
  return { ...result.rows[0], first_five_artists: artists.rows };
}
