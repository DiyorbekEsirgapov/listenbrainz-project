# ListenBrainz university project

This repository contains the Node.js, TypeScript, and PostgreSQL foundation and
Checkpoint 1 database schema, aligned with the approved collection rules by
migration 002. No collector, dashboard, or machine-learning models
are implemented yet.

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
and prevent preserving the exact list positions. The future collector must
validate these duplicates and retain/report the evidence rather than silently
merge them. The immutable source payload remains available for comparison.

### Source identity and time

`source`, `scope`, and `report_type` identify the report context. For example,
use a consistent source key such as `listenbrainz`, a scope such as
`user:alice` or `global`, and a report type such as `top_artists:month`.
These are storage examples; no endpoint or collection workflow is implemented.
Use stable keys consistently when a collector is designed.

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
when collection is implemented. Preserve the source's inclusive/exclusive
boundary meaning; this schema does not add a second or guess an unknown date.
Record that endpoint-specific meaning in the future collector's documentation.
In particular, `to_ts` is a source reporting boundary, not an exact timestamp
of the latest included listen. Collection time need not fall inside the period.
Freshness and previous-period classification belong to the future collector;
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
rejected by the unique constraint. The future collector must look up the
existing snapshot and compare hashes to classify the response; the constraint
does not itself perform fetching or choose a collection outcome.
The stored payload should be the source response, without locally generated
fetch timestamps or transport metadata. A `BEFORE UPDATE OR DELETE` trigger
rejects row changes to snapshots with SQLSTATE `55000`, protecting the first
payload, identity, hash, and first collection time. Inserts remain allowed.
This is protection against ordinary row writes, not against a database owner
deliberately disabling triggers or using administrative DDL. The schema checks
test rejected payload/metadata updates and deletion of an unreferenced fixture.

The future collector should reuse the existing snapshot after a duplicate
conflict and insert a separate successful `collection_runs` row. The database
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
  diagnostic purposes; a future collector must validate the source schema.
- `raw_response_path`: optional relative local path below `responses/`.
  Paths with URLs, drive prefixes, queries, traversal, or empty path segments
  are rejected. `responses/` is ignored by Git. A path is a reference, not file
  storage: the future collector must actually write and retain that file.
- `http_status`: optional integer from 100 through 599. It can be absent for
  a timeout or other failure before an HTTP response exists.

For valid JSON, use the database's canonical JSON hash for comparisons, not a
hash of differently formatted JSON bytes. For unparseable diagnostic responses,
a future collector may supply a raw-byte hash; those hashes are not comparable
to published JSON hashes. Revision records must retain JSON or a file path;
hash-only revision records are rejected. Equal/different hashes do not prove
that an outcome was classified correctly by a collector; link context, source
identity, freshness, and period selection still require collector validation.

Never put authorization headers, cookies, passwords, API tokens, request URLs
with secrets, or connection strings into diagnostic fields/files. Persist only
sanitized response evidence and short error codes, using generated filenames.
Path validation prevents credential-bearing URLs; it cannot inspect or sanitize
the contents of a file or arbitrary JSON. That responsibility belongs to future
collection code. No response files or collector have been implemented here.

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

Validation on 2026-11-12: **80 checks passed**. The live preflight found zero rows
in all four domain tables and no conflicts. Migration 002 applied successfully;
a second migration run skipped both applied files. Populated legacy-data
preservation was tested in isolation, and the live runner's before/after original
column fingerprints matched. TypeScript compilation and connection checks passed.
Existing `.env`, `.env.example`, database credentials, and setup configuration
were preserved. No source data has been collected.

The dated assistance record is [docs/ai-use/2026-11-12.md](docs/ai-use/2026-11-12.md).

## Credentials and version control

`.env.example` contains placeholders only. `.gitignore` excludes real `.env`
files, installed dependencies, build output, and logs. Never commit passwords,
API tokens, or database dumps containing private data. A private repository is
not a substitute for keeping credentials out of Git. If a secret is committed,
rotate it; deleting the current file does not remove it from Git history.

GitHub authentication should use `gh auth login --web` and the browser flow.
Do not paste passwords or tokens into chat, source files, or command arguments.
