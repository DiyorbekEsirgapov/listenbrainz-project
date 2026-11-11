import 'dotenv/config';
import { Client } from 'pg';

async function main(): Promise<void> {
  for (const name of ['PGHOST', 'PGPORT', 'PGDATABASE', 'PGUSER', 'PGPASSWORD']) {
    if (!process.env[name]) throw new Error(`Missing required setting: ${name}`);
  }
  const client = new Client({ connectionTimeoutMillis: 5000 });
  try {
    await client.connect();
    const result = await client.query<{ database: string; user: string }>(
      'SELECT current_database() AS database, current_user AS "user"',
    );
    const row = result.rows[0];
    if (row?.database !== 'listenbrainz_project') {
      throw new Error('Connected to an unexpected database');
    }
    console.log(`Database connection verified: ${row.database} (role: ${row.user})`);
  } finally {
    await client.end();
  }
}

main().catch(() => {
  // Keep server errors and connection strings out of logs; they may contain secrets.
  console.error('Database connection failed. Check local .env settings and PostgreSQL availability.');
  process.exitCode = 1;
});
