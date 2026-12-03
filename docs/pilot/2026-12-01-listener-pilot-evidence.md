# Listener pilot: initial execution evidence — 1 December 2026

**Interim feasibility pilot only. Not assessed data, not a completed 24-hour
study, and not an approval of the proposed amendment.** The cutoff remains
6 December; module-leader approval of the amendment and pilot results is still
required before assessed collection. The user supplied the pilot authorization;
no independent approval letter, approver identity or approval date was supplied.

## Executed checks

| Check | Actual result |
| --- | --- |
| `npm.cmd run check` | Passed. |
| `npm.cmd run build` | Passed. |
| `npm.cmd run test:collector` | 22 existing tests passed. |
| `npm.cmd run test:pilot` | 12 synthetic tests passed. |
| `npm.cmd run db:verify` | 80 existing schema checks passed. |
| `npm.cmd run db:migrate` | 001/002 skipped; additive 003 applied. |
| Re-run migrations | All three applied migrations skipped unchanged. |
| Assessed-data preservation | Original full-row fingerprints match the pre-pilot baseline after migration and first cycle. |

The synthetic suite covers repeated versus distinct events, half-open and
fractional-second boundaries, overlapping pagination, same-second saturation,
page-limit gaps, quiet versus failed coverage, retries, interrupted-page restart,
missed/recovered intervals, final reconciliation, unresolved/multiple artist
IDs, report totals and busiest-account share. Each integration fixture creates
and drops only its own random `pilot_test_<UUID>` schema, and compares genuine
assessed rows before/after. Synthetic listens are never presented as live results.

Preservation evidence:
[assessed-preservation-2026-12-01.json](assessed-preservation-2026-12-01.json).
The dated [check/privacy audit](checks-2026-12-01.json) also verifies the exact
20-account spelling/case, repeat initialization of the same window, and observed
worker lock. A later OS process check confirmed PID 18036 still existed; its
log recorded an idle scheduled-cycle check at **17:07:22.648Z** with no extra
account requests due at that moment.
The migration creates only pilot-specific objects. Existing migration files,
sitewide collector code, original freshness rules, credentials and Git history
were not rewritten.

## Real initialization and first cycle

- Pilot ID: `a6134bc9-0880-4113-8bab-3cd217cfcdde`.
- Actual fixed start: **2026-12-01T16:56:29.562Z**.
- Actual fixed end: **2026-12-02T16:56:29.562Z** (exclusive).
- Reconciliation due: **2026-12-02T17:06:29.562Z**, not yet performed.
- `pilot:init` retained all 20 approved accounts. Original names/case are only
  in ignored local configuration and restricted database rows.
- `pilot:once` completed at **2026-12-01T16:57:18.837Z**, reporting
  `accounts_polled=20`, `deferred=false`, `protocol_finished=false`.
- **20 live HTTP requests, 20 validated HTTP-200 responses, no failures.**
- **20 complete initial polls, 20 quiet initial polls, zero eligible unique
  listens, zero contributing accounts.** Artist totals and event-time range
  are therefore not yet informative; busiest account is absent, and missing-ID
  percentage is null rather than claiming measured 0% missingness.

The immutable first-cycle report was generated at **16:58:50.537Z**, 140.975
seconds after pilot start:
[listener-group-first-cycle-2026-12-01.json](listener-group-first-cycle-2026-12-01.json).
This reporting time is not 140.975 seconds of complete coverage for every
account. Each first request covered only from start to that account's poll
cutoff, roughly the first 1.5–48 seconds. No claim of continuing inactivity is
made from this short initial cycle. Older listens in the field probe were not
counted as new pilot events.

## Worker execution and how to inspect/stop

After the one-cycle process exited, a separate hidden local Node worker was
started with private stdout/stderr logs. At **2026-12-01T16:59:19.792Z** the
status/report command verified `polling_worker_active=true` by checking the
worker advisory lock. Its PID at that observation was **18036**. This is a
time-stamped observation, not a guarantee that it will still be running when
this file is read.

The report snapshot at generation time is
[listener-group-latest.json](listener-group-latest.json). Regenerate it for a
current observation; its `reported_at_utc`, worker lock, heartbeat and coverage
checkpoints matter more than the filename.

```powershell
npm.cmd run pilot:status
npm.cmd run pilot:report
npm.cmd run pilot:stop
```

`pilot:stop` requests a graceful stop. To resume the **same** fixed window in
a visible terminal after stopping, process failure or machine restart:

```powershell
npm.cmd run pilot:run
```

Do not start a second worker while status reports an active one. The database
worker lock rejects duplicate workers. No PowerShell execution-policy change
or scheduled task was installed. Background logs and PID state are in ignored
`.pilot-private/`. The machine must stay awake with PostgreSQL and internet
available. Sleep, power loss, process exit, loss of connectivity or a database
failure can interrupt collection; the program does not continue after exit.
Restarting can recover bounded overlap/final intervals but cannot recreate
the fact of an on-time missed poll.

## Interpretation

No feasibility conclusion follows from this initial zero-event cycle. Wait for
the full event window and actual final reconciliation, then review sustained
contributions, dominance, identifiers, failures and unresolved coverage. A
failed or partial reconciliation will remain explicitly incomplete. Late
arrivals after the final request cannot be guaranteed recoverable.

The cohort is similarity-selected and may include shared owners; current
activity since the reported 18 November screening is unverified. Composite
event keys cannot distinguish all identical same-second listens. No individual
listening metadata, usernames or mappings are included in these public reports.
See [methodology and limits](listener-group-methodology.md) for details.
