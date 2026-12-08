# Load testing plan: 5,000 concurrent viewers

This document defines **what to test**, **how to test it**, and **pass/fail criteria** so VIDYA can claim readiness for **~2,000–3,000 concurrent streams** in production with a validated **5,000 concurrent stream** ceiling after the R2 + CDN + pre-encoded HLS architecture is implemented.

Tests are split into **control plane** (Railway API) and **data plane** (CDN + HLS). Passing API tests alone is **insufficient** for the 5k goal.

---

## 1. Goals and non-goals

### Goals

- Prove that **video delivery** does not transit the Express server at scale.
- Prove **authorization** still holds under load (no unsigned access to private lectures).
- Prove **playback UX** remains acceptable: startup time, rebuffering, error rate.
- Prove **progress and login** remain stable under concurrent usage.

### Non-goals

- Synthetic load that only hits `/health` or static JS assets.
- Maximum-bitrate stress on every viewer (use realistic **ABR** mix).
- Testing on production without a staging environment that mirrors CDN + R2 + Postgres.

---

## 2. Environments

| Environment | Purpose |
| --- | --- |
| **Staging** | Full stack: API, Postgres, R2 test bucket, Cloudflare CDN, worker. All load tests run here first. |
| **Production** | Limited **canary** tests only after staging sign-off; no destructive tests. |

Staging must use:

- A **dedicated** bucket prefix or bucket (not destructive operations on production masters).
- CDN configuration **identical** to production (cache rules, TLS, signed URL behavior).
- At least **one** representative lecture: **≥ 60 minutes**, **≥ 1 GB** master, **3 HLS renditions**.

Record: commit SHA, encoder settings, ladder JSON, cache rule IDs, and test date in the test report.

---

## 3. Metrics and pass criteria

### 3.1 Playback (data plane) — required for 5k sign-off

Measure at the **CDN edge** and from **synthetic clients** (see §5).

| Metric | Target (5k test) | Target (2.5k sustained) |
| --- | --- | --- |
| **Play start success rate** | ≥ 99.5% | ≥ 99.7% |
| **Time to first frame (p95)** | ≤ 5 s (4G profile) | ≤ 4 s |
| **Rebuffer ratio** (time rebuffering / watch time) | ≤ 1.0% | ≤ 0.5% |
| **Stall events** (> 3 s freeze, p95 count per 30 min) | ≤ 2 | ≤ 1 |
| **CDN byte cache hit ratio** (segments) | ≥ 90% | ≥ 93% |
| **Segment download p95 latency** | ≤ 300 ms (from edge POP near users) | Same |

### 3.2 API (control plane)

| Endpoint family | SLO (p95 latency) | Error rate @ peak |
| --- | --- | --- |
| Login / session | ≤ 800 ms | < 0.1% |
| Playback authorize / signed URL issue | ≤ 300 ms | < 0.1% |
| `GET /api/course/qualities/:id` (legacy or metadata) | ≤ 500 ms | < 0.5% |
| Progress watchtime (batched client interval) | ≤ 400 ms | < 0.5% |
| Home / course list (read-heavy) | ≤ 600 ms | < 0.5% |

### 3.3 Origin protection

During 5k playback test:

| Check | Pass |
| --- | --- |
| Railway API **egress** for video paths | Negligible vs CDN (threshold: video routes < 5% of total API egress) |
| R2 Class B reads vs CDN hits | Reads scale sub-linearly with viewers (cache working) |
| Worker queue | No unbounded backlog; processing is upload-time, not playback-time |

### 3.4 Failure criteria (automatic fail)

- Any **unsigned** access to private HLS segments under load.
- **SQLite locked** or Postgres connection exhaustion during control-plane tests.
- **Rebuffer ratio** > 2% for the 5k scenario.
- Sustained **5xx** > 1% on authorize or progress endpoints for 5 minutes.

---

## 4. Test scenarios

### S1 — Baseline smoke (pre-load)

| Step | Action | Expected |
| --- | --- | --- |
| 1 | Staff upload 1.5 GB / 90 min lecture | `processing` → `ready` within agreed SLA (document actual) |
| 2 | Mobile + PWA play 15 min | No stalls on 480p and 720p |
| 3 | Seek to 25%, 50%, 75% | Recovery < 3 s p95 |
| 4 | Revoke user access | Playback denied within token TTL |

### S2 — “Same lecture” thundering herd (CDN cache)

Simulates **2k–5k** students opening the **same** live class.

| Parameter | Value |
| --- | --- |
| Virtual viewers | 5,000 |
| Ramp | 0 → 5,000 in 10 minutes |
| Hold | 30 minutes |
| Behavior | Each viewer: authorize → fetch master m3u8 → fetch variant → loop segments 4–6 s at **~1.5–2 Mbps** average |

**Pass:** CDN byte hit ratio ≥ 90%; origin R2 read rate flat after warm-up; rebuffer ratio within §3.1.

### S3 — Mixed catalog (cold and warm cache)

| Parameter | Value |
| --- | --- |
| Virtual viewers | 3,000 |
| Lectures | 20 different HLS assets (weighted: 40% top lecture, 60% long tail) |
| Duration | 45 minutes |

**Pass:** Long-tail lectures still meet p95 startup; no API storm on transcode endpoints (should be **zero** on-demand transcode for new arch).

### S4 — Control plane @ 5k “logical users”

Not all 5k users hammer API continuously; model realistic pacing:

| Parameter | Value |
| --- | --- |
| Concurrent sessions | 5,000 logged-in |
| Per user | Authorize once per 30 min session; progress POST every **20 s** while “watching” |
| Mix | 70% watching, 30% browsing catalog |

Use `tests/load/k6-api-control-plane.js` (see [tests/load/README.md](../tests/load/README.md)).

**Pass:** §3.2 SLOs; DB CPU and connections within limits.

### S5 — Burst authorize

| Parameter | Value |
| --- | --- |
| Spike | 5,000 authorize requests in **60 s** (class start bell) |
| Then | S2 playback pattern |

**Pass:** Authorize p95 ≤ 500 ms; no auth bypass; playback still meets §3.1.

### S6 — Regression: legacy local lectures

While dual-read enabled, 200 concurrent viewers on **legacy disk-backed** lecture.

**Pass:** No regression vs pre-migration baseline (document baseline numbers in report).

### S7 — Soak test

| Parameter | Value |
| --- | --- |
| Viewers | 2,500 |
| Duration | 4 hours |

**Pass:** No memory leak on API; CDN hit ratio stable; no progressive latency creep on progress writes.

---

## 5. Tooling

### 5.1 API control plane — k6

| Script | Purpose |
| --- | --- |
| [`tests/load/k6-api-control-plane.js`](../tests/load/k6-api-control-plane.js) | Login + real `POST /api/course/playback/grant` + progress + home (S4) |
| [`tests/load/k6-authorize-bell.js`](../tests/load/k6-authorize-bell.js) | Class-start authorize spike (S5) |
| [`tests/load/k6-hls-playback.js`](../tests/load/k6-hls-playback.js) | Manifest + segment loop; `K6_REQUIRE_CDN=true` for offload proof |
| [`scripts/prove-scale.mjs`](../scripts/prove-scale.mjs) | Writes readiness PASS/FAIL report from `/api/health` |
| [`scripts/load-stage.sh`](../scripts/load-stage.sh) | L0–L6 practical ramp |

Configure `BASE_URL`, credentials, and lecture IDs via environment variables. See [`tests/load/README.md`](../tests/load/README.md) and [`production-scale-runbook.md`](./production-scale-runbook.md).

Install [k6](https://grafana.com/docs/k6/latest/set-up/install-k6/) and run scenarios S4 and S5.

### 5.2 HLS / CDN playback — recommended approaches

Pick **one primary** and one cross-check:

| Tool | Use case |
| --- | --- |
| **Gatling HLS** or custom **k6** + fetch segments from signed URLs | High concurrency segment pulls **against CDN hostname** |
| **Locust** (Python) with async HTTP | Mixed browse + segment loop |
| **Cloudflare Analytics** / cache analytics | Byte hit ratio, status codes at edge |
| **Real device farm** (small sample) | 20–50 physical phones on 4G; subjective + metrics |

**Important:** Playback load must target the **CDN URL host**, not `*.railway.app` video routes, for architecture validation.

Example segment-loop pseudocode:

```text
authorize() → manifest_url
GET manifest_url
pick variant (480p 70%, 720p 30%)
for each segment in playlist (throttle to bitrate):
  GET segment_url with cache-busting only on first pass; then reuse URL
  sleep(segment_duration)
every 20s: POST progress
```

### 5.3 Observability during tests

| Source | What to capture |
| --- | --- |
| Railway metrics | API CPU, memory, network **out** |
| Postgres | Connections, slow queries, locks |
| R2 usage dashboard | Class B ops, egress (should stay low) |
| Cloudflare | Cache hit ratio, bandwidth, 4xx/5xx at edge |
| Client side | TTFF, rebuffer (players or test harness logs) |

---

## 6. Concurrency ramp (mandatory sequence)

Do not jump to 5k on the first run.

| Stage | Concurrent playback sessions | Gate |
| --- | --- | --- |
| L0 | 50 | S1 smoke |
| L1 | 100 | S2 shortened (10 min) |
| L2 | 250 | S4 API only |
| L3 | 500 | S2 + S4 |
| L4 | 1,000 | Full S2 |
| L5 | 2,500 | S7 soak optional |
| L6 | **5,000** | S2 full + S5 bell + §3 pass |

If a stage fails, **stop**, fix, re-run from the failed stage after change review.

---

## 7. Test report template

Store reports under `docs/load-test-reports/YYYY-MM-DD-staging.md` (create on first run).

```markdown
# Load test report — YYYY-MM-DD

## Configuration
- Commit:
- Environment:
- Lecture assets:
- CDN cache rules version:

## Results summary
| Stage | Pass/Fail | Notes |

## Metrics
- TTFF p50 / p95:
- Rebuffer ratio:
- CDN byte hit ratio:
- API authorize p95:
- Origin video egress via Railway:

## Incidents

## Sign-off
- [ ] Engineering
- [ ] Operations
```

---

## 8. Mapping to implementation phases

| Phase | Minimum load tests before prod |
| --- | --- |
| A — Object storage | S1 only (staging bucket) |
| B — Worker HLS | S1 + L1 |
| C — CDN | S2 through L4 |
| D — Postgres | S4 @ L4, connection soak |
| E — Migration | S6 |
| Full 5k claim | L6 all scenarios |

---

## 9. CI integration (future)

Today, automated tests in `npm test` do not cover load. Recommended CI gates:

| Gate | Type | When |
| --- | --- | --- |
| `k6` smoke (10 VUs, 1 min) | Scheduled nightly against staging | Regression on API |
| Manual L6 | Release milestone | Human sign-off |

Do not run L6 against production in CI.

---

## Related

- [Production scaling and cost](./production-scaling-cost.md)
- [Load test scripts](../tests/load/README.md)