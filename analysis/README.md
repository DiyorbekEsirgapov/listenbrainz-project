# Listener-group SQL and R analysis foundation

**Pilot — feasibility only.** This is offline analysis of the completed pilot,
not assessed collection. No collection command is needed below. Original pilot
records, private evidence and archived reports are unchanged.

## Reproduce on Windows

From the repository root, with Node dependencies and PostgreSQL available:

```powershell
npm.cmd ci
npm.cmd run test:analysis
npm.cmd run test:pilot
npm.cmd run test:collector
npm.cmd run db:verify
npm.cmd run analysis:export -- a6134bc9-0880-4113-8bab-3cd217cfcdde
node analysis/verify-scores.cjs
Rscript.exe analysis/analyse.R --self-test
Rscript.exe analysis/analyse.R analysis/inputs/pilot analysis/outputs/pilot
```

If R is installed without PATH registration, replace `Rscript.exe` with its
actual full executable path, prefixed by PowerShell's `&` call operator.
Base R is the only R dependency: no package installation, API key, network
request or database connection is needed by the R script. PostgreSQL credentials
are read privately by the exporter from the existing ignored `.env`.

**Execution status, 10 December 2026:** build, two new analysis tests, 12 pilot
tests, 22 collector tests and 80 schema checks passed. The actual read-only
export verified 566 listens, 15 contributors, 379 artist entities, 86 missing
artist-ID listens, 471 mapped-ID listens and largest contribution 140 against
the archived final report. Account totals and the exact window also matched;
the 24 hourly bins sum to 566. Both ambiguous events remain included.
R was initially unavailable. Later on 10 December, stable 64-bit R 4.6.2 was
installed per-user from CRAN after verifying its published installer fingerprint.
The R self-test and full pilot analysis then passed. All five PNG charts were
generated and visually inspected with the **Pilot — feasibility only** label.
Additional R assertions verified totals, 24 hourly bins, coverage, 456 ranking
keys and all three sensitivity counts against the existing evidence.

The installed executable is available without a persistent PATH change:

```powershell
$rExecutable = Join-Path $env:LOCALAPPDATA 'Programs/R/R-4.6.2/bin/Rscript.exe'
# This shell inherited a Unix locale; use a Windows UTF-8 locale for this session.
$env:LC_ALL = 'English_United States.utf8'
& $rExecutable --version
& $rExecutable analysis/analyse.R --self-test
& $rExecutable analysis/analyse.R analysis/inputs/pilot analysis/outputs/pilot
```

The first run with inherited `C.UTF-8` locale failed to read UTF-8 aggregate
files. The session-local locale above resolved it without changing execution
policy, database contents or analysis source code. No packages or RStudio were
needed. Only the existing aggregate files were used; no exporter/database tests
or live collection were run during installation verification. Actual R session
details are saved in `outputs/pilot/R-session.txt`.

## Data contract and separation

`sql/pilot-aggregates.sql` contains named, parameterised SELECT queries for
unique-listen totals/ID coverage, pseudonymous account contributions (including
zero contributors), 24 hourly bins and artist scores. The TypeScript adapter
runs them in one `REPEATABLE READ READ ONLY` transaction: a consistent database
view that cannot modify permanent tables. Requests/sightings are never joined
into listen counts; one stored event counts once under the archived composite
identity rules. Schema permissions and the original half-open window remain in
force. Tests use session-private temporary tables; no real rows are deleted.

The exporter explicitly selects the archived pilot UUID and writes only
`inputs/pilot/`. It refuses an incomplete pilot or a baseline mismatch. The
archive SHA-256 in metadata identifies the exact comparison file. No usernames,
account UUIDs, tracks, raw bodies, event IDs, per-account artist matrices or
individual event timestamps are exported. Artist MBIDs and unresolved artist
credit strings occur only in whole-cohort aggregate rankings. Account totals
and hour totals are separate tables, never an account-by-hour history.

The R input contract is version 1, comprising:

| File | Fields |
| --- | --- |
| metadata.csv | contract_version, dataset_kind (`pilot` or `assessed`), label, start_utc, end_utc, accounts, archive_verified, archive_sha256 |
| summary.csv | unique_listens, contributing_accounts, missing_artist_ids, mapped_listens, flagged_listens, artist_entities, largest_contribution |
| accounts.csv | pseudonym, listens, missing_artist_ids |
| hourly.csv | hour_index (0-based elapsed full/last partial hours), listens |
| artists.csv | artist_key, identity_kind, label, listens, without_largest, equal_account_share, mapped_listens |

For future **approved** assessed inputs, a separate read-only adapter must emit
the same contract into `analysis/inputs/assessed/` from its actual schema. There
is no assessed listener-event schema yet; this work does not invent one or use
sitewide snapshots as listener events. The unchanged R command will then be:

```powershell
# Only after a separately approved assessed aggregate export exists:
Rscript.exe analysis/analyse.R analysis/inputs/assessed analysis/outputs/assessed
```

Dataset kind determines the label. Pilot inputs always produce **Pilot —
feasibility only** labels. Do not relabel pilot files as assessed. Generated
tables, five PNG charts, interpretation text and R session information go to
the explicitly separate output directory. The R script validates totals,
nonnegative scores, unique artist keys and hourly continuity before plotting.
Output folders may be regenerated; dated pilot archives cannot be overwritten
by these commands.

The final component of both directory paths must match `dataset_kind` (pilot or
assessed); input and output directories must differ. This guards against writing
pilot charts into an assessed output directory by accident.

## Ranking interpretation

The original ranking combines available artist MBIDs (mapped preferred by the
existing parser, otherwise submitted) and separate unresolved credited-name
keys. A name is not merged with an MBID or another differently credited string.
Identified artists are labelled with their MBID rather than guessing a canonical
name from collaboration credits. An unresolved string is not proof of one
artist entity. Multi-artist listens count once per distinct available ID; each
listen still counts once in the 566-listen denominator. Thus artist shares may
sum above 100%.

| Variant | Score/share denominator |
| --- | --- |
| Original | Artist listen credits / all 566 eligible listens |
| Exclude largest | Remove P09's 140 listens; credits / remaining 426 listens. Ties for largest use pseudonym ascending. |
| Equal active accounts | Mean of each account's artist credits / its total eligible listens, across all 15 active accounts. Missing-ID listens remain in account denominators; five zero-listen accounts are excluded. |
| Mapped IDs only | Mapped-ID credits / 471 listens containing mapped artist IDs; submitted-only IDs and unresolved names excluded. |

R computes competition ranks (1,1,3 for ties), exports every key's original and
variant ranks, shares, rank changes and absent markers in
`ranking_comparison.csv`. Positive change means improvement. Zero-score keys
are absent, not assigned a misleading last rank. `ranking_changes.csv` counts
changed or excluded keys. It also outputs verified totals, account contributions,
coverage and hourly tables. The mapped-ID comparison changes both coverage and
population; it is not a correction of the original totals.

An independent Node calculation from the actual exported scores, recorded in
`verification-2026-12-10.json`, finds 456 original ranking keys (379 IDs plus 77
unresolved credited strings). Excluding the largest changes/excludes 455 keys
(80 absent); equal weighting changes 453 (none absent); mapped-only changes/
excludes 431 (85 absent). The original top ID remains top without P09 and in
mapped-only ranking, but equal weighting changes the top ID. These are aggregate
cross-checks; the JSON lists the top IDs. The subsequent R execution independently
matched all three change counts in `outputs/pilot/ranking_changes.csv`.
Large counts of rank changes partly reflect tied low-frequency keys shifting
when other keys disappear; they do not imply large substantive effects.

The event window is 1 December 2026 16:56:29.562 UTC to 2 December
16:56:29.562 UTC, end exclusive. Hour 0 starts at that exact instant, including
fractional seconds; hour 23 ends at the exclusive window end. Compare these 24
equal-duration bins, not the two unequal partial calendar days. Reconciliation
provides coverage as of each final request; late source arrivals, composite
ambiguity, first-observed IDs, selection bias, possible shared account ownership
and contributor dominance remain limitations. No causal or representative
population claim, or feasibility conclusion from row count alone, follows.

## Draft analysis checkpoint and top-10 chart

See [the dated draft checkpoint](../docs/checkpoints/analysis-draft-2026-12-10.md).
`top10_artists.png` uses the original all-listen ranking: one credit per distinct
available artist MBID per listen, unresolved credited strings kept separately.
The ten highest scores are displayed with competition ranks. If the tenth place
is tied, artist-key byte order chooses exactly ten bars; it does not break the
statistical rank tie. The pilot's displayed top ten all have artist IDs.
`top10_artists.csv` preserves their full keys, scores and sensitivity ranks.

Optional `inputs/pilot/artist_labels.csv` is whole-cohort aggregate display
evidence, obtained through a read-only PostgreSQL query over existing events.
It covers the ten leading identified keys and the equal-weight leader. A
display name is included only when the artist ID has exactly one distinct
observed credit string across its pilot events; otherwise the MBID is shown.
These are **observed credits**, not externally verified canonical artist names;
names never control grouping or ranking. R checks the saved artist listen counts
against the existing aggregate input. No per-account artist counts or histories
are exported. This optional file is not required for future assessed data; ID
labels remain the fallback. New aggregate exports do not refresh this label
evidence automatically; mismatched saved counts are rejected by R.

The R results put James Taylor (observed credit, artist ID
`107d0c22-d051-4d98-8206-4e14de02132a`) first by total listens: 18/566, or
3.18%. His equal-account score is 0.9302%, rank 17. Indila (observed credit, ID
`eee14992-d2ab-4c46-b1e2-51080504ba50`) ranks first with equal account weighting:
6.6667%; her two listens rank joint 27th by totals. Equal weighting gives each
of 15 active accounts the same influence regardless of its listen count. This
changes the question from pooled listening volume to average within-account
share, allowing a low-volume account's concentrated listening to matter more.
It does not establish wider popularity or independent listener preferences.

## Next-hour cohort forecast

The original five figures are unchanged; `forecast.R` adds a separate sixth
chart and four labelled forecast tables. See the
[Checkpoint 3 forecast draft](../docs/checkpoints/checkpoint-3-forecast-draft-2026-12-10.md)
for the design fixed before test-error inspection, exact Windows commands,
Ridge penalty definition, shallow-tree settings, actual row counts, coverage
rules and metrics. The dashboard shows these outputs in its own pilot panel.
This is an event-time retrospective demonstration using reconciled counts,
including later recovery, not an as-of-live forecast evaluation.
