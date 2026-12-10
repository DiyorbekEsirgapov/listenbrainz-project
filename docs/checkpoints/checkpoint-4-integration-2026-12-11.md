# Checkpoint 4 — synthetic end-to-end integration, 11 December 2026

**Synthetic integration evidence — not real listens.** This demonstration uses
fictional accounts, a fictional 1–2 January 2020 event window, a new disposable
PostgreSQL cluster/database, and `analysis/integration/` outputs. It is neither
the completed pilot nor assessed collection. Actual execution timestamps are
recorded in [results.json](../../analysis/integration/results.json); fictional
event timestamps do not backdate real collection or evidence.

## Actual verified result

| Stage | Unique listens in disposable DB/SQL | Dashboard API total | Client-rendered total (DOM harness) |
| --- | ---: | ---: | ---: |
| Before: two seeded synthetic listens | 2 | 2 | 2 |
| After: validate and save one new fixture | 3 | 3 | 3 |
| Duplicate: validate and retrieve the identical fixture again | 3 | 3 | 3 |

The [integration execution log](../../analysis/integration/results.json) records
the verified **2 → 3 → 3** sequence in its `before`, `after` and `duplicate`
sections, alongside request/event/sighting provenance and confirmed cleanup.

## User-confirmed browser review

The student subsequently reported visually checking the synthetic dashboard in
their own browser. It showed **3 unique listens, 2 contributing accounts,
1 artist entity and 0 missing artist IDs**. These values match the saved
[after-state totals](../../analysis/integration/after/synthetic/verified_totals.csv).
This is user-confirmed manual evidence, distinct from the assistant's automated
HTTP/client-DOM checks. No screenshot or independent assistant browser review
is claimed. The earlier execution log's browser limitation describes the
automated run; this subsequent manual confirmation addresses that visual gap.

The repeated fixture has **one unique event, two distinct request records and
two sighting rows**. Request response hashes, the first-event payload hash and
sighting payload hashes were independently checked against PostgreSQL's JSONB
SHA-256 computation and all matched. This preserves repeated-retrieval provenance
without counting another event. Both request attempts are synthetic, not live
HTTP responses: `synthetic://checkpoint4/listens`, no invented HTTP 200 code.

The runner invokes the existing `parsePage` validator and transactional
`PilotStore.putEvents` persistence logic, with schema constraints/triggers from
the unchanged migration 003. It then invokes the same parameterised SQL queries
via a shared `queryAggregates` helper and the existing `analysis/analyse.R`.
This runs at **all three stages**, not just after the insert. It checks the
existing dashboard's aggregate/figure HTTP routes and real client rendering
code using a minimal DOM test harness. The harness is not a browser layout test.

## Exact reproduction commands

Run in PowerShell from the project root:

```powershell
npm.cmd ci
$r = Join-Path $env:LOCALAPPDATA 'Programs/R/R-4.6.2/bin/Rscript.exe'
$env:LC_ALL = 'English_United States.utf8'
# Default PostgreSQL tools: C:/Program Files/PostgreSQL/17/bin.
# If installed elsewhere, set this to the actual local tools directory:
# $env:PG_BIN_DIR = 'C:/Program Files/PostgreSQL/17/bin'
npm.cmd run integration:synthetic -- "$r"

# Optional visual review of the saved AFTER state, separate from pilot port 4173:
npm.cmd run dashboard:synthetic
# Open http://127.0.0.1:4174 ; Ctrl+C stops the synthetic dashboard.

# Regression checks actually run:
npm.cmd run test:dashboard
npm.cmd run test:analysis
npm.cmd run test:pilot
npm.cmd run test:collector
npm.cmd run check
```

The runner uses installed `initdb.exe`/`pg_ctl.exe` to create a cluster in a new
temporary directory, selects an unused loopback port, and creates only
`checkpoint4_synthetic` there. The project role lacks CREATEDB; it was not
granted privileges. No administrator password is required for this independent
cluster. Loopback-only trust authentication is restricted to the short-lived
synthetic cluster, which contains no genuine data or credentials. The runner
uses explicit connection settings to that new port/database, not the project's
PGDATABASE or existing PostgreSQL server. It never writes project credentials
into evidence, process arguments or the temporary cluster.

The initial command-sandbox attempt could not create PostgreSQL's Windows
restricted token. An unsandboxed run exposed a Windows helper pipe stall; the
runner now suppresses helper stdio to avoid inherited-pipe blocking. That
interrupted disposable server was stopped/removed before the successful runs.
Ordinary PowerShell reproduction uses the normal Windows user context; no
execution-policy, existing PostgreSQL configuration or role change is needed.

## Files and isolation

- `scripts/checkpoint4-integration.cjs`: orchestration and assertions.
- `analysis/integration/fixture.json`: explicitly synthetic new-listen fixture.
- `analysis/integration/inputs/{before,after,duplicate}/synthetic/`: SQL aggregates
  and synthetic metadata; no genuine account inputs.
- `analysis/integration/{before,after,duplicate}/synthetic/`: five R figures,
  aggregate tables, interpretation and R session record for each stage.
- `analysis/integration/{before,after,duplicate}/dashboard-evidence.json`: API,
  client-renderer and figure checks for each stage.
- `analysis/integration/results.json`: totals, provenance checks, actual UTC
  execution timestamps and confirmed disposable-cluster cleanup.

The integration outputs may be regenerated; this is a reproducible demonstration,
not immutable/WORM evidence. Original pilot input/output directory hashes were
checked before and after and were unchanged. The integration runner never
connects to the genuine project database. Existing DB-backed regression tests
use their own isolated synthetic fixtures; they do not change genuine records.
The disposable cluster is stopped and removed after each successful run; no
PostgreSQL data directory or log is kept in the repository.

The original pilot exporter still enforces the archived final report identity
and totals. It has no synthetic bypass: only its query execution helper was
shared. R explicitly labels synthetic outputs and requires a `synthetic`
directory component. Default dashboard/analysis remain pilot-only; synthetic
mode explicitly selects a separate output path and rejects pilot-labelled
tables. A synthetic-mode regression checks that rejection. The pilot forecast
and its original five charts remain intact.

## Checks actually run and remaining gaps

The final integration command passed all before/after/duplicate assertions,
15 figure HTTP responses (five per stage), three client-rendered totals and
all provenance hash checks. Cleanup was confirmed. TypeScript build/check,
six dashboard tests, two SQL-analysis tests, 12 pilot tests and 22 collector
tests passed. R analysis was actually executed at every stage, with its session
record and labelled PNGs saved. Pilot API regression still reports 566 listens.
The original R ranking self-test, pilot output assertions, forecast self-test
and forecast output checks also passed after the integration. The synthetic
hourly chart was visually inspected as a saved PNG. A final privacy scan of
60 pending text files found no configured secrets or real cohort identifiers;
the only raw fixture is explicitly fictional. Git whitespace checks passed,
and no changes were staged.

**Remaining limits:** automated real-browser layout/interaction checks were
unavailable. The student's manual review above confirms the displayed synthetic
metrics; it does not claim exhaustive interaction or accessibility testing.
Use the optional port-4174 command above for further review.
This does not test live API availability, rate limits, pagination or
as-of-live recovery. No live network collection occurred. Three synthetic
events cannot support the 24-hour forecast evaluation, so synthetic mode
deliberately does not display or score the pilot forecast. No assessed outcome,
approval or fresh-source demonstration is inferred.

The original demonstration was left local for review without staging, commit
or push. After manual confirmation, the student authorised a Checkpoint 4
commit and push to `origin/main`; that review/publishing step is separate from
the synthetic execution log. No history rewrite, live collection or changes to
genuine pilot/assessed records are part of either step.
