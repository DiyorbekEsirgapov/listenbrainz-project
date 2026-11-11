import 'dotenv/config';
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { Client } from 'pg';
import { inspectSchema } from './inspect-schema';

// Hash existing row values without logging payloads or creating database backups in Git.
async function existingDataSignature(client: Client): Promise<string> {
  const signatures = [];
  for (const [table, key, projection] of [
    ['artists', 'artist_mbid', '*'],
    ['snapshots', 'snapshot_id', '*'],
    ['artist_observations', 'observation_id', '*'],
    ['collection_runs', 'run_id', 'run_id, source, scope, report_type, started_at, finished_at, status, snapshot_id, error_code'],
  ]) {
    const result = await client.query(`SELECT count(*)::text AS count,
      md5(coalesce(string_agg(md5(to_jsonb(r)::text), '' ORDER BY ${key}), '')) AS fingerprint
      FROM (SELECT ${projection} FROM ${table}) r`);
    signatures.push(result.rows[0]);
  }
  return JSON.stringify(signatures);
}

async function main(): Promise<void> {
  for (const key of ['PGHOST', 'PGPORT', 'PGDATABASE', 'PGUSER', 'PGPASSWORD']) {
    if (!process.env[key]) throw new Error(`Missing setting: ${key}`);
  }
  const directory = path.resolve(__dirname, '..', 'migrations');
  const files = (await readdir(directory)).filter((file) => /^\d{3}_[a-z0-9_]+\.sql$/.test(file)).sort();
  if (files.length === 0) throw new Error('No migrations found');
  if (new Set(files.map((file) => file.slice(0, 3))).size !== files.length) {
    throw new Error('Duplicate migration version');
  }
  const client = new Client({ connectionTimeoutMillis: 5000 });
  try {
    await client.connect();
    await client.query('BEGIN');
    // A transaction-scoped advisory lock serializes concurrent migration commands.
    await client.query('SELECT pg_advisory_xact_lock(71204721)');
    const result = await client.query<{ name: string }>('SELECT current_database() AS name');
    if (result.rows[0]?.name !== 'listenbrainz_project') throw new Error('Unexpected database');
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version text PRIMARY KEY,
      checksum text NOT NULL CHECK (checksum ~ '^[0-9a-f]{64}$'),
      applied_at timestamptz NOT NULL DEFAULT clock_timestamp()
    )`);
    const applied = await client.query<{ version: string; checksum: string }>(
      'SELECT version, checksum FROM schema_migrations ORDER BY version',
    );
    for (const row of applied.rows) {
      if (!files.includes(row.version)) throw new Error('Applied migration is missing locally');
    }
    const messages: string[] = [];
    const upgrading002 = files.includes('002_collection_rules.sql')
      && !applied.rows.some((row) => row.version === '002_collection_rules.sql')
      && applied.rows.some((row) => row.version === '001_initial_schema.sql');
    let before: string | undefined;
    if (upgrading002) {
      await client.query('LOCK TABLE artists, snapshots, artist_observations, collection_runs IN ACCESS EXCLUSIVE MODE');
      const inspection = await inspectSchema(client);
      console.log('Preflight:', JSON.stringify(inspection));
      if (inspection.identityConflicts.length || inspection.invalidPublishedMetadata.length) {
        throw new Error('Preflight blocked');
      }
      before = await existingDataSignature(client);
    }
    for (const file of files) {
      const sql = await readFile(path.join(directory, file), 'utf8');
      const checksum = createHash('sha256').update(sql.replace(/\r\n/g, '\n')).digest('hex');
      const previous = applied.rows.find((row) => row.version === file);
      if (previous) {
        if (previous.checksum !== checksum) throw new Error(`Applied migration changed: ${file}`);
        messages.push(`Already applied: ${file}`);
        continue;
      }
      if (applied.rows.some((row) => row.version > file)) throw new Error('Out-of-order migration');
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (version, checksum) VALUES ($1, $2)', [file, checksum]);
      messages.push(`Applied: ${file}`);
    }
    if (before !== undefined) {
      if (before !== await existingDataSignature(client)) throw new Error('Existing data changed');
      messages.push('Existing rows preserved: all original column values match the pre-migration fingerprints.');
    }
    await client.query('COMMIT');
    messages.forEach((message) => console.log(message));
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

main().catch((error: unknown) => {
  // PostgreSQL error details can contain row values; do not print them.
  const code = (error as { code?: string })?.code;
  console.error(`Migration failed; changes rolled back.${code && /^[A-Z0-9]{5}$/.test(code) ? ` SQLSTATE: ${code}.` : ''} Check configuration and migration history.`);
  process.exitCode = 1;
});
