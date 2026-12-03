# VIDYA documentation (production scaling)

| Document | Description |
| --- | --- |
| [production-scaling-cost.md](./production-scaling-cost.md) | Target architecture (R2 + CDN + worker), cost strategy, phased rollout, safety checklist |
| [load-testing-5k.md](./load-testing-5k.md) | Scenarios, metrics, pass/fail criteria, and ramp to **5,000 concurrent** playback |
| [../tests/load/README.md](../tests/load/README.md) | k6 control-plane load test setup |

Load test reports belong in [`load-test-reports/`](./load-test-reports/) after each staging run.