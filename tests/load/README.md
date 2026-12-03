# Load tests

Scripts and instructions for **control-plane** load testing. Full **5k playback** validation also requires CDN-targeted harnesses described in [docs/load-testing-5k.md](../../docs/load-testing-5k.md).

## Prerequisites

- [k6](https://grafana.com/docs/k6/latest/set-up/install-k6/) installed on the runner machine.
- Staging deployment with test users and at least one lecture ID.
- **Do not** point high concurrency at production without approval.

## Environment variables

| Variable | Required | Description |
| --- | --- | --- |
| `BASE_URL` | Yes | Staging origin, e.g. `https://staging.example.com` |
| `K6_USERNAME` | Yes | Test student username |
| `K6_PASSWORD` | Yes | Test student password |
| `K6_LECTURE_ID` | Yes | UUID of a lecture the user can access |
| `K6_COURSE_ID` | No | Course UUID for progress payloads (recommended) |
| `K6_VUS` | No | Virtual users (default `100`) |
| `K6_DURATION` | No | Test duration (default `5m`) |

## Run

```bash
export BASE_URL="https://your-staging-url"
export K6_USERNAME="loadtest-student"
export K6_PASSWORD="your-test-password"
export K6_LECTURE_ID="00000000-0000-0000-0000-000000000000"

k6 run tests/load/k6-api-control-plane.js
```

For a bell-spike authorize pattern, use k6 scenarios (example):

```bash
K6_VUS=5000 K6_DURATION=1m k6 run tests/load/k6-api-control-plane.js
```

Tune stages to match [docs/load-testing-5k.md](../../docs/load-testing-5k.md) §6.

## What this script does *not* test

- HLS segment throughput through the CDN (use CDN-targeted tools in the doc).
- Video quality or rebuffering (use player metrics or device sampling).
- Upload-time transcoding backlog (monitor worker metrics separately).

## Outputs

k6 prints p95 latency and error rates. Archive output:

```bash
k6 run --out json=tests/load/results.json tests/load/k6-api-control-plane.js
```

Attach summarized results to `docs/load-test-reports/`.