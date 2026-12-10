# Checkpoint 3 forecast draft — 10 December 2026

**Pilot — feasibility only.** Retrospective demonstration; not assessed
collection or evidence of reliable live forecasting. No commit exists for this
pending analysis/dashboard work; base history remains
`8a42aa381ce3f3d7d64b99baabc73085d7363839`. This document does not backdate an
assessed checkpoint or establish university approval.

## Fixed design, information timing and coverage

Target: one next-hour listen count for the entire cohort, not one per account.
The original 24 counts sum to 566. Hour indices are zero-based elapsed hours
from 1 December 2026 16:56:29.562 UTC, not wall-clock calendar-hour bins.
Training period: hours 0–17; test period: hours 18–23, strictly in time order.
Lagged features for target hour t are counts at t−1, t−2, t−3 for **both** fitted
models. The first three training targets lack those lags, leaving **15 fitted
training rows** (hours 3–17). All **six test rows** are eligible; zero test rows
were excluded. Persistence uses lag 1 but is evaluated only on the same common
eligible rows as the fitted models.

Settings were written before calculating test errors and were not tuned after
seeing them:

- Persistence: previous observed hour's count.
- Ridge: training-only predictor means and sample SDs; zero SD replaced with 1.
  Minimise training sum of squared errors + **10 × sum of squared slopes**.
  Unpenalised intercept; λ=10. Closed-form base-R linear algebra, no glmnet or
  test-dependent standardisation. This definition fixes the penalty scale.
- Shallow regression tree: recommended R package `rpart` **4.1.27**, method
  `anova`, maximum depth 2, minsplit 6, minbucket 3, cp 0.01, xval 0,
  maxsurrogate 0 and usesurrogate 0. No cross-validation, pruning search or
  selection on test performance. See the [official control documentation](https://stat.ethz.ch/R-manual/R-devel/library/rpart/html/rpart.control.html).
- Negative fitted predictions are clipped to zero for both fitted methods;
  predictions remain continuous expected counts, without rounding before errors.

One training fit is frozen for the entire test period. A prediction at t may
use preceding **observed** test counts, but not the current/future outcome.
This is rolling one-step evaluation with observed lags, not a six-step recursive
forecast made at the train/test boundary. No fit incorporates test outcomes.

`hourly_coverage.csv` marks these hours as known **retrospectively**, based on
the existing archived final report: all 20 accounts completed reconciliation,
coverage checkpoints reached the end and no unresolved recorded gaps remained.
Its archive hash must match the existing aggregate metadata. The coverage
exporter reads only this permitted archived report, never the private database.
Unknown target coverage excludes that target; unknown lag coverage excludes
targets needing that lag. No interpolation or NA-to-zero substitution occurs.
Synthetic tests distinguish genuine known zero counts from unknown intervals.

These are reconciled counts, **some recovered after the original forecast
time**, including missed polls/outage recovery. No per-hour first-availability
claim or as-of-live reconstruction is made. An actual live system would need
counts available by prediction time and its own availability/coverage policy.

## Actual results

All methods were evaluated on the same six target hours, with errors measured
in **listens**:

| Method | MAE | RMSE |
| --- | ---: | ---: |
| Persistence | 7.833333 | 9.478045 |
| Ridge, λ=10 | 7.881273 | 9.830620 |
| Shallow tree | 10.000000 | 12.969516 |

Persistence is best on both measures for this tiny split. The fitted models
do not demonstrate improvement. Six test hours from one selected 24-hour window
cannot establish reliable live performance, seasonality, generalisation or
statistical superiority. No confidence interval, significance claim or model
selection for assessed collection is inferred. Composite identity ambiguity,
artist-independent target counting and source/reconciliation limitations remain.

## Windows reproduction

From the project root, with the existing permitted pilot aggregates:

```powershell
$r = Join-Path $env:LOCALAPPDATA 'Programs/R/R-4.6.2/bin/Rscript.exe'
$env:LC_ALL = 'English_United States.utf8'
& $r --version
node scripts/export-pilot-coverage.cjs
& $r analysis/forecast.R --self-test
& $r analysis/forecast.R analysis/inputs/pilot analysis/outputs/pilot
& $r analysis/check-forecast.R
& $r analysis/analyse.R --self-test
& $r analysis/check-outputs.R
npm.cmd run test:dashboard
npm.cmd run test:clean-dashboard -- "$r"
npm.cmd run dashboard
```

Verified full executable path:
`C:\Users\user\AppData\Local\Programs\R\R-4.6.2\bin\Rscript.exe`.
R version 4.6.2 includes recommended package rpart in this installation. No new
package installation, execution-policy change, credentials or PostgreSQL access
is required by these commands. Use the README's lookup instructions if R lives
elsewhere. This forecast script explicitly accepts pilot inputs only; assessed
inputs require separately reviewed design/coverage evidence and remain separate.

## Artefacts and executed checks

New outputs under `analysis/outputs/pilot/`:

- `forecast_predictions.csv`: six actuals and three predictions per target hour.
- `forecast_metrics.csv`: common evaluation-row count and errors.
- `forecast_eligibility.csv`: all 24 hours, coverage, period and exclusions.
- `forecast_design.csv`: actual row counts and fixed settings.
- [forecast_actual_predicted.png](../../analysis/outputs/pilot/forecast_actual_predicted.png):
  actual vs three methods, visually inspected after generation.
- `forecast_notes.txt` and `forecast_R-session.txt`: limitations and runtime.

The existing five analysis charts are retained. The new forecast panel uses a
separate `/api/pilot/forecast` endpoint and sixth figure, so missing forecast
outputs do not disable the original dashboard. All forecast tables, text and
views carry **Pilot — feasibility only**. Dashboard requests never fit models,
call the API or read private database rows.

Executed R checks: future-count invariance across every test target (changing
the current or any future target cannot affect its already-issued prediction),
frozen Ridge/tree fits under altered test outcomes, common eligible rows,
unknown-coverage exclusions, known zero handling, constant-count forecasts,
independently recomputed output errors and the original ranking/output checks.
Four dashboard tests and the expanded clean-copy reproduction passed. Clean
reproduction copies only permitted aggregates and scripts and regenerates the
original five figures plus forecast without private settings. Browser rendering
remains unverified because the automation host was previously unavailable.

Changes: `analysis/forecast.R`, `analysis/check-forecast.R`,
`scripts/export-pilot-coverage.cjs`, `analysis/inputs/pilot/hourly_coverage.csv`,
the seven forecast outputs, dashboard server/client/test, clean-copy script,
README and dated AI-use record. No live collection, database changes, staging,
commit, push or history rewrite was performed. Review remains required.
