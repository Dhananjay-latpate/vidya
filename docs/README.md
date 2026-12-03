# VIDYA documentation (production scaling)

| Document | Description |
| --- | --- |
| [platform-architecture-and-algorithms.md](./platform-architecture-and-algorithms.md) | Student/teacher features, core algorithms, data model, phased implementation on the existing codebase |
| [production-scaling-cost.md](./production-scaling-cost.md) | Target architecture (R2 + CDN + worker), cost strategy, phased rollout, safety checklist |
| [postgres-railway.md](./postgres-railway.md) | Enable PostgreSQL + migrate from SQLite |
| [cdn-custom-domain.md](./cdn-custom-domain.md) | R2 custom domain and `STORAGE_CDN_BASE_URL` |
| [post-migration-checklist.md](./post-migration-checklist.md) | After migrate/encode: volume cleanup, worker split, scale order |
| [load-testing-5k.md](./load-testing-5k.md) | Scenarios, metrics, pass/fail criteria, and ramp to **5,000 concurrent** playback |
| [../tests/load/README.md](../tests/load/README.md) | k6 control-plane load test setup |
| [cloudflare-r2-railway.md](./cloudflare-r2-railway.md) | Cloudflare R2 bucket, Railway env, worker, health check |

Load test reports belong in [`load-test-reports/`](./load-test-reports/) after each staging run.