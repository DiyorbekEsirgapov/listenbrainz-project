# Listener-group feasibility pilot: evidence for the module leader

**Feasibility only; not assessed collection.** One 24-hour event window:
**1 December 2026 16:56:29.562 UTC–2 December 2026 16:56:29.562 UTC**, end
exclusive. It spans **two partial UTC days**, not two full days of collection.
The protocol finished at **2 December 17:07:38.926 UTC**. No collection was
restarted. Amendment/results approval remains required before assessed collection;
the cutoff remains **6 December**.

## Verified aggregate results

Independent read-only SQL matches all figures supplied for review:

| Measure | All original records | Excluding the two flagged records (sensitivity only) |
| --- | ---: | ---: |
| Contributing accounts | 15 of 20 | 15 of 20 |
| Unique eligible listens under current identity rules | 566 | 564 |
| Distinct identifiable artist MBIDs | 379 | 379 |
| Listens missing artist IDs | 86 (15.19%) | 84 (14.89%) |
| Distinct credited-name strings | 406 | 404 |
| Distinct unresolved credited-name strings | 77 | 75 |
| Largest account, P09 | 140 (24.735%, or 24.7% to one decimal) | 140 (24.823%) |
| 1 December, partial UTC day | 328 | 326 |
| 2 December, partial UTC day | 238 | 238 |

**564 is sensitivity only, not a corrected count.** The total remains 566.
No original record was edited, removed, merged or reclassified.

One saved-file discrepancy was found: `listener-group-latest.json` was still an
interim report from **2 December 10:50:00.129 UTC**, with 232 listens. It remains
unchanged. Use the [dated final report](listener-group-final-2026-12-02.json).
Exclusive file creation and a [SHA-256 manifest](listener-group-final-2026-12-02.integrity.json)
protect this archive; `pilot:report` writes only the separate latest path.
This is not WORM storage.

## The 17 unsuccessful requests and the power outage

There were **744 requests: 727 validated and 17 unsuccessful**, affecting 13
failed polls; two other polls succeeded on retry. No HTTP 429s or interrupted
request rows were recorded.

| Requests | Actual evidence | Retry and recovery |
| --- | --- | --- |
| 12 `INVALID_JSON` | HTTP 200, `text/html; charset=utf-8`, nonempty HTML rather than JSON, at 08:56:30.764–08:57:14.003 UTC on 2 December. Accounts P01, P05, P06, P09, P10, P13, P14, P15, P17, P18, P19, P20. | Each was attempt 1 in slot 32. The code does not retry non-transient HTTP-200 validation failures. All 12 intervals recovered in successful slot-33 polls at 09:26:33.544–09:27:19.622 UTC. The evidence does not establish why HTML was returned. |
| 3 `NETWORK_ECONNRESET` | P01, slot 42, requests R601/R602/R603, no HTTP response. | Attempts 1–3 all failed at 13:56 UTC. The failed interval recovered at 14:26:37.644 UTC in the next successful poll. |
| 2 `NETWORK_ECONNRESET` | P01, slot 43 R623 and slot 45 R664, no HTTP response. | Each attempt 1 failed; attempt 2 succeeded (R624 and R665). These polls completed, rather than remaining failed coverage gaps. |

The **user-confirmed power outage is separate evidence**. The database retains
**240 missed account-polls**: 12 scheduled slots (6–17) for all 20 accounts.
Their nominal windows span 1 December 19:26:29.562–2 December 01:26:29.562 UTC;
these are **not exact outage timestamps**, which were not supplied. Complete
queries recovered them at 02:07:51.806–02:08:38.273 UTC. No HTTP attempts exist
for these slots: they are not part of the 17 failures. Resets do not prove
another power outage or server outage.

All **253 recovered intervals** remain recorded: 240 missed polls plus 13 failed
polls. Recovery of event coverage does not erase missed collection timing.
Full pseudonymous request/retry/recovery details are in the
[read-only review evidence](listener-group-review-2026-12-02.json).

## What the two ambiguity flags mean

Safe event references **E01 and E02** both belong to **P16**. Each was retrieved
in R136 and again in final-reconciliation request R740. In both cases:

- The event second, recording MSID, credited artist and track text were unchanged.
- The only changed field was `track_metadata.mbid_mapping`: absent initially,
  present later, with one mapped artist ID.
- The stored sighting hashes match the original private response entries.
- The flag is `METADATA_VARIANT`; there were no same-response collision flags.

This is consistent with **mapping enrichment**, not proof of duplicate listens.
The payload hash changed; the composite identity did not. The broad ambiguity
metric includes metadata variants. General same-second identity uncertainty
remains because the source exposes no unique listen-event ID.

Coverage uses first-observed metadata: both records remain unresolved in that
measure despite later mapping evidence. No retrospective correction was made.
Exclusion sensitivity does not invent a revised matching rule.

## Live deduplication example

Safe reference **D01**, account **P09**, has **one event row** and **four retrieval
sightings in four distinct validated requests**: R611, R632, R652 and R733
(slots 42, 43, 44 and final reconciliation 48). Its event-evidence hashes are
identical and match the retained response entries. It contributes **one** to
566, not four. No username, individual listen timestamp, artist/track text,
recording identifier or individual listening history is exported here.
E01/E02/D01 resolve to database rows only through an ignored private crosswalk
for authorized review; R-prefixed numbers are private database request references.

## Final reconciliation and coverage limits

All **20 final polls** queried the exact original event window. Their 20 requests
were validated, starting **17:06:32.162 UTC** and finishing by **17:07:38.873 UTC**.
Each returned a full 1,000-item page. Completeness was **not** inferred from a
short page or from having the latest 100 listens: independent SQL verified that
every page crossed below the pilot start boundary, and every account checkpoint
reached the pilot end. Older tail records remained private and were not counted.
All stored events satisfy the half-open event window; no page cap or saturated
timestamp was reported. No unresolved recorded coverage gaps remain.

Coverage holds **as of each final request**. Later arrivals, deletions,
indistinguishable composite events and first-observed identifiers remain limits.
Similarity selection, five accounts without eligible events, possible shared
ownership and P09's 24.7% share limit generalisation. Row count alone does not
establish feasibility.

## Preservation and checks

Review used read-only database transactions; original pilot and assessed-table
fingerprints were compared before/after. Original source code, credentials,
interim reports and private response evidence were preserved. No collection,
initialization, migration, commit or push command was invoked during review.
The final report and review evidence expose only pseudonyms and aggregates.

Executed verification: TypeScript check/build; **22 existing collector tests**;
**12 synthetic pilot tests**; **80 schema checks**; independent aggregate and
boundary SQL; per-sighting evidence-hash checks; documentation-link and pending
worktree privacy/secret review. Machine-readable evidence and actual check
outcomes are in [review verification](listener-group-review-checks-2026-12-02.json).
The [dated AI-use record](../ai-use/2026-12-02.md) distinguishes assistant analysis
from source facts and the user-confirmed power outage.
