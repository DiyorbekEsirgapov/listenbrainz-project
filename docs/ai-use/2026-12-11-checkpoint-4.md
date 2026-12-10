# AI-use record — Checkpoint 4, 11 December 2026

The assistant implemented an explicitly synthetic end-to-end integration runner
using a new temporary PostgreSQL cluster and disposable database. It reused
the existing response validator, transactional store/provenance triggers,
parameterised SQL aggregates, R analysis and dashboard renderer. Fictional
event times, accounts and payloads are labelled synthetic; actual run timestamps
come from execution. No live data or administrator credentials were used.

Actual totals were 2 before, 3 after one new listen, and 3 after its duplicate.
One event retained two requests/sightings with valid JSONB hashes. SQL and R ran
at all three stages; dashboard HTTP and the actual client JavaScript in a minimal
DOM harness showed the same totals. This is not claimed as browser visual review.
The original pilot input/output hashes remained unchanged; the disposable
cluster was stopped and removed. The initial sandbox restricted-token failure
and Windows helper pipe stall were resolved and are documented honestly.

Executed regression checks: TypeScript build/check, six dashboard tests,
two SQL-analysis tests, 12 pilot tests and 22 collector tests. No genuine records
were changed; regression fixtures are isolated. Synthetic mode rejects pilot
labels. The new forecast is deliberately not evaluated on three synthetic
events. No collection, staging, commit or push occurred. Review instructions,
permitted synthetic artefacts and remaining gaps are in the dated checkpoint
record; no university approval or assessed completion is invented.

Final checks also passed for original R analysis/forecast self-tests and output
assertions. The generated synthetic hourly PNG was visually inspected. The
pending-file privacy scan covered 60 text files with no configured secret or
real cohort matches; the raw fixture is fictional and explicitly labelled.
Git whitespace checks passed. No staged changes or disposable cluster remained.

## Subsequent user-confirmed review and publication request

The student reported visually checking their synthetic dashboard in a browser:
3 unique listens, 2 contributing accounts, 1 artist and 0 missing artist IDs.
The checkpoint record now attributes this manual evidence to the student and
links the saved after-state totals and integration log proving 2 → 3 → 3.
The original machine log is preserved; its browser limitation describes only
the earlier automated run. No assistant browser verification or screenshot was
invented. The student then explicitly requested review, staging of Checkpoint 4
files only, secret/private-data checks, a local commit and push to origin/main.
