import 'dotenv/config';
import { readFile, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';
import { Client } from 'pg';
import { userAgent } from './collector/http';
import { collectOnce, defaultDependencies, latestSnapshot } from './collector/store';

function numberSetting(key: string, fallback: number, min: number, max: number): number {
  const value = Number(process.env[key] ?? fallback);
  if (!Number.isFinite(value) || value < min || value > max) throw new Error(`Invalid ${key}`);
  return value;
}
async function main() {
  for (const key of ['PGHOST', 'PGPORT', 'PGDATABASE', 'PGUSER', 'PGPASSWORD']) {
    if (!process.env[key]) throw new Error(`Missing ${key}`);
  }
  const mode = process.argv[2];
  if (!['collect', 'latest'].includes(mode)) throw new Error('Use collect or latest');
  const settings = mode === 'collect' ? {
    agent: userAgent(process.env.LB_CONTACT), timeoutMs: numberSetting('LB_TIMEOUT_MS', 20000, 100, 60000),
    maxAgeHours: numberSetting('LB_MAX_AGE_HOURS', 48, 1, 168),
    secrets: Object.entries(process.env).filter(([key, value]) => /PASSWORD|TOKEN|SECRET|API_KEY/.test(key) && value).map(([, value]) => value!),
  } : null;
  const client = new Client({ connectionTimeoutMillis: 5000 });
  try {
    await client.connect();
    const database = await client.query('SELECT current_database() AS name');
    if (database.rows[0].name !== 'listenbrainz_project') throw new Error('Unexpected database');
    const migrations = await client.query(`SELECT version FROM schema_migrations WHERE version='002_collection_rules.sql'`);
    if (migrations.rowCount !== 1) throw new Error('Apply migration 002 first');
    if (settings) {
      // Cooldown is operational state only. All response evidence is retained in PostgreSQL.
      const cooldownPath = path.resolve(__dirname, '../.collector-cooldown.json');
      const result = await collectOnce(client, settings, { ...defaultDependencies,
        loadCooldown: async () => {
          try {
            const state = JSON.parse(await readFile(cooldownPath, 'utf8'));
            if (!Number.isFinite(state.notBefore) || state.notBefore < 0) throw new Error('Invalid cooldown state');
            return state.notBefore;
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 0;
            throw new Error('Cannot read cooldown state');
          }
        },
        saveCooldown: async (notBefore) => {
          await writeFile(`${cooldownPath}.tmp`, JSON.stringify({ notBefore }), 'utf8');
          await rename(`${cooldownPath}.tmp`, cooldownPath);
        },
      });
      console.log(JSON.stringify(result, null, 2));
      if (['request_failed', 'invalid_response'].includes(result.outcome)) process.exitCode = 1;
    } else {
      const snapshot = await latestSnapshot(client);
      const lastRun = await client.query(`SELECT run_id,status,outcome,started_at,finished_at,http_status,error_code
        FROM collection_runs WHERE source='listenbrainz' AND scope='sitewide'
        AND report_type='artists:this_week:count=100:offset=0' ORDER BY run_id DESC LIMIT 1`);
      console.log(JSON.stringify({ latest_published_snapshot: snapshot, latest_collection_run: lastRun.rows[0] ?? null }, null, 2));
    }
  } finally { await client.end(); }
}
main().catch((error: unknown) => {
  const message = error instanceof Error && !('code' in error) ? error.message : 'Database operation failed';
  console.error(message); process.exitCode = 1;
});
