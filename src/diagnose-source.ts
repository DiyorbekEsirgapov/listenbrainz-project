import 'dotenv/config';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Client } from 'pg';
import { evidence } from './collector/evidence';
import { requestOnce, userAgent } from './collector/http';
import { classify, ENDPOINT, validateResponse } from './collector/validate';

const cacheHeaders = ['date', 'age', 'cache-control', 'expires', 'etag', 'last-modified',
  'via', 'vary', 'warning', 'x-cache', 'x-cache-hits', 'x-served-by', 'cf-cache-status',
  'server', 'content-type', 'retry-after', 'x-ratelimit-limit', 'x-ratelimit-remaining',
  'x-ratelimit-reset-in', 'x-ratelimit-reset'];

async function signatures(client: Client) {
  const result: Record<string, unknown> = {};
  for (const [table, key] of [['artists', 'artist_mbid'], ['snapshots', 'snapshot_id'],
    ['artist_observations', 'observation_id'], ['collection_runs', 'run_id']]) {
    result[table] = (await client.query(`SELECT count(*)::int AS rows,
      md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' ORDER BY ${key}),'')) AS fingerprint FROM ${table} t`)).rows[0];
  }
  return result;
}
async function main() {
  const client = new Client({ connectionTimeoutMillis: 5000 });
  const agent = userAgent(process.env.LB_CONTACT);
  const ageHours = Number(process.env.LB_MAX_AGE_HOURS ?? 48);
  const timeoutMs = Number(process.env.LB_TIMEOUT_MS ?? 20000);
  if (!Number.isFinite(ageHours) || ageHours < 1 || ageHours > 168
    || !Number.isFinite(timeoutMs) || timeoutMs < 100 || timeoutMs > 60000) throw new Error('Invalid collector configuration');
  const secrets = Object.entries(process.env).filter(([key, value]) => /PASSWORD|TOKEN|SECRET|API_KEY/.test(key) && value).map(([, value]) => value!);
  const cooldownPath = path.resolve(__dirname, '../.collector-cooldown.json');
  let notBefore = 0;
  try { notBefore = JSON.parse(await readFile(cooldownPath, 'utf8')).notBefore; }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  if (!Number.isFinite(notBefore) || notBefore < 0) throw new Error('Invalid cooldown state');
  const stamp = new Date().toISOString().replaceAll(':', '-');
  const outputPath = path.resolve(__dirname, `../docs/evidence/source-diagnostic-${stamp}-${randomUUID().slice(0, 8)}.json`);
  const log: Record<string, any> = { started_at_utc: new Date().toISOString(), mode: 'diagnostic_only_no_publication',
    endpoint: ENDPOINT, freshness_policy_unchanged: true, fresh_data_demo_complete: false, requests: [] };
  const save = async () => {
    await mkdir(path.dirname(outputPath), { recursive: true });
    await writeFile(outputPath, JSON.stringify(log, null, 2) + '\n', 'utf8');
  };
  try {
    await client.connect();
    assert.equal((await client.query('SELECT current_database() AS name')).rows[0].name, 'listenbrainz_project');
    await client.query('SELECT pg_advisory_lock(71204722)');
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    log.database_before = await signatures(client);
    const original = await client.query(`SELECT run_id,status,outcome,started_at,finished_at,http_status,
      encode(response_sha256,'hex') AS response_sha256,response_payload,snapshot_id FROM collection_runs WHERE run_id=16`);
    if (!original.rows[0]) throw new Error('Run 16 not found; stopping before HTTP requests');
    log.original_run_16 = original.rows[0];
    log.original_run_16_summary = summarize(original.rows[0].response_payload);
    if (process.argv.includes('--inspect-only')) {
      console.log(JSON.stringify({ run_16: { ...original.rows[0], response_payload: undefined }, summary: log.original_run_16_summary }, null, 2));
      await client.query('COMMIT');
      return;
    }
    const last = await client.query('SELECT max(coalesce(finished_at,started_at)) AS last_at FROM collection_runs');
    if (last.rows[0].last_at) notBefore = Math.max(notBefore, last.rows[0].last_at.getTime() + 1100);
    await save();

    async function diagnostic(label: string, url: string, noCache: boolean) {
      const wait = notBefore - Date.now();
      if (wait > 30_000) throw new Error('Server cooldown exceeds 30 seconds; do not retry before its expiry');
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      const record: Record<string, any> = { label, url, method: 'GET',
        request_headers: { accept: 'application/json', ...(noCache ? { 'cache-control': 'no-cache' } : {}) },
        configured_user_agent_unchanged: true,
        request_started_at_utc: new Date().toISOString() };
      log.requests.push(record); await save();
      const response = await requestOnce(agent, timeoutMs, (async (_input, init) => {
        const headers = new Headers(init?.headers);
        if (noCache) headers.set('Cache-Control', 'no-cache');
        const result = await fetch(url, { ...init, headers });
        record.headers_received_at_utc = new Date().toISOString();
        record.response_headers = Object.fromEntries(cacheHeaders.map((key) => [key, result.headers.get(key)]));
        return result;
      }) as typeof fetch);
      record.response_completed_at_utc = new Date().toISOString();
      record.http_status = response.status; record.error_code = response.error;
      record.retry_after_seconds = response.retryAfterSeconds;
      notBefore = Date.now() + response.retryAfterSeconds * 1000;
      const stored = evidence(response.text, secrets);
      record.sanitized_response = stored.value;
      record.raw_body_sha256 = createHash('sha256').update(response.text).digest('hex');
      record.raw_body_bytes = Buffer.byteLength(response.text, 'utf8');
      record.jsonb_sha256 = (await client.query(`SELECT encode(sha256(convert_to($1::jsonb::text,'UTF8')),'hex') AS hash`,
        [JSON.stringify(stored.value)])).rows[0].hash;
      if (url === ENDPOINT && response.status === 200 && stored.parsed) {
        record.summary = summarize(stored.value);
        try {
          const report = validateResponse(stored.value, Date.now());
          record.classification = classify(report, Date.now(), ageHours);
        } catch { record.classification = 'invalid_response'; }
      }
      await writeFile(`${cooldownPath}.tmp`, JSON.stringify({ notBefore }), 'utf8');
      await rename(`${cooldownPath}.tmp`, cooldownPath);
      await save();
      console.log(JSON.stringify({ ...record, sanitized_response: undefined }, null, 2));
    }
    await diagnostic('approved_request_repeat', ENDPOINT, false);
    await diagnostic('revalidation_requested', ENDPOINT, true);
    await diagnostic('official_service_status', 'https://api.listenbrainz.org/1/status/service-status', false);
    const [normal, noCache] = log.requests;
    log.comparison = { normal_equals_no_cache_jsonb: normal.jsonb_sha256 === noCache.jsonb_sha256,
      normal_equals_no_cache_bytes: normal.raw_body_sha256 === noCache.raw_body_sha256,
      normal_equals_run_16_jsonb: normal.jsonb_sha256 === log.original_run_16.response_sha256,
      no_cache_equals_run_16_jsonb: noCache.jsonb_sha256 === log.original_run_16.response_sha256,
      no_cache_does_not_guarantee_revalidation: true };
    log.database_after = await signatures(client);
    assert.deepEqual(log.database_after, log.database_before);
    await client.query('COMMIT');
    // A new read-only statement also observes changes committed during the requests.
    log.database_after_committed_view = await signatures(client);
    assert.deepEqual(log.database_after_committed_view, log.database_before);
    log.original_rows_unchanged = true;
    log.finished_at_utc = new Date().toISOString();
    await save();
    console.log(JSON.stringify({ evidence_file: outputPath, comparison: log.comparison,
      original_run_16_summary: log.original_run_16_summary, database_before: log.database_before,
      database_after: log.database_after, original_rows_unchanged: true }, null, 2));
  } catch {
    await client.query('ROLLBACK').catch(() => undefined);
    log.error = 'Diagnostic stopped; inspect saved partial evidence. No database writes were performed.';
    await save();
    throw new Error(`Diagnostic stopped. Partial evidence: ${outputPath}`);
  } finally {
    await client.query('SELECT pg_advisory_unlock(71204722)').catch(() => undefined);
    await client.end();
  }
}
function summarize(value: any) {
  const p = value?.payload;
  const time = (value: unknown) => typeof value === 'number' && Number.isFinite(value)
    ? new Date(value * 1000).toISOString() : null;
  return { range: p?.range ?? null, count: p?.count ?? null, offset: p?.offset ?? null,
    total_artist_count: p?.total_artist_count ?? null, from_ts: p?.from_ts ?? null,
    to_ts: p?.to_ts ?? null, last_updated: p?.last_updated ?? null,
    from_utc: time(p?.from_ts), to_utc: time(p?.to_ts), updated_utc: time(p?.last_updated),
    entry_count: Array.isArray(p?.artists) ? p.artists.length : null,
    first_five_artists: Array.isArray(p?.artists) ? p.artists.slice(0, 5) : [] };
}
main().catch((error: unknown) => { console.error(error instanceof Error ? error.message : 'Diagnostic failed'); process.exitCode = 1; });
