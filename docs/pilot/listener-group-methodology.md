# Listener-group feasibility pilot

**Feasibility only — not assessed collection.** The student states that the
module leader approved a 24–48-hour pilot with the same 20 screened accounts.
This implementation chooses **24 hours**. No approval date, leader name or
independent approval document was supplied, so none is invented. The amendment
and pilot results still require module-leader approval before assessed
collection. The assessed cutoff remains **6 December**. No model or dashboard
has been built; the original sitewide collector and freshness rules are intact.

## Fixed pilot and cohort

- Real pilot ID: `a6134bc9-0880-4113-8bab-3cd217cfcdde`.
- Event window: **2026-12-01 16:56:29.562 UTC** through, but excluding,
  **2026-12-02 16:56:29.562 UTC**.
- Final reconciliation is due at **2026-12-02 17:06:29.562 UTC**, ten minutes
  after the event window closes. The actual reconciliation times are recorded
  when it runs, not assumed in advance.
- Cohort version: `leader-approved-20-screened-18-November`.
- All 20 provided accounts are retained with original spelling/case in ignored
  `.pilot-private/cohort.json` and the restricted database mapping. No replacement
  accounts are recruited. Screening on 18 November does not prove present activity.
- Public accounts are labelled P01–P20. Pseudonyms are not a guarantee of anonymity.
  No tracked report includes the username mapping, individual track metadata,
  raw account responses or source URLs containing usernames.

Initialization uses the actual database clock at millisecond precision and
persists start/end, configuration and cohort. The database rejects later changes
to these fields. `pilot:init` on the same cohort returns the same pilot; changed
cohorts are rejected. There is deliberately no automatic new-pilot/reset command.

## Official API checked on 1 December 2026

- [Listens endpoint, timestamp pagination and constants](https://listenbrainz.readthedocs.io/en/latest/users/api/core.html).
- [Response metadata and MBID mapping](https://listenbrainz.readthedocs.io/en/latest/users/json.html).
- [Identification and rate limits](https://listenbrainz.readthedocs.io/en/latest/users/api/index.html).

The approved endpoint is `GET https://api.listenbrainz.org/1/user/{username}/listens`.
It accepts `count` (maximum 1,000), and either `min_ts` or `max_ts`, not both.
The bounds are exclusive; results are descending by `listened_at`. The endpoint
is for bounded/recent/incremental retrieval, not scraping complete archives.
Requests identify the application with the **existing configured** User-Agent;
no contact was invented, no authorization token is sent, redirects are rejected,
and HTTPS certificate verification remains enabled. An insecure TLS environment
override is rejected by the CLI.

A bounded private two-listen probe returned HTTP 200. Observed event fields were
`inserted_at`, `listened_at`, `recording_msid`, `track_metadata`, and `user_name`.
Metadata included submitted information and server `mbid_mapping`. No documented
unique listen-event ID was found. Probe content remains ignored and is not
counted as a pilot event. The probe does not establish that any account is
currently active throughout the pilot.

## Event-time accounting and bounded pagination

Only events satisfying `pilot_start <= listened_at < pilot_end` can enter the
pilot events table; PostgreSQL enforces this in a trigger. Integer-second source
timestamps are compared with the exact persisted window. The first fractional
start second is excluded if its event timestamp precedes the true start.
Retrieval time and source insertion time never substitute for event time.

Each account is due at fixed 30-minute slots relative to the pilot start.
Routine queries begin at the last completely covered checkpoint minus a
one-hour overlap, clamped to pilot start. This expands recovery after failures
instead of advancing a checkpoint on an unsuccessful poll. The first request
uses `min_ts=ceil(window_start)-1` to include the first eligible integer second.

Full pages are followed backwards using `max_ts=oldest_returned_second+1`.
This deliberately re-reads the boundary second so tied timestamps are not
silently skipped. A short page or crossing below the required lower bound
establishes retrieval coverage under the documented API semantics. A full page
that cannot advance past a saturated timestamp is **uncertain**, not complete.
There is no offset parameter with which to prove all same-second events were
returned. A maximum of **20 pages per account poll** prevents unbounded scans;
reaching that bound creates a recorded gap.

Final reconciliation uses `max_ts=ceil(pilot_end)` and walks only back to pilot
start. It rechecks the full event window, including late arrivals older than
the routine one-hour overlap. A tail page may overfetch older records because
the API cannot apply both time bounds. These are retained only in private page
evidence, never counted as eligible events, and do not trigger further archive
scanning. Newer events outside a routine poll's frozen upper bound are excluded
and can be recovered by a later poll.

Complete coverage is conditional on the API's bounded-response semantics, not
proof that no later insertion/deletion will occur. A final recheck cannot recover
events that arrive after its actual request, and does not promise unlimited
late-arrival recovery. Failed/saturated/capped final pagination leaves the pilot
incomplete for full-coverage reporting even when the worker has exhausted its
bounded protocol and exited.

## Separation, privacy and provenance

Migration `003_listener_pilot.sql` creates **only** the `pilot_private` schema:
`pilots`, `accounts`, `polls`, `requests`, `events`, and `sightings`. There are no
foreign keys into, or write paths to, assessed artists/snapshots/observations/runs.
PUBLIC schema/table/sequence/function access is revoked. The configured database
owner/application role and administrators can still access these tables; this
is access separation, not encryption. Protect database backups accordingly.

Private records retain the cohort mapping, configuration, each poll's window
and cursor, request start/end UTC, endpoint/parameters, HTTP/error status,
sanitized response body and relevant rate headers. PostgreSQL hashes JSONB using
`sha256(convert_to(value::jsonb::text,'UTF8'))`, consistent with existing triggers.
Request evidence and event sightings survive repeated retrieval. Cross-account
request/event links are prevented by composite foreign keys. Event records retain
first/last retrieval times, source identifiers and initial track metadata.

No password, environment dump, authorization headers or raw exceptions are
logged. Existing evidence sanitization removes recognizable secrets before
storage; it is not a universal secret detector. Identifiable evidence is never
exported by `pilot:report`. The ignored cohort/probe files are additionally
blocked by the staged-secret checker. Do not publish private database dumps or
`.pilot-private` contents, even if the GitHub repository is public.

## Deduplication and its limits

Because the API exposes no reliable listen-event ID, the unique PostgreSQL key
is pilot + account + SHA-256 of canonical JSON containing `listened_at` and:

1. Source `recording_msid`, if available; otherwise
2. A valid submitted recording MBID; otherwise
3. Exact credited artist, track and release text.

The recording MSID alone is **not** a listen ID. Server mapping and `inserted_at`
are excluded from the identity so later mapping updates/reinsertion do not
automatically create a new counted event. Different accounts, seconds or
recording identities remain distinct. Repeated retrievals update last-retrieval
time and append sightings, preserving the initial record.

Two identical same-account/same-second/same-recording events may be impossible
to distinguish. Same-response collisions and changed metadata under the same
key are flagged, not reported as perfect deduplication. Unique-listen totals
are operational composite-identity counts, not guaranteed ground truth. They
can undercount indistinguishable events or overcount an event whose fallback
recording identity changes. Repeated request/event pairs and ambiguous extra
same-response occurrences are reported separately.

Worked example, **synthetic and exercised by database tests**:

| Retrieval | Account | Event time | Recording | Database result |
| --- | --- | --- | --- | --- |
| R1 | P01 | T1 | Recording X | Insert event E1; add sighting R1/E1. |
| R2 | P01 | T1 | Recording X | Reuse E1; add sighting R2/E1. |

Result: **one unique event, two retrieval sightings, both requests preserved**.
When actual pilot repetitions exist, the report also includes a genuine
aggregate example without exposing a user, track or individual event timestamp.

## Artist counting

Credited text and all returned metadata are retained privately. Valid server
mapping MBIDs (including artist-credit objects) are preferred; valid submitted
MBIDs are used when no mapped IDs exist. Both arrays remain stored separately.
Submitted IDs are not independently verified. Identifier coverage uses the
first-observed event metadata; later variants remain in private request evidence
and are flagged instead of silently rewriting the first event. Invalid/missing IDs remain in raw
private evidence but are not accepted as identified artist entities.

Names never merge artist entities. Reports distinguish distinct valid artist
MBIDs, distinct credited-name strings, and distinct unresolved credited-name
strings. A collaboration contributes once to each distinct available artist
MBID, but still counts as **one listen**. Missing-ID coverage and the proportions
of mapped/submitted-only/multi-artist listens are reported separately. No external
MusicBrainz API/database dependency was added.

## Health and report interpretation

A quiet poll requires a validated response, complete bounded pagination and no
new eligible unique events. A timeout, invalid response or incomplete page walk
means **unknown coverage**, never zero listens. Failed attempts remain recorded
even when a retry succeeds. Missed scheduled slots remain visible even when a
later complete overlap recovers their interval. Unrecovered gaps, overdue polls,
404s and interrupted requests are reported separately.

An account with no observed events is retained. The report distinguishes
activity unknown, no activity observed in completed intervals, and no activity
in a completely reconciled pilot window. The latter still has the documented
late-arrival limit. The report includes actual elapsed time, completion flags,
contributors, event-time range, artist/identifier coverage, busiest-account
share, per-account and per-UTC-day contributions (partial days labelled),
requests/failures/pages/gaps and a deduplication example.

Similarity-based selection, unverified continuing activity, possible shared
account ownership, source delay and dominant accounts limit inference. **Row
count alone does not establish feasibility.** A module-leader decision must
consider coverage and whether activity is sustained and sufficiently distributed.

## Exact Windows commands

Use the existing PostgreSQL database and `.env`; do not reset or recreate them.
The private cohort JSON supplied for this authorized pilot is already present
locally. A fresh checkout deliberately does not contain the mapping; obtain it
through the approved private channel rather than putting usernames in Git.

```powershell
npm.cmd run db:migrate
npm.cmd run check
npm.cmd run build
npm.cmd run test:collector
npm.cmd run db:verify
npm.cmd run test:pilot

# Initialize once, or verify/resume the existing fixed cohort/window:
npm.cmd run pilot:init

# One due cycle only; exits afterward:
npm.cmd run pilot:once

# Initialize if absent and keep polling, or resume the same existing pilot:
npm.cmd run pilot:start

# Resume an initialized pilot and keep polling:
npm.cmd run pilot:run

# In another terminal:
npm.cmd run pilot:status
npm.cmd run pilot:report
npm.cmd run pilot:stop
```

`pilot:report` writes only pseudonyms and aggregates to
`docs/pilot/listener-group-latest.json`. It does not fetch data. `pilot:stop`
requests a graceful stop between bounded requests; Ctrl+C in a foreground
worker also saves progress and stops. Resume with `pilot:run`, which clears the
stop request without creating a new window. A worker advisory lock prevents
duplicate workers. Status probes this lock rather than trusting a stale PID.

The machine must remain awake, PostgreSQL running, and internet available for
polling. Three attempts per page, exponential backoff and persisted Retry-After/
rate-window cooldowns are bounded; a wait longer than 30 seconds defers rather
than hammers the API. The worker wakes again to resume saved progress. Requests
are sequential and at least 1.1 seconds apart, also sharing the existing sitewide
collector's request lock/cooldown. No execution-policy change is required.
Machine/process interruption stops collection; restarting recovers the same
window but cannot pretend missed polls happened on schedule.

## Actual execution evidence

The first cycle and worker state are recorded separately in the dated
[pilot execution evidence](2026-12-01-listener-pilot-evidence.md) and the aggregate
JSON report. These are interim measurements, not 24 hours of invented results.
