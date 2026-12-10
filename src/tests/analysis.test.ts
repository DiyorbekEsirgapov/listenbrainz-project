// SYNTHETIC fixtures only, in connection-local temporary tables. No real rows changed.
import 'dotenv/config';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from 'pg';
import { readFile } from 'node:fs/promises';
import { sections,csv } from '../analysis-export';

test('CSV escapes aggregate credited names, quotes and newlines',()=>{
  assert.equal(csv([{label:'Synthetic, "credit"\nline',n:2}]),
    '"label","n"\n"Synthetic, ""credit""\nline","2"\n');
});
test('SYNTHETIC SQL: deduplicated counts, collaborations, weights, exclusions, quiet hours and private separation',async()=>{
  const db=new Client({connectionTimeoutMillis:5000});
  await db.connect();
  try {
    await db.query(`CREATE TEMP TABLE pilots(pilot_id text, starts_at timestamptz,ends_at timestamptz);
      CREATE TEMP TABLE accounts(pilot_id text, account_id text,pseudonym text);
      CREATE TEMP TABLE events(event_id text,pilot_id text,account_id text,listened_at bigint,
        artist_mbids uuid[],mapped_artist_mbids uuid[],artist_credit text,ambiguity_flags text[]);`);
    const id='synthetic',mbid='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222';
    await db.query(`INSERT INTO pilots VALUES($1,'2026-01-01T00:00:00Z','2026-01-02T00:00:00Z');`,[id]);
    await db.query(`INSERT INTO accounts VALUES($1,'a','P01'),($1,'b','P02'),($1,'c','P03')`,[id]);
    await db.query(`INSERT INTO events VALUES
      ('1',$1,'a',1767225600,ARRAY[$2]::uuid[],ARRAY[$2]::uuid[],'Same name','{}'),
      ('2',$1,'a',1767225601,ARRAY[$2]::uuid[],ARRAY[$2]::uuid[],'Same name','{}'),
      ('3',$1,'a',1767229200,'{}','{}','Synthetic unresolved',ARRAY['flag']),
      ('4',$1,'b',1767311999,ARRAY[$2,$3]::uuid[],ARRAY[$3]::uuid[],'Same name','{}'),
      ('foreign','other','a',1767225600,ARRAY[$3]::uuid[],'{}','Excluded','{}')`,[id,mbid,other]);
    await db.query('BEGIN READ ONLY');
    const queries=sections((await readFile('analysis/sql/pilot-aggregates.sql','utf8')).replaceAll('pilot_private.','pg_temp.'));
    const results:Record<string,any[]>={};
    for(const [name,q] of queries) results[name]=(await db.query(q,[id])).rows;
    assert.equal(results.summary[0].unique_listens,4);
    assert.equal(results.summary[0].artist_entities,2);
    assert.equal(results.summary[0].missing_artist_ids,1);
    assert.equal(results.summary[0].mapped_listens,3);
    assert.equal(results.accounts[2].listens,0);
    assert.equal(results.hourly.length,24);
    assert.equal(results.hourly[0].listens,2);assert.equal(results.hourly[1].listens,1);
    assert.equal(results.hourly[23].listens,1);assert.equal(results.hourly[2].listens,0);
    const artist=results.artists.find(r=>r.artist_key===`mbid:${mbid}`);
    assert.equal(artist.listens,3);assert.equal(artist.without_largest,1);
    assert(Math.abs(artist.equal_account_share-5/6)<1e-12);
    assert.equal(artist.mapped_listens,2);
    assert.equal(results.artists.length,3); // two IDs plus separate unresolved credit
    assert(!JSON.stringify(results).includes('event_id'));
    await db.query('ROLLBACK');
  } finally {await db.end();}
});
