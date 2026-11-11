import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { Client } from 'pg';
import { validateResponse, classify, weekStart, ENDPOINT } from '../collector/validate';
import { userAgent, requestOnce, retryDelay, HttpResult } from '../collector/http';
import { evidence } from '../collector/evidence';
import { collectOnce, defaultDependencies, Dependencies, latestSnapshot } from '../collector/store';

const now = Date.now();
const monday = weekStart(now);
const mbid = '11111111-1111-4111-8111-111111111111';
function report(updated = Math.floor(now / 1000) - 60) {
  return { payload: { range: 'this_week', offset: 0, count: 3, total_artist_count: 3,
    from_ts: monday, to_ts: monday + 7 * 86400, last_updated: updated,
    artists: [
      { artist_name: 'Same name', artist_mbid: mbid, listen_count: 10 },
      { artist_name: 'Same name', artist_mbid: null as string | null, listen_count: 10 },
      { artist_name: 'Other', artist_mbid: mbid, listen_count: 1 },
    ] } };
}
test('valid source response retains missing IDs, names, positions and duplicate-ID warning', () => {
  const parsed = validateResponse(report(), now);
  assert.equal(parsed.entries[1].mbid, null);
  assert.equal(parsed.entries[1].position, 2);
  assert.equal(parsed.entries[0].name, parsed.entries[1].name);
  assert.deepEqual(parsed.duplicateMbids, [mbid]);
  assert.equal(classify(parsed, now, 48), 'fresh');
  const missing = report(); missing.payload.artists[0].artist_mbid = '';
  delete (missing.payload.artists[2] as { artist_mbid?: string | null }).artist_mbid;
  assert.equal(validateResponse(missing, now).entries[0].mbid, null);
  assert.equal(validateResponse(missing, now).entries[2].mbid, null);
});
test('validation rejects malformed structures, names, counts, IDs and timestamps', () => {
  const cases: unknown[] = [null, [], {}, { payload: {} }];
  const mutate = (fn: (value: any) => void) => { const value = report(); fn(value); cases.push(value); };
  mutate((v) => { v.payload.artists = {}; });
  mutate((v) => { v.payload.count = 99; });
  mutate((v) => { v.payload.total_artist_count = 1; });
  mutate((v) => { v.payload.artists[0].artist_name = '  '; });
  mutate((v) => { v.payload.artists[0].artist_name = 'bad\u0000name'; });
  mutate((v) => { v.payload.artists[0].listen_count = -1; });
  mutate((v) => { v.payload.artists[0].listen_count = Number.MAX_SAFE_INTEGER + 1; });
  mutate((v) => { v.payload.artists[0].artist_mbid = 'bad-id'; });
  mutate((v) => { v.payload.from_ts = null; });
  mutate((v) => { v.payload.to_ts = v.payload.from_ts; });
  mutate((v) => { v.payload.last_updated = Math.floor(now / 1000) + 3600; });
  mutate((v) => { v.payload.offset = 10; });
  mutate((v) => { v.payload.range = 'week'; });
  for (const value of cases) assert.throws(() => validateResponse(value, now));
});
test('freshness policy separates old period, old update, and current report boundaries', () => {
  const fixedNow = Date.UTC(2026, 10, 12, 12);
  const value = report();
  value.payload.from_ts = weekStart(fixedNow);
  value.payload.to_ts = value.payload.from_ts + 7 * 86400;
  value.payload.last_updated = fixedNow / 1000 - 3600;
  assert.equal(classify(validateResponse(value, fixedNow), fixedNow, 48), 'fresh');
  value.payload.last_updated = fixedNow / 1000 - 49 * 3600;
  assert.equal(classify(validateResponse(value, fixedNow), fixedNow, 48), 'stale_response');
  value.payload.from_ts -= 7 * 86400; value.payload.to_ts -= 7 * 86400;
  assert.equal(classify(validateResponse(value, fixedNow), fixedNow, 48), 'previous_period');
});
test('User-Agent rejects placeholders, credentials and header injection', () => {
  for (const value of [undefined, 'replace_with_your_real_contact', 'me@example.com', 'bad\r\nHeader:bad', 'https://u:p@github.com/user']) {
    assert.throws(() => userAgent(value));
  }
  assert.match(userAgent('https://github.com/DiyorbekEsirgapov'), /^ListenBrainzUniversityProject\/0.2.0/);
});
test('evidence redacts credential fields and retains malformed-response text in JSON', () => {
  assert.deepEqual(evidence('{"token":"fake","value":"localpassword"}', ['localpassword']).value,
    { token: '[REDACTED]', value: '[REDACTED]' });
  const invalid = evidence('<html>unavailable</html>');
  assert.equal(invalid.parsed, false);
  assert.match(JSON.stringify(invalid.value), /unavailable/);
});
test('rate-limit parser respects Retry-After and exhausted-window headers', () => {
  assert.equal(retryDelay(new Headers({ 'retry-after': '30' }), now), 30);
  assert.equal(retryDelay(new Headers({ 'x-ratelimit-remaining': '0', 'x-ratelimit-reset-in': '45' }), now), 45);
  assert.equal(retryDelay(new Headers({ 'retry-after': new Date(now + 60_000).toUTCString() }), now), 60);
});
test('HTTP request identifies itself and handles rate limits, server errors and timeout errors', async () => {
  const response = await requestOnce('Test/1 (contact)', 100, (async (url, init) => {
    assert.equal(url, ENDPOINT);
    assert.equal(new Headers(init?.headers).get('User-Agent'), 'Test/1 (contact)');
    assert.equal(new Headers(init?.headers).get('Authorization'), null);
    assert.equal(init?.redirect, 'error');
    return new Response('busy', { status: 429, headers: { 'retry-after': '20' } });
  }) as typeof fetch);
  assert.equal(response.error, 'RATE_LIMITED'); assert.equal(response.retryAfterSeconds, 20);
  assert.equal((await requestOnce('Test', 100, (async () => new Response('down', { status: 503 })) as typeof fetch)).error, 'HTTP_503');
  assert.equal((await requestOnce('Test', 100, (async () => { throw new DOMException('fixture', 'TimeoutError'); }) as typeof fetch)).error, 'REQUEST_TIMEOUT');
});
test('HTTP response size is bounded', async () => {
  const result = await requestOnce('Test', 100, (async () => new Response('x'.repeat(2 * 1024 * 1024 + 1))) as typeof fetch);
  assert.equal(result.error, 'RESPONSE_TOO_LARGE');
});
test('request timeout signal aborts a slow transport', async () => {
  const result = await requestOnce('Test', 10, (async (_url, init) => new Promise<Response>((resolve, reject) => {
    const timer = setTimeout(() => resolve(new Response('{}')), 500);
    init?.signal?.addEventListener('abort', () => { clearTimeout(timer); reject(init.signal!.reason); }, { once: true });
  })) as typeof fetch);
  assert.equal(result.error, 'REQUEST_TIMEOUT');
});
test('transport diagnostics expose a safe error code rather than raw exception details', async () => {
  const result = await requestOnce('Test', 100, (async () => {
    throw new TypeError('sensitive fixture details', { cause: { code: 'ECONNRESET' } });
  }) as typeof fetch);
  assert.equal(result.error, 'NETWORK_ECONNRESET');
  assert.doesNotMatch(JSON.stringify(result), /sensitive fixture/);
});

test('isolated PostgreSQL collector persistence and outcomes', async (t) => {
  const client = new Client({ connectionTimeoutMillis: 5000 });
  const schema = `collector_test_${randomUUID().replaceAll('-', '')}`;
  let created = false;
  const settings = { agent: 'Fixture/1 (not sent)', timeoutMs: 100, maxAgeHours: 48, secrets: [] };
  let response: HttpResult = { status: 200, text: JSON.stringify(report()), error: null, retryAfterSeconds: 2 };
  let cooldown = 0;
  const deps: Dependencies = { ...defaultDependencies, now: () => now, request: async () => response,
    sleep: async () => undefined, loadCooldown: async () => cooldown, saveCooldown: async () => undefined };
  async function count(table: string) { return (await client.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n; }
  async function publicCounts() {
    return (await client.query(`SELECT (SELECT count(*) FROM public.snapshots) AS snapshots,
      (SELECT count(*) FROM public.artists) AS artists,(SELECT count(*) FROM public.artist_observations) AS observations,
      (SELECT count(*) FROM public.collection_runs) AS runs`)).rows[0];
  }
  await client.connect();
  let genuineBefore: unknown;
  try {
    assert.equal((await client.query('SELECT current_database() AS name')).rows[0].name, 'listenbrainz_project');
    genuineBefore = await publicCounts();
    await client.query(`CREATE SCHEMA ${schema}`); created = true;
    await client.query(`SET search_path TO ${schema}, public`);
    await client.query('BEGIN');
    for (const file of ['001_initial_schema.sql', '002_collection_rules.sql']) {
      await client.query(await readFile(path.resolve(__dirname, '../../migrations', file), 'utf8'));
    }
    await client.query('COMMIT');
    await t.test('new snapshot retains all positions and unresolved/duplicate MBIDs', async () => {
      const result = await collectOnce(client, settings, deps);
      assert.equal(result.outcome, 'new_snapshot');
      assert.equal(await count('snapshots'), 1); assert.equal(await count('artist_observations'), 3);
      assert.equal(await count('artists'), 1);
      assert.deepEqual('duplicate_mbids' in result ? result.duplicate_mbids : null, [mbid]);
      const latest = await latestSnapshot(client);
      assert.equal(latest?.entry_count, 3);
      assert.equal(latest?.first_five_artists[1].artist_mbid, null);
    });
    await t.test('repeat logs another run without another snapshot or observations', async () => {
      // Changed JSON serialization must not change PostgreSQL's canonical JSONB comparison.
      response.text = JSON.stringify({ payload: Object.fromEntries(Object.entries(report().payload).reverse()) });
      assert.equal((await collectOnce(client, settings, deps)).outcome, 'repeated_snapshot');
      assert.equal(await count('snapshots'), 1); assert.equal(await count('artist_observations'), 3);
      assert.equal(await count('collection_runs'), 2);
    });
    await t.test('revision evidence survives separately and published values do not change', async () => {
      const value = report(); value.payload.artists[0].listen_count = 11;
      response.text = JSON.stringify(value);
      assert.equal((await collectOnce(client, settings, deps)).outcome, 'revision_detected');
      assert.equal(await count('snapshots'), 1);
      const original = await client.query('SELECT payload FROM snapshots');
      assert.equal(original.rows[0].payload.payload.artists[0].listen_count, 10);
      const revision = await client.query(`SELECT response_payload FROM collection_runs WHERE outcome='revision_detected'`);
      assert.equal(revision.rows[0].response_payload.payload.artists[0].listen_count, 11);
    });
    await t.test('genuinely newer source timestamp retains unchanged artists in new observations', async () => {
      response.text = JSON.stringify(report(Math.floor(now / 1000) - 30));
      assert.equal((await collectOnce(client, settings, deps)).outcome, 'new_snapshot');
      assert.equal(await count('snapshots'), 2); assert.equal(await count('artist_observations'), 6);
    });
    await t.test('source timestamp regression is diagnostic rather than a new publication', async () => {
      response.text = JSON.stringify(report(Math.floor(now / 1000) - 45));
      assert.equal((await collectOnce(client, settings, deps)).outcome, 'stale_response');
      assert.equal(await count('snapshots'), 2);
    });
    await t.test('previous period is retained without an invented snapshot', async () => {
      const previous = report(); previous.payload.from_ts -= 7 * 86400; previous.payload.to_ts -= 7 * 86400;
      response.text = JSON.stringify(previous);
      assert.equal((await collectOnce(client, settings, deps)).outcome, 'previous_period');
      assert.equal(await count('snapshots'), 2);
    });
    await t.test('malformed data and non-JSON evidence are retained as failed attempts', async () => {
      const value = report(); value.payload.artists[0].listen_count = -1;
      response.text = JSON.stringify(value);
      assert.equal((await collectOnce(client, settings, deps)).outcome, 'invalid_response');
      value.payload.artists[0].listen_count = 1; value.payload.artists[0].artist_name = 'bad\u0000name';
      response.text = JSON.stringify(value);
      assert.equal((await collectOnce(client, settings, deps)).outcome, 'invalid_response');
      response.text = '<html>fixture error</html>';
      assert.equal((await collectOnce(client, settings, deps)).outcome, 'invalid_response');
      const row = await client.query(`SELECT response_payload FROM collection_runs ORDER BY run_id DESC LIMIT 1`);
      assert.match(row.rows[0].response_payload.diagnostic.body_text, /fixture error/);
    });
    await t.test('429 and timeouts are recorded with nullable HTTP status', async () => {
      response = { status: 429, text: '{"error":"rate limited"}', error: 'RATE_LIMITED', retryAfterSeconds: 60 };
      assert.equal((await collectOnce(client, settings, deps)).outcome, 'request_failed');
      response = { status: null, text: '', error: 'REQUEST_TIMEOUT', retryAfterSeconds: 2 };
      assert.equal((await collectOnce(client, settings, deps)).outcome, 'request_failed');
    });
    await t.test('server cooldown defers a call without touching the network', async () => {
      cooldown = now + 60_000;
      const result = await collectOnce(client, settings, { ...deps, request: async () => { throw new Error('Must not fetch'); } });
      assert.equal('error_code' in result ? result.error_code : null, 'RATE_LIMIT_COOLDOWN'); cooldown = 0;
    });
    await t.test('failed observation insert rolls back snapshot, artists and observations together', async () => {
      await client.query(`CREATE FUNCTION fixture_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
        IF NEW.listen_count=9999 THEN RAISE EXCEPTION 'fixture'; END IF; RETURN NEW; END $$`);
      await client.query(`CREATE TRIGGER fixture_failure BEFORE INSERT ON artist_observations
        FOR EACH ROW EXECUTE FUNCTION fixture_failure()`);
      const value = report(Math.floor(now / 1000) - 10); value.payload.artists[2].listen_count = 9999;
      response = { status: 200, text: JSON.stringify(value), error: null, retryAfterSeconds: 2 };
      const result = await collectOnce(client, settings, deps);
      assert.equal('error_code' in result ? result.error_code : null, 'PERSISTENCE_FAILED');
      assert.equal(await count('snapshots'), 2); assert.equal(await count('artist_observations'), 6);
      assert.equal(await count('artists'), 1);
    });
    await t.test('concurrent collectors publish once and record both attempts', async () => {
      const other = new Client({ connectionTimeoutMillis: 5000 });
      await other.connect();
      try {
        await other.query(`SET search_path TO ${schema}, public`);
        response = { status: 200, text: JSON.stringify(report(Math.floor(now / 1000) - 5)), error: null, retryAfterSeconds: 2 };
        const results = await Promise.all([collectOnce(client, settings, deps), collectOnce(other, settings, deps)]);
        assert.deepEqual(results.map((item) => item.outcome).sort(), ['new_snapshot', 'repeated_snapshot']);
        assert.equal(await count('snapshots'), 3); assert.equal(await count('artist_observations'), 9);
      } finally { await other.end(); }
    });
  } finally {
    await client.query('ROLLBACK').catch(() => undefined);
    await client.query('SET search_path TO public');
    // Only the exact randomly generated fixture schema created above is eligible for cleanup.
    if (created && /^collector_test_[0-9a-f]{32}$/.test(schema)) await client.query(`DROP SCHEMA ${schema} CASCADE`);
    if (genuineBefore) assert.deepEqual(await publicCounts(), genuineBefore, 'Genuine row counts unchanged');
    await client.end();
  }
});
