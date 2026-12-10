# Draft analysis checkpoint — 10 December 2026

**Pilot — feasibility only. Draft for review; not assessed evidence.**
The completed event window remains 1 December 2026 16:56:29.562 UTC to
2 December 2026 16:56:29.562 UTC, end exclusive. No collection was restarted.
The original 566-event operational count, including both flagged composite
identities, is retained. Amendment/results approval is not inferred from this
analysis. The earlier 6 December cutoff is not extended by this document.

## Actual findings

R 4.6.2, using the saved aggregate inputs, gives:

| Ranking | First artist, using observed source credit | Result |
| --- | --- | --- |
| Total listen credits | James Taylor, `107d0c22-d051-4d98-8206-4e14de02132a` | 18 credits; 3.1802% of 566 eligible listens |
| Equal active-account weight | Indila, `eee14992-d2ab-4c46-b1e2-51080504ba50` | Mean within-account share 6.6667%; two total listens, joint total rank 27 |

James Taylor's equal-account share is 0.9302%, rank 17. Each of the 15 active
accounts receives equal weight in the second method; five zero-listen accounts
are excluded. The pooled ranking weights high-volume accounts more strongly.
The difference demonstrates sensitivity to that choice within this selected
group: a small account's concentrated listening can carry more weight under
equal weighting. Neither ranking estimates general popularity or proves
feasibility. Possible shared ownership means accounts are not proven independent
people. Artist names were checked using only whole-cohort aggregate source
credits, without external lookups or exporting listening histories.

The R sensitivity table still reports 455 changed/excluded keys without the
largest contributor, 453 with equal weighting and 431 with mapped IDs only.
Those counts include low-frequency tied ranks shifting and keys disappearing;
they are not magnitudes of substantive change.

## Five regenerated and inspected charts

All show **Pilot — feasibility only** and use aggregate evidence:

1. [Hourly activity](../../analysis/outputs/pilot/hourly_activity.png): 24 equal
   elapsed-hour bins, not a comparison of two partial calendar days.
2. [Account contributions](../../analysis/outputs/pilot/account_contributions.png):
   pseudonyms only; zero contributors retained.
3. [Identifier coverage](../../analysis/outputs/pilot/identifier_coverage.png):
   471 mapped, nine submitted-only, 86 missing artist-ID listens.
4. [Ranking sensitivity](../../analysis/outputs/pilot/ranking_sensitivity.png):
   the original top 15 keys under all four ranking methods.
5. [Top-10 artists](../../analysis/outputs/pilot/top10_artists.png): horizontal
   bars of total artist listen credits with counts and tied competition ranks.

An eligible stored event counts once as a listen. A collaboration contributes
once to each distinct available artist ID. Unresolved credit strings stay
separate; matching names never merge artist entities. Artist percentages can
therefore sum above 100%. Competition ranks retain ties (1,1,3). Exactly ten
bars are selected by descending count then artist key, so a tie across the
cutoff is explicitly truncated for display. Full keys remain in
[top-10 table](../../analysis/outputs/pilot/top10_artists.csv).

Only unambiguous observed credit strings are used as display labels; a source
credit may still describe a collaboration and is not a canonical name claim.
Three displayed IDs have multiple observed credit strings and retain MBID
labels. Counts and identities are unchanged by display naming.

## Commands actually run and verification

From the repository root in PowerShell:

```powershell
$env:LC_ALL = 'English_United States.utf8'
$r = Join-Path $env:LOCALAPPDATA 'Programs/R/R-4.6.2/bin/Rscript.exe'
& $r --version
& $r analysis/analyse.R --self-test
& $r analysis/analyse.R analysis/inputs/pilot analysis/outputs/pilot
& $r analysis/check-outputs.R
node analysis/verify-scores.cjs
```

The self-test passed, including tied ranks, zero-score exclusion, rank reversal
and deterministic chart selection at a tie. Offline output assertions passed
for all eight labelled tables, five PNG files, totals and ranking leaders.
The full run generated five PNGs
without warnings; all five were visually inspected for legibility and labels.
The independent Node sensitivity cross-check and Git whitespace check passed.
A privacy/credential scan of 29 pending text files found no configured secret
values, cohort usernames or recognised credential patterns. Generated table
columns were reviewed: no usernames, raw response bodies, tracks or individual
event timestamps are exported. PNG labels were inspected visually.
The following companion tables are generated: `ranking_comparison.csv`,
`ranking_changes.csv`, `ranking_leaders.csv`, `top10_artists.csv`,
`verified_totals.csv`, `account_contributions.csv`, `hourly_activity.csv` and
`identifier_coverage.csv`. Every table now carries its dataset label. Session
information and interpretation text also carry the label.

The README includes PATH discovery, the verified per-user fallback, recursive
installation lookup and the session-only UTF-8 locale fix. PowerShell execution
policy and persistent PATH are unchanged. No additional R packages are needed.

## Changed files and limits

This draft changes `README.md`, `analysis/README.md`, `analysis/analyse.R` and
`docs/ai-use/2026-12-10.md`; adds this checkpoint and
`analysis/inputs/pilot/artist_labels.csv`; and regenerates
`analysis/outputs/pilot/` (five PNGs, eight labelled tables, interpretation text
and session information). Existing foundation changes remain pending separately.
Also added `analysis/check-outputs.R` and the reproducible display-evidence query
`analysis/sql/pilot-artist-labels.sql` (pilot UUID plus equal-weight leader MBID).
`analysis/verify-scores.cjs` received a message correction to clarify that its
independent check does not execute R; its ranking calculation is unchanged.
Private mappings, usernames, credentials and individual histories are excluded.
Only a read-only aggregate label lookup touched PostgreSQL; no records changed.
No live collection, staging, commit or push was performed.

Review is still needed before report submission. Composite ambiguity,
first-observed metadata, missing/submitted IDs, arrivals after reconciliation,
similarity-based cohort selection and dominance limit interpretation. R code
does not yet have approved assessed listener-group inputs. The earlier sitewide
fresh-data demonstration remains incomplete; these pilot charts do not fulfil it.
