# Checkpoint 3 — local review preparation, 11 December 2026

**Pilot — feasibility only.** Retrospective cohort count forecast and aggregate
dashboard; not assessed collection or a claim of reliable live performance.
This record follows the [10 December forecast design](checkpoint-3-forecast-draft-2026-12-10.md).
The model settings and scores are unchanged.

## Review changes

Forecast predictions display two decimal places in the dashboard only. Saved
CSV predictions retain full precision and MAE/RMSE use those original values.
A non-mutation test verifies this distinction. Hours 0–2 are explicitly labelled
**Not enough previous hours.** Those hours are training warm-up exclusions,
not invented zero counts. Unknown target/lag coverage retains its own reason.
The general **Regenerate offline** section now includes both R analyses and
their checks, including the forecast. The original five charts are retained;
the forecast is a separate sixth figure.

## Unchanged forecast findings

Training period: first 18 hourly bins; **15 fitted rows** after excluding the
three lag warm-up targets. Test period: final six bins; **six test rows** and
zero test exclusions. Each fitted method uses lags 1/2/3 with no future inputs
or refitting on test outcomes. Settings remain Ridge lambda 10 (training-only
scaling) and tree maximum depth 2, minsplit 6, minbucket 3, cp .01, xval 0.

| Method | MAE, listens | RMSE, listens |
| --- | ---: | ---: |
| Persistence | 7.833333 | 9.478045 |
| Ridge | 7.881273 | 9.830620 |
| Shallow tree | 10.000000 | 12.969516 |

**Persistence is lowest on both MAE and RMSE** for this split. Six test hours
cannot establish reliable live performance. These are reconciled counts; some
events were recovered after their original forecast times. This is event-time
retrospective evaluation, not a reconstruction of data available live then.

## Exact Windows commands

From the repository root:

```powershell
$r = Join-Path $env:LOCALAPPDATA 'Programs/R/R-4.6.2/bin/Rscript.exe'
$env:LC_ALL = 'English_United States.utf8'
& $r --version
& $r analysis/analyse.R --self-test
& $r analysis/check-outputs.R
& $r analysis/forecast.R --self-test
& $r analysis/forecast.R analysis/inputs/pilot analysis/outputs/pilot
& $r analysis/check-forecast.R
npm.cmd run test:dashboard
# After staging the reviewed code and permitted evidence:
npm.cmd run secrets:check
npm.cmd run test:staged-checkpoint -- "$r"
npm.cmd run dashboard
# http://127.0.0.1:4173 ; Ctrl+C stops this local dashboard.
```

The staged verifier extracts the **Git index**, not working-tree files, into
a fresh temporary directory. It rejects private-file paths and symlinks, does
not copy `.env`, mappings, logs, installed dependencies or private histories,
and does not inherit database credentials. R runs with `--vanilla` and the
Windows UTF-8 locale. It regenerates coverage from the already-permitted
archived aggregate report, all five original figures and the forecast; runs
R self-tests/output checks, dashboard tests, independent ranking checks and
the nested clean-copy check; confirms unchanged full-precision metric rows;
and verifies forecast metrics, six predictions, formatter and PNG HTTP routes.
It deletes only its own verified temporary directory. Node and the installed
R/rpart runtime are prerequisites; PostgreSQL is not used by this verification.

## Evidence and remaining gaps

Prediction, metric, eligibility and design CSVs and the labelled forecast chart
are under `analysis/outputs/pilot/`. The full existing aggregate analysis,
dashboard, permitted inputs and related tests are included with this checkpoint
because they were previously uncommitted prerequisites. Private database rows
and all ignored local configuration remain excluded.

The earlier four-checkpoint table records historical working-tree gaps as of
10 December; this checkpoint's eventual commit resolves the uncommitted-code
gap for the included analysis/dashboard. No earlier commit, date or approval
is invented. The commit ID is reported separately after creation, avoiding a
self-referential hash in this document.

Remaining gaps: browser-rendered dashboard layout has not been verified because
the browser automation host was unavailable; HTTP/assets and JavaScript tests
cover the delivery paths. The original sitewide fresh-data demonstration is
still incomplete. Pilot/assessed inputs remain separate, and no assessed
listener-group input adapter or live forecast availability evaluation exists.
Review/approval is still required before treating anything as assessed work.
No live collection, database changes or push is part of this checkpoint task.

## Executed verification on 11 December

The index-only clean-copy verification passed: original R self-test and eight
labelled-table checks; forecast future-count/frozen-fit/coverage checks; forecast
metric recomputation; five dashboard tests; independent ranking verification;
nested credential-free reproduction; and successful forecast metrics/chart and
formatter HTTP responses. Regenerated full-precision metric rows exactly matched
the staged metric evidence. No private settings or PostgreSQL were used.

The staged secret scan passed for the 58 checkpoint files with no configured
secret values, cohort usernames or recognised credential patterns. Git's staged
whitespace check initially identified trailing spaces in R-generated session
records; session export now trims trailing whitespace without changing scoring.
The cleaned records and generator changes are included in the final verification.
