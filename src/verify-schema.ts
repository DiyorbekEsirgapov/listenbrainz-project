import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { Client } from 'pg';

async function main(): Promise<void> {
  const client = new Client({ connectionTimeoutMillis: 5000 });
  const schema = `verify_${randomUUID().replaceAll('-', '')}`;
  let checks = 0;
  const check = (condition: unknown, label: string) => { assert(condition, label); checks++; };
  const sql001 = await readFile(path.resolve(__dirname, '../migrations/001_initial_schema.sql'), 'utf8');
  const sql002 = await readFile(path.resolve(__dirname, '../migrations/002_collection_rules.sql'), 'utf8');
  try {
    await client.connect();
    const db = await client.query('SELECT current_database() AS name');
    assert.equal(db.rows[0].name, 'listenbrainz_project');
    await client.query('BEGIN');
    // All fixture DDL and rows live in a random schema and are rolled back together.
    await client.query(`CREATE SCHEMA ${schema}`);
    await client.query(`SET LOCAL search_path TO ${schema}, public`);
    await client.query(sql001);

    async function rejects(sql: string, values: unknown[], code: string): Promise<void> {
      await client.query('SAVEPOINT rejected_write');
      let actual: string | undefined;
      try { await client.query(sql, values); }
      catch (error) { actual = (error as { code?: string }).code; }
      await client.query('ROLLBACK TO SAVEPOINT rejected_write');
      await client.query('RELEASE SAVEPOINT rejected_write');
      assert.equal(actual, code, `Expected SQLSTATE ${code}`);
      checks++;
    }
    const mbid1 = randomUUID(), mbid2 = randomUUID();
    await client.query('INSERT INTO artists VALUES ($1, $3), ($2, $3)', [mbid1, mbid2, 'Same name']);
    const insertSnapshot = `INSERT INTO snapshots
      (source, scope, report_type, source_period_start, source_period_end, source_updated_at, payload, first_collected_at)
      VALUES ('listenbrainz', 'fixture', 'artists', $1, $2, $3, $4::jsonb, '2026-11-12Z')
      RETURNING snapshot_id, payload_sha256`;
    const period = ['2026-01-01Z', '2026-02-01Z', '2026-02-02Z'];
    const snapshot = await client.query(insertSnapshot, [...period, '{"a":1,"b":2}']);
    const id: string = snapshot.rows[0].snapshot_id;
    const hash: Buffer = snapshot.rows[0].payload_sha256;
    await client.query(`INSERT INTO artist_observations
      (snapshot_id,position,reported_artist_name,artist_mbid,listen_count) VALUES ($1,1,'Same name',$2,4)`, [id, mbid1]);
    await client.query(`INSERT INTO collection_runs
      (source,scope,report_type,status,snapshot_id,finished_at)
      VALUES ('listenbrainz','fixture','artists','succeeded',$1,clock_timestamp())`, [id]);
    await client.query(`INSERT INTO collection_runs
      (source,scope,report_type,status,finished_at,error_code)
      VALUES ('listenbrainz','fixture','artists','failed',clock_timestamp(),'TIMEOUT')`);
    await client.query(`INSERT INTO collection_runs (source,scope,report_type) VALUES ('listenbrainz','fixture','artists')`);

    await client.query('SAVEPOINT conflict_fixture');
    await client.query(insertSnapshot, [...period, '{"revision":true}']);
    await rejects(sql002, [], 'P0001');
    check((await client.query('SELECT count(*)::int AS n FROM snapshots')).rows[0].n === 2, 'Conflicting snapshots retained');
    await client.query('ROLLBACK TO SAVEPOINT conflict_fixture');
    await client.query('RELEASE SAVEPOINT conflict_fixture');
    await client.query('SAVEPOINT metadata_fixture');
    await client.query(insertSnapshot, [null, null, null, '{}']);
    await rejects(sql002, [], 'P0001');
    check((await client.query('SELECT count(*)::int AS n FROM snapshots')).rows[0].n === 2, 'Incomplete snapshot retained on refusal');
    await client.query('ROLLBACK TO SAVEPOINT metadata_fixture');
    await client.query('RELEASE SAVEPOINT metadata_fixture');

    const tables = ['artists', 'snapshots', 'artist_observations', 'collection_runs'];
    const before: Record<string, Record<string, unknown>[]> = {};
    for (const table of tables) before[table] = (await client.query(`SELECT * FROM ${table} ORDER BY 1`)).rows;
    await client.query(sql002);
    for (const table of tables) {
      const after = (await client.query(`SELECT * FROM ${table} ORDER BY 1`)).rows;
      const originalColumns = Object.keys(before[table][0]);
      assert.deepEqual(after.map((row) => Object.fromEntries(originalColumns.map((key) => [key, row[key]]))), before[table]);
      checks++;
    }
    const legacy = await client.query('SELECT status,outcome FROM collection_runs ORDER BY run_id');
    check(legacy.rows[0].outcome === 'legacy_unclassified' && legacy.rows[1].outcome === 'legacy_unclassified'
      && legacy.rows[2].outcome === null, 'Legacy lifecycle preserved without guessing outcomes');

    async function definition(namespace: string) {
      const result = await client.query(`SELECT t.relname AS table_name,c.conname AS name,
        pg_get_constraintdef(c.oid,true) AS definition FROM pg_constraint c
        JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace
        WHERE n.nspname=$1 AND t.relname=ANY($2::text[]) ORDER BY t.relname,c.conname`, [namespace, tables]);
      return result.rows.map((row) => ({ ...row,
        definition: row.definition.replaceAll(`${schema}.`, '').replaceAll('public.', ''),
      }));
    }
    assert.deepEqual(await definition('public'), await definition(schema)); checks++;
    const actualColumns = await client.query(`SELECT table_name,column_name,is_nullable,data_type
      FROM information_schema.columns WHERE table_schema='public' AND table_name=ANY($1::text[])
      ORDER BY table_name,ordinal_position`, [tables]);
    const testColumns = await client.query(`SELECT table_name,column_name,is_nullable,data_type
      FROM information_schema.columns WHERE table_schema=$1 AND table_name=ANY($2::text[])
      ORDER BY table_name,ordinal_position`, [schema, tables]);
    assert.deepEqual(actualColumns.rows, testColumns.rows); checks++;
    async function triggers(namespace: string) {
      const result = await client.query(`SELECT t.relname AS table_name,g.tgname AS trigger_name,
        g.tgenabled,p.proname,p.prosrc,pg_get_triggerdef(g.oid,true) AS definition
        FROM pg_trigger g JOIN pg_class t ON t.oid=g.tgrelid
        JOIN pg_namespace n ON n.oid=t.relnamespace JOIN pg_proc p ON p.oid=g.tgfoid
        WHERE n.nspname=$1 AND NOT g.tgisinternal AND t.relname=ANY($2::text[])
        ORDER BY t.relname,g.tgname`, [namespace, tables]);
      return result.rows.map((row) => ({ ...row,
        definition: row.definition.replaceAll(`${schema}.`, '').replaceAll('public.', ''),
      }));
    }
    assert.deepEqual(await triggers('public'), await triggers(schema)); checks++;
    for (const [file, sql] of [['001_initial_schema.sql', sql001], ['002_collection_rules.sql', sql002]]) {
      const history = await client.query('SELECT checksum FROM public.schema_migrations WHERE version=$1', [file]);
      check(history.rows[0]?.checksum === createHash('sha256').update(sql.replace(/\r\n/g, '\n')).digest('hex'), `Migration history: ${file}`);
    }

    await rejects(insertSnapshot, [...period, '{ "b": 2, "a": 1 }'], '23505');
    await rejects(insertSnapshot, [...period, '{"revision":true}'], '23505');
    const newer = await client.query(insertSnapshot, [period[0], period[1], '2026-02-03Z', '{"a":1,"b":2}']);
    check(newer.rows[0].payload_sha256.equals(hash), 'New timestamp accepts unchanged content');
    check((await client.query('SELECT first_collected_at > source_period_end AS outside FROM snapshots WHERE snapshot_id=$1', [id])).rows[0].outside,
      'Collection may be outside reporting period');
    await rejects(insertSnapshot, [period[0], period[0], period[2], '{}'], '23514');
    await rejects(insertSnapshot, [period[1], period[0], period[2], '{}'], '23514');
    for (let index = 0; index < 3; index++) {
      const missing: unknown[] = [...period]; missing[index] = null;
      await rejects(insertSnapshot, [...missing, '{}'], '23502');
    }
    await rejects('UPDATE snapshots SET payload=$2 WHERE snapshot_id=$1', [id, '{"changed":true}'], '55000');
    await rejects('UPDATE snapshots SET source_updated_at=clock_timestamp() WHERE snapshot_id=$1', [id], '55000');
    await rejects('DELETE FROM snapshots WHERE snapshot_id=$1', [newer.rows[0].snapshot_id], '55000');
    // A supplied hash still cannot bypass the original database hash generator.
    await client.query('SAVEPOINT hash_fixture');
    const generated = await client.query(`INSERT INTO snapshots
      (source,scope,report_type,source_period_start,source_period_end,source_updated_at,payload,payload_sha256)
      VALUES ('listenbrainz','hash-fixture','artists',$1,$2,$3,'{"a":1,"b":2}',decode(repeat('00',32),'hex'))
      RETURNING payload_sha256`, period);
    check(generated.rows[0].payload_sha256.equals(hash), 'Caller-supplied snapshot hash overwritten');
    await client.query('ROLLBACK TO SAVEPOINT hash_fixture');
    await client.query('RELEASE SAVEPOINT hash_fixture');

    const observationSql = `INSERT INTO artist_observations
      (snapshot_id,position,reported_artist_name,artist_mbid,listen_count) VALUES ($1,$2,$3,$4,$5)`;
    await client.query(observationSql, [id, 2, 'Same name', null, 0]);
    await client.query(observationSql, [id, 3, 'Same name', null, 2]);
    await client.query(observationSql, [id, 4, 'Same name', mbid2, 3]); checks += 3;
    await client.query(observationSql, [id, 5, 'Duplicate source entry', mbid1, 4]);
    const duplicates = await client.query(`SELECT artist_mbid FROM artist_observations WHERE snapshot_id=$1
      AND artist_mbid IS NOT NULL GROUP BY artist_mbid HAVING count(*)>1`, [id]);
    check(duplicates.rows.length === 1 && duplicates.rows[0].artist_mbid === mbid1, 'Duplicate MBID detected; source positions retained');
    await rejects(observationSql, [id, 2, 'Duplicate position', null, 1], '23505');
    await rejects(observationSql, [id, 6, 'Unknown identity', randomUUID(), 1], '23503');
    await rejects(observationSql, [-1, 6, 'Missing snapshot', null, 1], '23503');
    await rejects(observationSql, [id, 0, 'Bad position', null, 1], '23514');
    await rejects(observationSql, [id, 6, 'Bad count', null, -1], '23514');
    await rejects('INSERT INTO artists VALUES ($1,$2)', [mbid1, 'Another name'], '23505');
    await rejects('INSERT INTO artists VALUES ($1,$2)', [randomUUID(), ' '], '23514');

    const runSql = `INSERT INTO collection_runs
      (source,scope,report_type,status,outcome,snapshot_id,finished_at,error_code,response_payload,response_sha256,raw_response_path,http_status)
      VALUES ('listenbrainz',$1,'artists',$2,$3,$4,
        CASE WHEN $2='running' THEN NULL ELSE clock_timestamp() END,$5,$6::jsonb,$7,$8,$9) RETURNING run_id`;
    const values = (status: string, outcome: string | null, link: string | null,
      payload: string | null = null, error: string | null = null, responseHash: Buffer | null = null,
      rawPath: string | null = null, http: number | null = 200): unknown[] =>
      ['fixture', status, outcome, link, error, payload, responseHash, rawPath, http];
    const same = '{"a":1,"b":2}', revised = '{"a":1,"b":9}';
    for (const outcome of ['new_snapshot', 'repeated_snapshot']) {
      await client.query(runSql, values('succeeded', outcome, id, same)); checks++;
      await rejects(runSql, values('succeeded', outcome, null, same), '23514');
      await rejects(runSql, values('succeeded', outcome, id, revised), '23514');
      await rejects(runSql, values('succeeded', outcome, id), '23514');
    }
    const revision = await client.query(runSql, values('succeeded', 'revision_detected', id, revised)); checks++;
    await rejects(runSql, values('succeeded', 'revision_detected', id, same), '23514');
    await rejects(runSql, values('succeeded', 'revision_detected', null, revised), '23514');
    const otherHash = Buffer.alloc(32, 7);
    await rejects(runSql, values('succeeded', 'revision_detected', id, null, null, otherHash), '23514');
    await client.query(runSql, values('succeeded', 'revision_detected', id, null, null, otherHash, 'responses/fixture-revision.json')); checks++;
    for (const outcome of ['stale_response', 'previous_period']) {
      for (const link of [null, id]) { await client.query(runSql, values('succeeded', outcome, link)); checks++; }
    }
    for (const outcome of ['invalid_response', 'request_failed']) {
      await client.query(runSql, values('failed', outcome, null, null, 'DIAGNOSTIC', null, null, 503)); checks++;
      await rejects(runSql, values('failed', outcome, id, null, 'DIAGNOSTIC'), '23514');
      await rejects(runSql, values('failed', outcome, null), '23514');
      await rejects(runSql, values('succeeded', outcome, null), '23514');
    }
    await client.query(runSql, values('running', null, null, null, null, null, null, null)); checks++;
    await rejects(runSql, values('running', 'new_snapshot', null), '23514');
    await rejects(runSql, values('succeeded', null, null), '23514');
    await rejects(runSql, values('succeeded', 'unknown', null), '23514');
    await rejects(runSql, values('failed', 'stale_response', null, null, 'STALE'), '23514');
    await rejects(`INSERT INTO collection_runs
      (source,scope,report_type,status,outcome,started_at,finished_at,error_code)
      VALUES ('listenbrainz','fixture','artists','failed','request_failed','2026-02-02Z','2026-02-01Z','TIMEOUT')`, [], '23514');
    await rejects(runSql, values('succeeded', 'repeated_snapshot', '-1', same), '23503');
    const wrongScope = values('succeeded', 'repeated_snapshot', id, same); wrongScope[0] = 'other';
    await rejects(runSql, wrongScope, '23503');
    await rejects(runSql, values('succeeded', 'previous_period', null, null, null, Buffer.alloc(31)), '23514');
    for (const http of [99, 600]) await rejects(runSql, values('succeeded', 'previous_period', null, null, null, null, null, http), '23514');
    for (const rawPath of ['https://user:secret@example.com/r', 'responses/../secret', 'responses//a.json', 'responses/a.json?token=secret', 'C:\\secret.json']) {
      await rejects(runSql, values('succeeded', 'previous_period', null, null, null, null, rawPath), '23514');
    }
    const retained = await client.query(`SELECT s.payload AS published,r.response_payload AS revision,
      s.payload_sha256 <> r.response_sha256 AS hashes_differ FROM snapshots s
      JOIN collection_runs r ON r.snapshot_id=s.snapshot_id WHERE r.run_id=$1`, [revision.rows[0].run_id]);
    check(retained.rows[0].published.b === 2 && retained.rows[0].revision.b === 9 && retained.rows[0].hashes_differ,
      'Revision evidence retained without overwriting first payload');
    await client.query('ROLLBACK');
    console.log(`Schema verified: ${checks} checks passed. Isolated fixture schema and rows rolled back; genuine rows untouched.`);
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally { await client.end(); }
}

main().catch((error: unknown) => {
  console.error(error instanceof assert.AssertionError ? `Verification assertion failed: ${error.message}` : 'Schema verification failed; fixture transaction rolled back.');
  process.exitCode = 1;
});
