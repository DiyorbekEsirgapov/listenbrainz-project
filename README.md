# ListenBrainz university project

This repository contains the Node.js, TypeScript, and PostgreSQL foundation and
Checkpoint 1 database schema, aligned with the approved collection rules by
migration 002, plus a manual sitewide artist collector. No dashboard or
machine-learning models are implemented.

A separate, explicitly **non-assessed** 24-hour listener-group feasibility pilot
is documented in [the pilot methodology](docs/pilot/listener-group-methodology.md).
Its private storage and results never replace the sitewide assessed dataset.

Submission overview: [Checkpoint 1](docs/checkpoints/checkpoint-1.md), including
setup/retrieval commands, verified results and the incomplete fresh-data demo.

## Requirements

- Node.js 24 or newer and npm
- PostgreSQL 17
- Git; GitHub CLI is useful for managing the private remote

## Run locally

1. Run `npm.cmd ci` to install the exact dependency versions in `package-lock.json`.
2. Create a PostgreSQL login role called `listenbrainz_app` and a database called
   `listenbrainz_project` owned by that role (see below).
3. Copy `.env.example` to `.env` and set the local role password privately.
4. Run `npm.cmd run check` to check TypeScript types.
5. Run `npm.cmd run build` to compile TypeScript into `dist/`.
6. Run `npm.cmd run db:check` to verify a real database connection.
7. Run `npm.cmd run db:migrate` to apply pending schema migrations.
8. Run `npm.cmd run db:verify` to verify the tables and constraints.
9. Run `npm.cmd run db:inspect` for read-only row counts and data-quality findings.

On Windows PowerShell, `npm.cmd` explicitly selects npm's command launcher,
avoiding execution-policy issues with the `npm.ps1` launcher.

The connection check executes a read-only SQL query and confirms the database name.
It exits with a nonzero status if the connection fails or the database is incorrect.

## Create the local database

After the PostgreSQL installer finishes, you can run this from PowerShell in
the project folder:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\setup-db.ps1
```

The script prompts privately for the local `postgres` administrator password,
creates the application login and database, and writes a generated application
password to the ignored `.env` file. It refuses to overwrite an existing `.env`,
role, or database. The administrator password is not saved. After this succeeds,
run `npm.cmd run db:check`. The following is the manual alternative:

Open SQL Shell (psql) and connect to the local `postgres` database as the
`postgres` administrator. Enter its password in the password prompt, never in
a command or this README. Run these statements once:

```sql
CREATE ROLE listenbrainz_app LOGIN;
\password listenbrainz_app
CREATE DATABASE listenbrainz_project OWNER listenbrainz_app;
```

The `\password` command prompts privately for the new application's password.
Use that password in your local `.env`. The application role does not need
superuser privileges. If the role or database already exists, inspect it before
changing it instead of repeating the creation statements.

## Understanding the foundation for a viva

1. **Git** stores a local history of changes. A commit is a named snapshot.
   **GitHub** hosts a remote copy; private visibility limits access to authorized people.
2. **Node.js** executes JavaScript. **npm** installs libraries and runs the scripts
   declared in `package.json`. `package-lock.json` records exact dependency versions.
3. **TypeScript** checks types before execution. `tsc` compiles it to JavaScript;
   the connection-check command builds the code and then runs it with Node.js.
4. **PostgreSQL** is the database server. A database holds related data, and a
   login role identifies the application and controls its privileges.
5. **Environment variables** configure the connection without putting passwords
   into source code. `dotenv` reads the local `.env` file; `pg` connects to PostgreSQL.
6. The check uses `current_database()` and `current_user()` to show where it
   connected and under which role. No project tables are needed for this check.

## Checkpoint 1: approved database schema (001 + 002)

| Table | Purpose | Relationships |
| --- | --- | --- |
| `artists` | Resolved identities: an MBID (UUID) primary key and a nonempty name. Names are not unique. | One artist can appear in observations from many snapshots. |
| `snapshots` | A distinct source report, its JSON response, source metadata, and first collection time. | One snapshot has many observations and can be referenced by many collection attempts. |
| `artist_observations` | A reported artist name, positive row position, and nonnegative listen count within a snapshot. | Requires a snapshot; optionally references an artist MBID. |
| `collection_runs` | Each attempt, with lifecycle status, outcome, collection times, and diagnostic provenance. | Published/repeated/revised outcomes require a snapshot; diagnostic-only responses need not have one. |

A **primary key** uniquely identifies a row. A **foreign key** prevents a row
from referring to a nonexistent parent. A **constraint** is a database-enforced
rule; it protects data even if a future application has a bug. `NULL` means
missing or unknown, rather than an empty string or zero.

`artist_observations.artist_mbid` may be `NULL` for unresolved source rows.
Never invent an MBID or merge artists by name. When an MBID is known, insert
its `artists` row before referencing it. `reported_artist_name` preserves the
source spelling independently of the current artist name. Position identifies
a row within a snapshot; it is not an artist identifier and is not intended
for tied ranks. Two unresolved rows may have the same name.

Duplicate non-null MBIDs are detected by `npm.cmd run db:inspect`, grouped by
snapshot with their observation IDs. There is deliberately **no partial unique
index** on `(snapshot_id, artist_mbid)`: it would reject duplicate source rows
and prevent preserving the exact list positions. The collector flags these
duplicates in its output and preserves all positions rather than silently
merging them. The immutable source payload remains available for comparison.

### Source identity and time

`source`, `scope`, and `report_type` identify the report context. For example,
use a consistent source key such as `listenbrainz`, a scope such as
`user:alice` or `global`, and a report type such as `top_artists:month`.
These are generic storage examples. The implemented endpoint uses source
`listenbrainz`, scope `sitewide`, and report type
`artists:this_week:count=100:offset=0`, including pagination in the identity
context so a differently sized page cannot be mistaken for this report.

- `source_period_start` and `source_period_end` preserve the source's reporting
  boundaries. Both are required for published snapshots, and the end must be
  strictly later than the start. Do not substitute collection times.
- `source_updated_at` is the update time supplied by the source and is required
  for published snapshots. A response missing required metadata belongs in
  collection-run diagnostics, rather than a snapshot with invented timestamps.
- `snapshots.first_collected_at` records the first local collection of that
  distinct report. `collection_runs.started_at` and `finished_at` describe each
  individual attempt, including later duplicate fetches.

All time columns use `timestamptz`, which represents an instant independently
of the session's display timezone. Convert source Unix timestamps correctly
when collecting. Preserve the source's inclusive/exclusive
boundary meaning; this schema does not add a second or guess an unknown date.
The collector stores these values without changing the boundary seconds.
In particular, `to_ts` is a source reporting boundary, not an exact timestamp
of the latest included listen. Collection time need not fall inside the period.
Freshness and previous-period classification belong to the collector;
there is no database check based on the current clock.

### Duplicate protection and attempt history

PostgreSQL calculates `payload_sha256` from the `jsonb` response using a trigger
(a function run automatically before a write). Callers omit the hash column;
the trigger calculates it even if a caller supplies one. `jsonb` normalizes
object key order and whitespace; array order remains meaningful. A SHA-256
fingerprint is a compact content identifier, with negligible collision risk.

A unique constraint covers exactly `source`, `scope`, `report_type`,
`source_period_start`, `source_period_end`, and `source_updated_at`.
The fingerprint and collection timestamps are excluded. All six fields are
required, so missing metadata cannot bypass uniqueness.

| Comparison | Required handling |
| --- | --- |
| Same identity and same hash | Repeated fetch; link the run to the existing snapshot. |
| Same identity and different hash | Revision/anomaly; retain the response on the run and keep the published snapshot unchanged. |
| New source update timestamp | A new snapshot is allowed even when the content hash is unchanged. |

Both identical and changed-content inserts under an existing identity are
rejected by the unique constraint. The collector looks up the
existing snapshot and compares hashes to classify the response; the constraint
does not itself perform fetching or choose a collection outcome.
The stored payload should be the source response, without locally generated
fetch timestamps or transport metadata. A `BEFORE UPDATE OR DELETE` trigger
rejects row changes to snapshots with SQLSTATE `55000`, protecting the first
payload, identity, hash, and first collection time. Inserts remain allowed.
This is protection against ordinary row writes, not against a database owner
deliberately disabling triggers or using administrative DDL. The schema checks
test rejected payload/metadata updates and deletion of an unreferenced fixture.

The collector reuses the existing snapshot after a duplicate conflict and
records a separate successful `collection_runs` row. The database
permits multiple runs for one snapshot and rejects links to a snapshot with a
different source/scope/report type. **Status** describes lifecycle;
**outcome** describes the classified result:

| Status | Outcome | Snapshot link | Other requirements |
| --- | --- | --- | --- |
| `running` | `NULL` | None | No finish time or error code. |
| `succeeded` | `new_snapshot`, `repeated_snapshot` | Required | Finish time, response hash equal to snapshot hash; no error code. |
| `succeeded` | `revision_detected` | Required (original snapshot) | Finish time, differing hash, and JSON evidence or a diagnostic-file path; no error code. |
| `succeeded` | `stale_response`, `previous_period` | Optional | Finish time; no error code. A valid diagnostic response need not be published. |
| `failed` | `invalid_response`, `request_failed` | None | Finish time and nonempty sanitized error code. |
| `succeeded` / `failed` | `legacy_unclassified` | Required / none | Reserved for migration backfill; retains original lifecycle without guessing historical classification. |

Migration 002 leaves existing running outcomes `NULL` and labels existing
completed attempts `legacy_unclassified`. Original columns and links are
preserved. New collection code must use the explicit outcomes, not this legacy
marker. Here `succeeded` means the response was processed and classified; it
does not necessarily mean a new snapshot was published.

### Collection-run diagnostic provenance

- `response_sha256`: nullable 32-byte SHA-256 value. It is required for the
  three linked publication/repetition/revision outcomes. Their hashes are
  compared with the linked immutable snapshot by a trigger.
- `response_payload`: optional JSON evidence. When present, the database
  calculates the response hash using the same canonical `jsonb` algorithm as
  snapshots, overriding a supplied hash. A revised response can be retained
  here without changing the original snapshot. Any JSON shape is allowed for
  diagnostic purposes; the collector validates the source schema before publication.
- `raw_response_path`: optional relative local path below `responses/`.
  Paths with URLs, drive prefixes, queries, traversal, or empty path segments
  are rejected. `responses/` is ignored by Git. A path is a reference, not file
  storage: any code using this option must actually write and retain that file.
  This collector uses database evidence instead of response files.
- `http_status`: optional integer from 100 through 599. It can be absent for
  a timeout or other failure before an HTTP response exists.

For valid JSON, use the database's canonical JSON hash for comparisons, not a
hash of differently formatted JSON bytes. For unparseable diagnostic responses,
another collector may supply a raw-byte hash; those hashes are not comparable
to published JSON hashes. Revision records must retain JSON or a file path;
hash-only revision records are rejected. Equal/different hashes do not prove
that an outcome was classified correctly by a collector; link context, source
identity, freshness, and period selection still require collector validation.

Never put authorization headers, cookies, passwords, API tokens, request URLs
with secrets, or connection strings into diagnostic fields/files. Persist only
sanitized response evidence and short error codes, using generated filenames.
Path validation prevents credential-bearing URLs; it cannot inspect or sanitize
the contents of a file or arbitrary JSON. The collector redacts known credential
keys/patterns and configured secret values before database storage; no heuristic
can guarantee recognition of every possible secret. It sends no credentials to
this fixed public endpoint. No local response files are used.

Finish times cannot precede start times. Store sanitized error codes, not
credentials or raw exception dumps. Referenced artists and snapshots cannot
be deleted while dependent rows exist (`ON DELETE RESTRICT`).

### Versioned migrations

`migrations/001_initial_schema.sql` creates the initial four domain tables,
indexes, and fingerprint trigger. It has already been applied and is unchanged.
`migrations/002_collection_rules.sql` applies the approved identity, metadata,
history-protection, and provenance rules. `npm.cmd run db:migrate` uses the existing `.env`
and application role; no administrator credentials or new packages are needed.

The runner also creates `schema_migrations`, a small bookkeeping table separate
from the four domain tables. It records each migration filename, SHA-256
checksum, and application time. Re-running the command skips unchanged applied
migrations. It refuses missing, edited, or out-of-order applied history.
Line-ending differences between Windows and Unix do not change the checksum.

A **transaction** groups the pending changes: either all succeed or none are
committed. A transaction-scoped **advisory lock** makes concurrent migration
commands wait rather than apply the same migration simultaneously. Run this
command with the complete migration directory, in the project repository.
Do not edit an applied migration: add `003_descriptive_name.sql` for the next
change. Do not run these SQL files manually, because that bypasses history.
There is no destructive automatic down/reset command.

Before 002, the runner prints row counts and conflicting snapshot IDs, then
checks the data again under write-blocking transaction locks. It compares
before/after fingerprints of every original column in all four tables and
aborts if any original value changes. The SQL also guards against identity
conflicts and missing/invalid reporting metadata when run in isolation.

If a future copy of the 001 database contains conflicts, 002 stops without
deleting, merging, or overwriting records. A data-preserving repair would need
separate review: archive every competing payload and original ID/link; identify
the first stored report; retain later competing responses as revision evidence;
preserve observation provenance; and only then plan a reversible relocation of
non-published records outside the published snapshot table. Missing source times
must be recovered from authoritative evidence, or the incomplete record retained
in a diagnostic/archive structure. Do not invent times or simply delete extras
to make the constraint pass. No such repair was needed or performed locally.

### Verification

```powershell
npm.cmd run check
npm.cmd run db:migrate
npm.cmd run db:verify
npm.cmd run db:check
npm.cmd run db:inspect
```

`db:verify` creates a random isolated schema inside a transaction, applies 001
there, inserts labelled fixtures, and tests the upgrade to 002. Genuine public
tables are read only for schema/history comparison. It tests conflict refusal,
legacy-row preservation, logical uniqueness, changed source timestamps,
immutable snapshots, missing MBIDs, duplicate names/MBIDs, invalid periods,
outcome/link/hash/path rules, and retained revision content. The isolated schema,
fixtures, and their sequences are all rolled back, even after failed checks.
Tests never delete or update genuine rows or advance genuine identity sequences.
It compares live constraints, column nullability/types, trigger definitions and
function bodies with the isolated migrated schema, and checks migration checksums.
The application role needs schema-creation permission in this local database.
`db:inspect` is read-only and reports counts, identity conflicts, invalid reporting
metadata, and duplicate resolved MBIDs without dumping source response bodies.

Schema-phase validation on 2026-11-12: **80 checks passed**. The preflight found zero rows
in all four domain tables and no conflicts. Migration 002 applied successfully;
a second migration run skipped both applied files. Populated legacy-data
preservation was tested in isolation, and the live runner's before/after original
column fingerprints matched. TypeScript compilation and connection checks passed.
Existing `.env`, `.env.example`, database credentials, and setup configuration
were preserved. The collector results below describe the later live attempts.

## Manual Checkpoint 1 collector

The single fixed endpoint is:

```text
https://api.listenbrainz.org/1/stats/sitewide/artists?count=100&offset=0&range=this_week
```

See ListenBrainz's [sitewide statistics contract](https://listenbrainz.readthedocs.io/en/latest/users/api/statistics.html#sitewide-statistics)
and [User-Agent/rate-limit rules](https://listenbrainz.readthedocs.io/en/latest/users/api/index.html).
The endpoint is public; do not add an authorization token to use this collector.

### Configuration and commands

Keep the existing PostgreSQL settings in `.env`. Add a real contact email or
public contact URL as `LB_CONTACT`; it is transmitted to ListenBrainz with
each request. The local setup uses `https://github.com/DiyorbekEsirgapov`, the
authenticated maintainer's public profile, as the default chosen for the live
run. Replace it if another monitored contact is preferred. `.env.example`
contains a placeholder, not a working contact. Placeholder contacts, header
injection, and contact URLs containing credentials or queries are rejected.

```dotenv
LB_CONTACT=replace_with_your_real_contact
LB_TIMEOUT_MS=20000
LB_MAX_AGE_HOURS=48
```

The User-Agent format is `ListenBrainzUniversityProject/0.2.0 (contact)`.
Timeout is bounded to 100–60000 ms; the freshness limit is 1–168 hours.
These settings are validated before a network call. No new dependencies or
schema changes beyond applied migrations 001/002 are required.

```powershell
npm.cmd run collect:once
npm.cmd run snapshot:latest
npm.cmd run test:collector
```

`collect:once` makes at most one HTTP request. Its JSON output identifies the
run, outcome, optional snapshot ID, reporting boundaries/update time, entry
count, missing-MBID count, and duplicate non-null MBIDs when a valid report
arrives. Duplicate MBIDs are warnings; they do not erase the source entries.
`snapshot:latest` orders saved snapshots by source period and update time,
then shows collection time, entry count, and the first five original positions.
It also shows the latest run, so a later failed collection cannot conceal the
last successful saved report. If nothing was published it returns
`latest_published_snapshot: null`, rather than fabricating a snapshot.
`listen_count` is returned as a string by PostgreSQL's bigint driver to avoid
JavaScript precision loss.

### Flow and classification policy

1. Validate configuration and record a `running` attempt. A database session
   advisory lock serializes this collector's calls and publication decisions.
2. Honor a minimum interval after the last attempt and any saved server cooldown.
   Make one HTTPS GET without redirects or authorization headers, with a timeout
   covering the response and a 2 MiB body limit. There are no hidden retries.
3. Parse and validate the object/payload, `range=this_week`, `offset=0`, at most
   100 artists, response count equal to list length, total count at least that
   count, nonempty names without control characters, safe nonnegative integer
   listen counts, and optional UUID MBIDs. Missing/null/empty MBIDs remain null.
   Positions are array positions, starting at 1; tied listen counts are allowed.
4. Validate source timestamps as positive integer Unix seconds through year
   9999; require end greater than start and a report interval no longer than
   seven days. Source start/update timestamps more than five minutes ahead of
   the collection clock are rejected. A future `to_ts` boundary is allowed.
   `to_ts` is never treated as an exact most recent listen or used to require
   the collection instant to lie within the report.
5. Classify a start before this UTC Monday as `previous_period`, regardless of
   update age. A non-Monday current-period start is invalid. For the current
   week, an update older than `LB_MAX_AGE_HOURS` is `stale_response`. An update
   older than the newest published update in this context is also stale.
   Otherwise the response is fresh and eligible for identity/hash comparison.
   UTC Monday and 48 hours are explicit **project policy**, not a guarantee
   about ListenBrainz delivery timing or a claim that the endpoint is real-time.
6. For fresh reports, calculate the hash in PostgreSQL with
   `sha256(convert_to($1::jsonb::text, 'UTF8'))`, exactly like the existing
   triggers. Same identity/same hash logs `repeated_snapshot`; same identity/
   different hash logs `revision_detected` with separate response evidence.
   A genuinely new source update permits a new snapshot, even when artist
   names and counts have not changed.
7. Insert a new snapshot, all observations (including unchanged entries), and
   successful run completion in one transaction. A persistence error rolls
   back that publication and records `PERSISTENCE_FAILED` separately. Artists
   are identified by MBID; an existing artist row is not renamed during fetch.
   Each observation still stores the current source name.

Previous-period/stale responses are diagnostic only and are not first published
by this collector. They may link to an already saved matching identity. Their
primary outcome remains the freshness/period classification rather than
`repeated_snapshot`. Both the raw reporting boundaries and response evidence
are retained, without pretending a historical report is current. The schema
does not impose any current-clock constraint.

### Evidence, failures, and rate limits

Every completed attempt stores sanitized evidence in
`collection_runs.response_payload`. Valid JSON is kept as JSONB; malformed text
is wrapped as diagnostic JSON with sanitized body text and a raw-text checksum.
JSONB normalizes formatting and key order, so it is content evidence rather
than a byte-for-byte HTTP capture. Revision content remains on its run; snapshot
rows are never updated. Oversized or interrupted responses are not retained in
full; the failure outcome/error code records why no complete body was available.
Request headers, environment configuration, and raw exception objects are not
stored. Known credential keys, recognizable token patterns, and configured
secret values are redacted. There is no dependence on ignored response files.

HTTP failures, including 429, and transport/timeouts use `request_failed`, a
nullable HTTP status, and a short code. HTTP 204 means no usable report here;
it is not published. Invalid JSON/shape/values use `invalid_response`. Failed
attempts exit nonzero. Diagnostic stale/previous/revision outcomes exit zero
because processing succeeded; inspect `outcome` before treating a run as fresh.
If the database becomes unavailable, a completion record cannot be guaranteed;
a previously inserted `running` row is preserved for investigation.

`Retry-After` and exhausted `X-RateLimit-*` windows govern the next call.
`.collector-cooldown.json` stores only the next permitted request instant and
is ignored by Git; response evidence remains in PostgreSQL. The lock and recent
database run times also enforce a minimum interval across manual commands.
Short cooldowns wait at most 30 seconds. A longer one records
`RATE_LIMIT_COOLDOWN`, reports `retry_at`, and sends no request; run manually
after that time. Corrupt/unwritable cooldown state fails closed. Keep this state
file when restarting the collector to retain cooldowns from successful exhausted
responses. Absurd server delays are bounded to one year to avoid timer overflow.

### Tests and actual live result (2026-11-12)

`test:collector` passed **22 tests**, covering valid and malformed responses,
safe error reporting, real abort-signal timeout handling, rate limits, canonical
JSONB repeat comparison, atomic persistence/rollback, unchanged artists in a new
update, revision evidence, and concurrent publication. Integration tests create
only a random `collector_test_<UUID>` schema, set its search path, and clean up
that exact schema in `finally`. They do not delete genuine records. Genuine
table counts are compared before/after. The 80 existing schema checks also pass.

Two actual collection attempts were retained: runs **13** and **14**. Both
failed before an HTTP response. A separate transport diagnostic identified
`ECONNRESET`; the improved collector records `NETWORK_ECONNRESET` on run 14.
Retrieval returned no published snapshot and the failed run metadata. Final
genuine counts were 0 artists, 0 snapshots, 0 observations, and 2 collection
runs. Live freshness, artist count and first-five artists could not be assessed.
This demonstrates unavailability from this execution environment, not proof
that ListenBrainz is globally down. Live duplicate publication could not be
exercised without a response; repeats and revisions passed isolated tests.

The dated assistance record is [docs/ai-use/2026-11-12.md](docs/ai-use/2026-11-12.md).

The later hotspot/source diagnostic is recorded in the
[12 November evidence log](docs/evidence/2026-11-12-source-diagnostic.md).
Connectivity recovered, but both the exact request and a `Cache-Control: no-cache`
diagnostic returned the same previous-period October report. Run 16's full
100-entry response remains retrievable from PostgreSQL. No diagnostic created a
published snapshot, and the **fresh-data demonstration remains incomplete**.

```powershell
# Read run 16 and its first five artists without making HTTP requests:
npm.cmd run source:diagnose -- --inspect-only
```

## Separate listener-group feasibility pilot

The module leader's pilot approval was reported by the student for the same
20 accounts; it is not approval to begin assessed collection. The cutoff remains
**6 December**, pending approval of the amendment and pilot results. All accounts
are retained, including those with no observed activity or unknown coverage.

```powershell
npm.cmd run db:migrate
npm.cmd run test:pilot
npm.cmd run pilot:init
npm.cmd run pilot:once
npm.cmd run pilot:run
```

`pilot:init` initializes once or returns the same persisted window; `pilot:once`
does one due cycle and exits; `pilot:run` keeps polling and resumes checkpoints.
`pilot:start` combines initialization/resume with continuous polling. The
machine must stay awake, PostgreSQL must run and internet must remain available.
Collection does not continue after the worker process exits. No execution-policy
change is required. In another terminal:

```powershell
npm.cmd run pilot:status
npm.cmd run pilot:report
npm.cmd run pilot:stop
```

Mappings/raw responses are private; `pilot:report` writes only pseudonymous
aggregate results to `docs/pilot/listener-group-latest.json`. Do not publish
`.pilot-private/` or database backups containing pilot identities. A fresh
checkout intentionally lacks the private cohort file; supply the authorized
mapping privately rather than adding it to source control.

The actual event window is **2026-12-01T16:56:29.562Z to
2026-12-02T16:56:29.562Z**, end exclusive. The first cycle made 20 validated
HTTP-200 requests with no eligible new events in the initial short windows;
this proves neither continuing inactivity nor feasibility. Final reconciliation
subsequently completed on 2 December; use the dated final report and
[module-leader summary](docs/pilot/2026-12-02-module-leader-summary.md), rather
than the interim latest-file report, for the completed pilot evidence.

See [methodology, rate/pagination/deduplication limits and exact commands](docs/pilot/listener-group-methodology.md),
[dated initial evidence](docs/pilot/2026-12-01-listener-pilot-evidence.md),
[pseudonymous first-cycle report](docs/pilot/listener-group-first-cycle-2026-12-01.json),
and [AI-use record](docs/ai-use/2026-12-01.md).

## Credentials and version control

`.env.example` contains placeholders only. `.gitignore` excludes real `.env`
files, installed dependencies, build output, and logs. Never commit passwords,
API tokens, or database dumps containing private data. A private repository is
not a substitute for keeping credentials out of Git. If a secret is committed,
rotate it; deleting the current file does not remove it from Git history.

GitHub authentication should use `gh auth login --web` and the browser flow.
Do not paste passwords or tokens into chat, source files, or command arguments.

## Offline SQL and R analysis

Read-only aggregate analysis of the completed pilot is available in
[analysis/README.md](analysis/README.md), including exact PowerShell commands,
ranking denominators, archived-total verification and verified R installation
commands. Pilot and future assessed aggregate inputs use separate directories.
No live collection is started by the analysis commands.

Run the existing pilot aggregates offline in PowerShell:

```powershell
# Try PATH first, then the verified per-user installation.
$rExecutable = Get-Command Rscript.exe -ErrorAction SilentlyContinue |
    Select-Object -First 1 -ExpandProperty Source
if (-not $rExecutable) {
    $rExecutable = Join-Path $env:LOCALAPPDATA 'Programs/R/R-4.6.2/bin/Rscript.exe'
}
if (-not (Test-Path -LiteralPath $rExecutable)) {
    # List installed candidates; use one of the returned full paths above.
    Get-ChildItem "$env:LOCALAPPDATA/Programs/R", 'C:/Program Files/R' `
        -Filter Rscript.exe -Recurse -ErrorAction SilentlyContinue |
        Select-Object -ExpandProperty FullName
    throw 'Set $rExecutable to an installed Rscript.exe path, then rerun.'
}
$rExecutable
# Session-only Windows UTF-8 locale; no execution-policy change.
$env:LC_ALL = 'English_United States.utf8'
& $rExecutable --version
& $rExecutable analysis/analyse.R --self-test
& $rExecutable analysis/analyse.R analysis/inputs/pilot analysis/outputs/pilot
& $rExecutable analysis/check-outputs.R
```

These commands generate five charts plus aggregate tables, labelled **Pilot —
feasibility only**, without contacting the API or PostgreSQL. See the
[draft analysis checkpoint](docs/checkpoints/analysis-draft-2026-12-10.md)
for actual results, chart links, counting rules and remaining limitations.

## Local aggregate dashboard — Pilot — feasibility only

```powershell
npm.cmd run dashboard
# Open http://127.0.0.1:4173 ; Ctrl+C stops the dashboard.
```

The dashboard reads only the generated pilot aggregate tables and five PNGs.
It binds to this machine's loopback interface and makes no API/database calls.
No `.env`, PostgreSQL, private mappings or npm dependencies are needed to launch
it: Node.js 24+ is sufficient (`node dashboard/server.cjs` also works).
If outputs are missing, use the R commands above; the page displays them too.

```powershell
npm.cmd run test:dashboard
npm.cmd run test:clean-dashboard -- "$rExecutable"
```

The clean-copy check requires the installed R executable but copies only
allowlisted scripts and permitted aggregates into a fresh temporary directory.
It regenerates all five charts and verifies dashboard responses without private
configuration. The working-tree analysis/dashboard is not committed yet, so a
clone at current HEAD does not include it. See the
[draft four-checkpoint evidence table](docs/checkpoints/four-checkpoint-draft-2026-12-10.md)
for actual commits, tested commands and honest remaining gaps, including the
unavailable browser automation host. Pilot and assessed paths remain separate;
this dashboard deliberately serves only pilot evidence.

## Checkpoint 3 next-hour forecast — Pilot — feasibility only

The additional forecast panel keeps the original five charts and compares
persistence, fixed Ridge and a shallow tree using the same three earlier-hour
lags. It is **retrospective**, based on reconciled counts, including events
recovered after the original prediction time. Six test hours do not establish
reliable live performance. See the [forecast draft](docs/checkpoints/checkpoint-3-forecast-draft-2026-12-10.md)
for fixed settings, actual 15 training/6 test rows, exclusions and metrics.

```powershell
$r = Join-Path $env:LOCALAPPDATA 'Programs/R/R-4.6.2/bin/Rscript.exe'
$env:LC_ALL = 'English_United States.utf8'
node scripts/export-pilot-coverage.cjs
& $r analysis/forecast.R --self-test
& $r analysis/forecast.R analysis/inputs/pilot analysis/outputs/pilot
& $r analysis/check-forecast.R
npm.cmd run test:dashboard
npm.cmd run test:clean-dashboard -- "$r"
npm.cmd run dashboard
```

Coverage flags come from the permitted archived final report, not a live query.
Unknown coverage is excluded rather than counted as zero. R's recommended
`rpart` package (4.1.27 in the verified installation) is needed for the tree;
Ridge uses base R, with no additional package. Assessed inputs are not accepted
by this pilot forecast script. No credentials or private listening histories
are needed; the clean-copy check also generates and verifies the forecast.

[Checkpoint 3 local review record (11 December)](docs/checkpoints/checkpoint-3-review-2026-12-11.md)
documents display-only two-decimal predictions, initial lag exclusions and the
staged-index reproduction check:

```powershell
npm.cmd run test:staged-checkpoint -- "$r"
```

Stage the intended safe checkpoint files before running that command. It tests
an isolated copy of exactly the staged source, regenerates both R analyses and
verifies forecast HTTP delivery without private configuration or PostgreSQL.

## Checkpoint 4 — synthetic integration demonstration

```powershell
$r = Join-Path $env:LOCALAPPDATA 'Programs/R/R-4.6.2/bin/Rscript.exe'
$env:LC_ALL = 'English_United States.utf8'
npm.cmd run integration:synthetic -- "$r"
npm.cmd run dashboard:synthetic
# Review http://127.0.0.1:4174 ; Ctrl+C stops it.
```

This creates and removes a disposable PostgreSQL cluster/database using installed
PostgreSQL 17 tools; it does not use project records or change existing database
privileges. Synthetic evidence goes only to `analysis/integration/`. Actual
verified totals were **2 → 3 → 3**: adding the fixture increased the total once;
retrieving it again preserved both request sightings without duplication.
Every synthetic view/output is labelled **Synthetic integration evidence — not
real listens**. Default pilot dashboard and outputs remain separate.
See [the Checkpoint 4 record](docs/checkpoints/checkpoint-4-integration-2026-12-11.md)
for exact commands, provenance checks, tests, isolation, the user-confirmed
browser review and remaining live-source gaps. This is synthetic evidence,
not assessed data.
