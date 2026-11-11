# Source diagnostic — 12 November 2026 (Asia/Tashkent)

**Fresh-data demonstration remains incomplete.** The approved endpoint and
freshness policy are unchanged. No diagnostic response was published as a
snapshot, no database data was reset, and no existing row was changed.

Machine-readable evidence, including all sanitized response bodies, UTC times,
selected headers and database fingerprints:
[source-diagnostic-2026-11-11T23-02-30.267Z-c88c22d0.json](source-diagnostic-2026-11-11T23-02-30.267Z-c88c22d0.json).
UTC timestamps fall on 11 November; the local date is 12 November at UTC+05:00.

## Controlled comparison

Both artist requests used the exact approved URL:

```text
https://api.listenbrainz.org/1/stats/sitewide/artists?count=100&offset=0&range=this_week
```

The same configured User-Agent, Accept header, HTTP implementation and timeout
were used. Only the second request added `Cache-Control: no-cache`; there were
no cache-busting query parameters, endpoint changes, hidden retries, or cookies
sent by this script. Rate-limit cooldowns were honored.

| Observation | Approved repeat | Request with `Cache-Control: no-cache` |
| --- | --- | --- |
| Request started UTC | 2026-11-11 23:02:30.309Z | 2026-11-11 23:02:33.983Z |
| Headers received UTC | 23:02:31.972Z | 23:02:34.111Z |
| Body complete UTC | 23:02:31.976Z | 23:02:34.113Z |
| HTTP status | 200 | 200 |
| Response Date | Wed, 11 Nov 2026 23:02:31 GMT | Wed, 11 Nov 2026 23:02:33 GMT |
| Response Cache-Control | `public, max-age=0, s-maxage=300` | Same |
| Vary | `Accept-Encoding, Cookie` | Same |
| Server | `openresty` | Same |
| Age, Expires, ETag, Last-Modified, Via | Absent | Absent |
| X-Cache, X-Cache-Hits, CF-Cache-Status | Absent | Absent |
| Raw body bytes | 10,098 | 10,098 |
| Reported range / offset / count | `this_week` / 0 / 100 | Same |
| Total artist count | 587,333 | Same |
| Reporting start UTC | 2026-10-19 00:00:00Z | Same |
| Reporting end UTC | 2026-10-26 00:00:00Z | Same |
| Source last_updated UTC | 2026-10-24 02:58:17Z | Same |
| Unchanged policy classification | `previous_period` | `previous_period` |

Both byte hashes match:
`a36e0189144a9caeb68e33012dcace82ddd0ba680d51e80281b3a43aef5ae19d`.
Both PostgreSQL JSONB hashes also match run 16:
`08bc8f949508ee2646745f270536e2cefef4633f2ae6583103c837f2649f0263`.
The source update was approximately 452 hours old at the first diagnostic.
The current UTC reporting week started 9 November; the response is from an
earlier reporting week. No timestamp was changed to make the response appear fresh.

## Official status/update evidence

1. The [official service-status endpoint](https://api.listenbrainz.org/1/status/service-status)
   was requested separately at **23:02:36.123Z**, returning HTTP 200 with body
   complete at **23:02:36.260Z**. Response `Cache-Control` was `private` and
   its JSON `time` was **2026-11-11 23:02:35Z**. It reported
   `sitewide_stats_age=1516622` (approximately 17.55 days when interpreted as
   seconds), and the named `artists_this_week` metric had `age=1621971`
   (approximately 18.77 days). The entire status response is in the JSON evidence.
   These are service-reported metrics, not a guarantee about the precise cause
   or update time of this individual endpoint. The [official API documentation](https://listenbrainz.readthedocs.io/en/latest/users/api/misc.html#status-api)
   describes this endpoint as returning statistics-age and queue metrics.
2. The [official update-interval documentation](https://listenbrainz.readthedocs.io/en/latest/general/data-update-intervals.html)
   lists daily artist/album statistics as an expected schedule, warns that work
   can take longer, and explains that the batch pipeline introduces latency.
   This schedule is not a freshness guarantee or an endpoint-specific SLA.
3. The [MetaBrainz status thread, post 43](https://community.metabrainz.org/t/listenbrainz-current-status/815526/43)
   contains a **14 October 2026** staff-relayed update describing statistics and
   playlist generation instability and memory exhaustion. This is historical
   context, not confirmation of today's exact cause. Later 6–9 November posts
   in that thread concern Last.fm importing; they do not confirm this sitewide
   statistics endpoint has caught up.
4. The [official meeting notes for 9 November 2026](https://community.metabrainz.org/t/notes-from-metabrainz-meeting-2026-11-09/815986)
   describe continued ClickHouse statistics work. This supports ongoing
   infrastructure work, but is not a diagnosis of this response.

The official status webpage required JavaScript in the web reader. Its actual
service-status API response was therefore fetched directly and preserved above.
No user forum allegation was treated as an authoritative incident diagnosis.

## Interpretation and uncertainty

The API is reachable over the hotspot. An HTTP 200 means a response was served;
it does not establish that its statistics are current.

`s-maxage=300` permits shared HTTP caching for five minutes. `max-age=0` does not
forbid storage. However, these headers do **not** prove this response was a cache
hit, and a recent Date header is not proof of a new statistics calculation.
Missing Age/cache-hit indicators also do not prove that no cache exists.
`Cache-Control: no-cache` requests revalidation; it neither guarantees origin
revalidation nor forces the statistics pipeline to recompute its results.

**Inference:** the unchanged October payload after the revalidation request,
together with the independent service-reported multiweek statistics ages, is
more consistent with delayed/precomputed source statistics than with an ordinary
five-minute HTTP cache alone. This is not conclusive: an upstream application
cache or revalidation behaviour cannot be isolated with these two requests.
No specific failed job, cache layer, or root cause is asserted. No extra request
after cache expiry was made because this diagnostic was limited to one request
of each approved variant.

## Stored response retrieval and preservation

Run **16** is still `succeeded` / `previous_period`, HTTP 200, with no snapshot
link. Its original collection interval is **2026-11-11 22:58:29.198Z–22:58:30.698Z**.
The stored `response_payload` was retrieved from PostgreSQL and contains all
100 artist entries. Its first five list positions are:

| Position | Artist | Listen count |
| --- | --- | ---: |
| 1 | BTS | 508,450 |
| 2 | Agust D | 80,971 |
| 3 | Jung Kook | 41,615 |
| 4 | j‐hope | 33,313 |
| 5 | Jimin | 32,651 |

The raw JSON evidence includes their MBIDs and the complete database-retrieved
payload. To repeat this database retrieval **without HTTP requests**:

```powershell
npm.cmd run source:diagnose -- --inspect-only
```

Running `npm.cmd run source:diagnose` without that flag makes a new pair of
artist requests plus a service-status request; it is not needed to inspect the
saved evidence. It always stays outside the snapshot-publication path.

Read-only database transactions and row fingerprints confirmed the same contents
before and after the diagnostic, including a fresh committed view after the
requests: **0 artists, 0 snapshots, 0 observations, 4 collection runs**. No
collection-run rows were inserted by the diagnostics; their labelled request
records are in the evidence file. Run 16 and all other existing rows survived
unchanged. Fresh-data Checkpoint 1 demonstration: **not complete**.
