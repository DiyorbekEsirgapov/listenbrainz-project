# Checkpoint 1: schema, manual collector, and source evidence

Submission preparation date: **12 November 2026, Asia/Tashkent (UTC+05:00)**.

**The fresh-data demonstration is not complete.** The live approved endpoint
returned October statistics collected in November. HTTP connectivity and
diagnostic response retention are demonstrated; a fresh live published snapshot
is not. No dashboard or machine-learning models are included.

## Implemented functionality and stakeholder value

| Functionality | Value to stakeholders |
| --- | --- |
| Node.js/TypeScript project, locked dependencies, and PostgreSQL connection check | The student and supervisor can reproduce the environment and inspect types and connection behaviour. |
| Versioned migrations 001/002 with checksums, transactions, preflight checks, and migration history | Schema changes are reviewable and repeatable without resetting genuine data. |
| Artists, snapshots, artist observations, and collection runs | Artist identity is separated from names; source reports are separated from collection attempts. |
| Six-field snapshot identity, PostgreSQL JSONB hashes, immutable snapshot rows, and separate revision evidence | Future analysis can distinguish repeated fetches from changed responses without overwriting historical reports. |
| Manual sitewide top-100 artist collector | A small, inspectable ingestion path can supply a future dashboard while retaining missing MBIDs, list positions, and unchanged artists in new source updates. |
| Validation, explicit freshness/period policy, failure logging, timeouts, and rate-limit cooldowns | Users are protected from treating an old HTTP-200 report as current data; failures remain visible. |
| Isolated database tests, stored previous-period evidence, and controlled source diagnostics | The supervisor can assess persistence and integrity independently of upstream statistics availability. |

Source endpoint (unchanged):

```text
https://api.listenbrainz.org/1/stats/sitewide/artists?count=100&offset=0&range=this_week
```

The source context is `listenbrainz` / `sitewide` /
`artists:this_week:count=100:offset=0`. Source `from_ts` and `to_ts` are reporting
boundaries, not an exact latest included event timestamp. Source update time
and collection timestamps are stored separately.

## Written approval reference and scope

The written approval reference available in the supplied conversation is the
student's initial instruction: **“Help me set up my approved university
ListenBrainz project.”** Later written instructions supplied the approved
collection rules and the exact public endpoint above.

This is a reference to the student's stated approval, not independent proof of
university approval. No university approval letter/file, approver name,
approval date, reference number, or formal assessment rubric was provided.
None is invented here. If the submission requires the original university
approval artifact, the student must attach the existing artifact separately.
The implemented scope follows the supplied instructions: schema and manual
collection only; no dashboard/models and no claim of a complete fresh-data demo.

## Exact setup and verification commands

Prerequisites: Git, GitHub CLI for private-repository authentication, Node.js 24
or newer with npm, and a running PostgreSQL 17 server on local port 5432.
Install missing prerequisites before running these commands. Use browser-based
GitHub login; never paste passwords/tokens into chat or source files.

### Fresh checkout and a new local database only

These setup commands are for a new environment. Do not rerun database creation
or overwrite `.env` on the existing project database.

```powershell
gh auth login --hostname github.com --git-protocol https --web
gh auth setup-git --hostname github.com
git clone https://github.com/DiyorbekEsirgapov/listenbrainz-project.git
Set-Location .\listenbrainz-project
npm.cmd ci
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\setup-db.ps1
```

The setup script prompts privately for the local `postgres` administrator
password, creates `listenbrainz_project` and the non-superuser application role
`listenbrainz_app`, and saves a generated application password to ignored `.env`.
It refuses to replace an existing `.env`, role, or database. It does not retain
the administrator password. If any already exists, inspect and configure the
existing environment rather than deleting it to make setup succeed.

For this project's maintainer, the configured contact is the public GitHub
profile URL below. On a new setup, add it once, or substitute another real
monitored contact if maintaining a separate installation:

```powershell
Add-Content -LiteralPath .env -Value 'LB_CONTACT=https://github.com/DiyorbekEsirgapov'
```

This contact is transmitted in the User-Agent. The public endpoint needs no
API token. Optional local settings are `LB_TIMEOUT_MS=20000` and
`LB_MAX_AGE_HOURS=48`; these are also the defaults. `.env.example` documents
configuration keys with placeholder credentials/contact. Keep real `.env`
files out of Git. Do not add a second conflicting contact to an existing file.

### Existing environment: apply/check without resetting data

Keep the existing `.env` and PostgreSQL data. From the repository root:

```powershell
npm.cmd ci
npm.cmd run db:migrate
npm.cmd run db:check
npm.cmd run check
npm.cmd run build
npm.cmd run test:collector
npm.cmd run db:verify
npm.cmd run db:inspect
```

`db:migrate` skips unchanged applied migrations; never edit an applied SQL file
or manually reset the database. The collector tests create and clean up only
their own randomly named schema. Schema checks use a separate schema inside a
rolled-back transaction. Neither test command deletes genuine records or
advances genuine identity sequences.

### Manual collection and retrieval

```powershell
# At most one live HTTP request; this is not a scheduler:
npm.cmd run collect:once

# Latest published snapshot, source/collection times, count, first five artists:
npm.cmd run snapshot:latest

# Existing project's stored run 16, including timestamps and first five artists;
# read-only database retrieval, with no HTTP request:
npm.cmd run source:diagnose -- --inspect-only
```

The last command targets run 16 in the original local database. A fresh database
does not automatically contain run 16. Do not import it as a fresh snapshot.
Reviewers can retrieve the repository's exported evidence without PostgreSQL
or any network request:

```powershell
node -e "const e=require('./docs/evidence/source-diagnostic-2026-11-11T23-02-30.267Z-c88c22d0.json');console.log(JSON.stringify({collection_started:e.original_run_16.started_at,collection_finished:e.original_run_16.finished_at,...e.original_run_16_summary},null,2));"
```

Optional **new** controlled diagnostics, only when deliberately requested:

```powershell
npm.cmd run source:diagnose
```

Without `--inspect-only`, that command makes one exact artist request, one
artist request adding `Cache-Control: no-cache`, and one official service-status
request. It saves a new evidence file, uses read-only database transactions,
and never calls the snapshot-publication path. It is not needed to view the
existing evidence. No new HTTP collection/diagnostic requests were made during
this submission preparation.

## Actual verification results

Re-run for this submission preparation; see the
[machine-readable verification record](../evidence/checkpoint-1-verification-2026-11-12.json).
The record was generated at **2026-11-11 23:17:52.746 UTC**, which is
**12 November 2026 04:17:52.746 Asia/Tashkent**. These are actual recorded times,
not an approval date.

| Command/check | Observed result |
| --- | --- |
| `npm.cmd run check` | Passed, exit 0. |
| `npm.cmd run build` | Passed, exit 0. |
| `npm.cmd run test:collector` | 22 tests passed, 0 failures. |
| `npm.cmd run db:verify` | 80 schema checks passed. |
| `npm.cmd run db:migrate` | Migrations 001 and 002 both reported already applied; no changes applied. |
| `npm.cmd run db:check` | Connected to `listenbrainz_project` as `listenbrainz_app`. |
| `npm.cmd run source:diagnose -- --inspect-only` | Retrieved stored run 16, source/collection timestamps and five artists. |
| Database payload vs repository evidence | Full run-16 payload and JSONB hash match the exported copy. |
| Existing data preservation | All four domain-table row fingerprints match the earlier source-diagnostic evidence. |

The test suite covers valid/invalid structures, names, counts, MBIDs and source
times; repeated fetches with reordered JSON; atomic publication and rollback;
revisions retained without changing published snapshots; new source updates
with unchanged artist values; period/freshness classification; failures,
timeouts and rate limits; and concurrent publication. Isolated test publication
is evidence of persistence behaviour, not a fresh live-data demonstration.

## Actual live results and retrieved previous-period response

Earlier genuine collection runs 13/14 failed before an HTTP response with a
connection reset. The student then reported hotspot connectivity recovery.
Stored run **16** is verified as HTTP **200**, lifecycle `succeeded`, outcome
`previous_period`, and `snapshot_id = NULL`. Here `succeeded` means processing
and classification completed; it does not mean fresh data was published.

| Stored field | Verified value |
| --- | --- |
| Source range | `this_week` |
| Source period start (`from_ts`) | 1792368000 = 2026-10-19 00:00:00 UTC |
| Source period end (`to_ts`) | 1792972800 = 2026-10-26 00:00:00 UTC |
| Source update (`last_updated`) | 1792810697 = 2026-10-24 02:58:17 UTC |
| Collection started | 2026-11-11 22:58:29.198 UTC = 12 November 03:58:29.198 local |
| Collection finished | 2026-11-11 22:58:30.698 UTC = 12 November 03:58:30.698 local |
| Stored artist entries | 100 |
| Source total artist count | 587,333 |

First five entries retrieved from PostgreSQL's `response_payload`, in source
list order (not competition rank):

| Position | Artist | Listen count |
| --- | --- | ---: |
| 1 | BTS | 508,450 |
| 2 | Agust D | 80,971 |
| 3 | Jung Kook | 41,615 |
| 4 | j‐hope | 33,313 |
| 5 | Jimin | 32,651 |

Their MBIDs and the complete 100-entry body are in the linked JSON evidence.
The live database contains **0 artists, 0 snapshots, 0 observations and 4
collection runs**. Previous-period artist data is intentionally retained in run
evidence, not inserted into published snapshot/observation tables.

## Stale-source limitation and diagnostic evidence

The unchanged policy uses the current UTC Monday-start week and a configurable
48-hour source-update limit. A previous reporting period takes precedence over
age classification. Older reports remain diagnostics. No freshness rule was
relaxed to make this submission appear complete.

The controlled diagnostic repeated the exact endpoint once and added `no-cache`
once. Both returned HTTP 200, 100 entries, the same October source timestamps,
and identical byte/JSONB hashes matching run 16. They completed at
**2026-11-11 23:02:31.976 UTC** and **23:02:34.113 UTC** respectively.
Headers allow five-minute shared caching but do not identify a cache hit.
The official service-status response reported multiweek statistics ages.
This supports delayed source statistics as an explanation, but does not prove
the root cause or that `no-cache` revalidated. No claim is made that the API
is globally down or that an HTTP cache alone explains the problem.

Evidence included in the repository:

- [Detailed diagnostic findings and official information links](../evidence/2026-11-12-source-diagnostic.md).
- [Full sanitized run-16 export, both artist responses, status response, headers, hashes and UTC times](../evidence/source-diagnostic-2026-11-11T23-02-30.267Z-c88c22d0.json).
- [Submission verification, retrieved timestamps/five artists, migration checksums and data-preservation fingerprints](../evidence/checkpoint-1-verification-2026-11-12.json).
- [Dated AI-use record](../ai-use/2026-11-12.md).

Required evidence is versioned under `docs/evidence/`; it is not available only
through ignored local response files. The original diagnostic JSON remains
unchanged. Its file SHA-256 is recorded in the submission verification JSON.
`.gitattributes` disables line-ending conversion for JSON evidence so these
file checksums remain reproducible across Windows and Unix checkouts.
Only the database credentials and operational cooldown state remain local.
The export is public sitewide statistics, not a database dump or credential file.

## AI assistance and verification

AI assistance produced and explained the initial project setup, schema
migrations, collector, diagnostics, tests and documentation. The assistance
record identifies the scope and actual command/live-request results. It does
not claim that the student independently wrote or has already mastered this work.

Verification combines executed TypeScript checks/build, 22 collector tests,
80 schema checks, database-to-export comparison, migration checksums, row
fingerprints and a staged-content secret scan before committing. Secret review
checks configured local secret values and recognized credential patterns; it is
not a guarantee against every possible secret format. `.env` remains ignored.

For a viva, the student should explain logical identity versus content hash,
source versus collection times, lifecycle versus outcome, transactions,
unresolved MBIDs, immutable snapshots and why an old HTTP-200 response cannot
complete the fresh-data demonstration. No assertion is made that this personal
review has already happened.

## Submission location

Repository: <https://github.com/DiyorbekEsirgapov/listenbrainz-project>

Branch: `main`. The final preparation commit is reported in the task handoff
and can be obtained with `git rev-parse HEAD`. The repository is private, so
reviewers need authorized GitHub access. No checkpoint tag is created or changed,
and Git history is not rewritten.
