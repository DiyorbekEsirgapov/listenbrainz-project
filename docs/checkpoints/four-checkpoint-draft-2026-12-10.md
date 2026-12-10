# Draft four-checkpoint evidence table — 10 December 2026

**Pilot — feasibility only.** This is a proposed evidence grouping for review,
not a claim that the university has approved four new checkpoints. Commit IDs
below were read from the actual local history. No commit was made for this work.

| Draft checkpoint | Actual commit evidence | Reproduction / run commands | Checks actually executed | Remaining gaps |
| --- | --- | --- | --- | --- |
| 1. Foundation, schema and manual sitewide collector | `101118a052f2dd252a9fbf57c395084d285de9e0` (submission preparation); collector implementation `0b99104967e26fde27686070160ebaba54d05be9e0` | `npm.cmd run test:collector`; `npm.cmd run db:verify`; stored evidence: `docs/checkpoints/checkpoint-1.md` | 22 collector tests; 80 schema checks passed again on 10 December | Live fresh-data demo remains incomplete: source returned October statistics collected in November. Tests do not resolve source freshness. No live request was made now. |
| 2. Isolated 24-hour listener-group feasibility pilot | `8a42aa381ce3f3d7d64b99baabc73085d7363839` | `npm.cmd run test:pilot`; read `docs/pilot/2026-12-02-module-leader-summary.md` and archived final JSON. Do not restart pilot commands. | 12 synthetic pilot tests passed again; prior final review contains read-only aggregate/coverage verification | Feasibility only; 17 failed requests, recovered missed polls, late arrivals and composite ambiguity remain documented limitations. Amendment/results approval and assessed collection are not established by this checkpoint. |
| 3. SQL aggregates and reproducible R analysis | **No commit yet.** Pending working tree based on `8a42aa381ce3f3d7d64b99baabc73085d7363839`; that base does not contain the analysis | `npm.cmd run test:analysis`; R commands below; `node analysis/verify-scores.cjs` | Two analysis tests, R self-test and offline output assertions passed; prior five-chart visual review recorded in analysis draft | No committed analysis checkpoint. Two flagged events remain included in operational 566 total. Artist identity/selection/weighting limits remain. No approved assessed listener-event input adapter exists. |
| 4. Local aggregate dashboard and clean reproduction | **No commit yet.** New pending dashboard files; no deployment or publication commit | `npm.cmd run dashboard`; `npm.cmd run test:dashboard`; `npm.cmd run test:clean-dashboard -- "$r"` | Three dashboard tests passed; fresh allowlisted copy regenerated five figures and served all dashboard routes with no private configuration; TypeScript check/build passed | Browser automation host unavailable, so rendered browser interaction/layout has not been verified. HTTP/content and static source checks passed. This is a draft local dashboard, not an assessed-data demo or deployed service. |

## Windows commands

Use the repository root as the working directory:

```powershell
$r = Join-Path $env:LOCALAPPDATA 'Programs/R/R-4.6.2/bin/Rscript.exe'
$env:LC_ALL = 'English_United States.utf8'
& $r --version
& $r analysis/analyse.R --self-test
& $r analysis/analyse.R analysis/inputs/pilot analysis/outputs/pilot
& $r analysis/check-outputs.R
node analysis/verify-scores.cjs
npm.cmd run test:dashboard
npm.cmd run test:clean-dashboard -- "$r"
npm.cmd run dashboard
# Open http://127.0.0.1:4173 in a browser; Ctrl+C stops this dashboard.
```

The installed full executable is
`C:\Users\user\AppData\Local\Programs\R\R-4.6.2\bin\Rscript.exe`.
The root README also shows PATH discovery and other installation lookup.
No execution-policy change is required. Node.js 24+ and R are software
prerequisites; neither RStudio nor R packages are required.

The existing DB-backed regression commands were also run:

```powershell
npm.cmd run test:analysis
npm.cmd run test:pilot
npm.cmd run test:collector
npm.cmd run db:verify
npm.cmd run check
```

Those regression checks require local PostgreSQL and private database settings;
they use isolated synthetic fixtures and do not collect live data. In contrast,
R plotting, dashboard serving and clean-copy verification do not need PostgreSQL,
`.env`, cohort mappings, logs, API responses or individual event histories.

## Actual aggregate results and five figures

The dashboard reads generated R aggregate tables and images in
`analysis/outputs/pilot/`, never the private database. It shows 566 unique
eligible listens, 15 contributing accounts, 379 artist entities and 86 listens
missing artist IDs. It presents account contributions, elapsed-hour activity,
identifier coverage, top ten artists and ranking sensitivity. Every view is
labelled **Pilot — feasibility only**. Missing/invalid tables show regeneration
commands instead of invented numbers; a missing figure shows a local message.
Only explicitly allowed dashboard assets and figure names are served.

The R outputs rank James Taylor first by total credits (18/566, 3.1802%).
Indila ranks first with equal active-account weighting (6.6667%; two total
credits, joint total rank 27). Equal weighting averages each of the 15 active
accounts' artist share and can amplify the influence of concentrated listening
on quieter accounts. It changes the question, not the underlying events. Names
are observed source credits tied to artist IDs, not canonical-name verification.

Five distinct, nonempty PNG files were verified by SHA-256 in dashboard tests,
and all five were regenerated in the credential-free temporary copy:

- `analysis/outputs/pilot/hourly_activity.png`
- `analysis/outputs/pilot/account_contributions.png`
- `analysis/outputs/pilot/identifier_coverage.png`
- `analysis/outputs/pilot/ranking_sensitivity.png`
- `analysis/outputs/pilot/top10_artists.png`

The hourly comparison uses 24 equal elapsed-hour bins, not the pilot's two
partial UTC calendar days. Tied artist ranks and collaboration credit rules are
documented in [the analysis draft](analysis-draft-2026-12-10.md).

## Clean-copy boundary and outstanding evidence

`scripts/verify-clean-dashboard.cjs` creates a new temporary directory and
copies an explicit allowlist: four dashboard assets, the R scripts and six
permitted aggregate CSV inputs. It starts without generated outputs, has no
`.env` or private cohort files, does not inherit PG credentials and runs R with
`--vanilla` to ignore personal startup configuration. It regenerates and checks
outputs, starts the loopback-only dashboard, verifies metrics/page/five image
responses, then removes only its own temporary directory.

This verifies a clean **working-tree copy**, not a clone of the current committed
repository: dashboard/analysis files are still pending, so a clone at current
HEAD cannot reproduce them yet. Keep those safe aggregates with the eventual
reviewed change. Optional artist-label aggregates supply readable observed
credits; without them R uses ID labels and does not need private histories.
Refreshing aggregate exports from PostgreSQL is a separate private operation,
not required to reproduce this saved pilot dashboard.

No live collection, assessed collection, Git staging, commit, push or history
rewrite was performed. No university approval, elapsed data collection or
missing commit was invented. Approval and source/identity/coverage limitations
remain open; this table does not backdate completion.

Machine-readable executed checks and five figure hashes are recorded in
[dashboard verification](dashboard-checks-2026-12-10.json).

Subsequent Checkpoint 3 draft work adds a retrospective next-hour forecast;
see [fixed design and executed forecast checks](checkpoint-3-forecast-draft-2026-12-10.md).
It remains uncommitted. The original five charts are retained, with a separate
sixth forecast chart/panel. The expanded dashboard suite has four passing tests;
earlier three-test results above describe the pre-forecast dashboard.
