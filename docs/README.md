# VIDYA documentation (production scaling)

| Document | Description |
| --- | --- |
| [platform-architecture-and-algorithms.md](./platform-architecture-and-algorithms.md) | Student/teacher features, core algorithms, data model, phased implementation on the existing codebase |
| [production-scaling-cost.md](./production-scaling-cost.md) | Target architecture (R2 + CDN + worker), cost strategy, phased rollout, safety checklist |
| [postgres-railway.md](./postgres-railway.md) | Enable PostgreSQL + migrate from SQLite |
| [cdn-custom-domain.md](./cdn-custom-domain.md) | R2 custom domain and `STORAGE_CDN_BASE_URL` |
| [load-testing-5k.md](./load-testing-5k.md) | Scenarios, metrics, pass/fail criteria, and ramp to **5,000 concurrent** playback |
| [production-scale-runbook.md](./production-scale-runbook.md) | Railway Pro + CDN cutover + staged load proof |
| [../tests/load/README.md](../tests/load/README.md) | k6 control-plane, authorize bell, HLS/CDN harness + `load:prove` |
| [cloudflare-r2-railway.md](./cloudflare-r2-railway.md) | Cloudflare R2 bucket, Railway env, worker, health check |
| [railway-dedicated-media-worker.md](./railway-dedicated-media-worker.md) | Second Railway service for encoding (`VIDYA_PROCESS=media-worker`) |
| [live-lecture-architecture.md](./live-lecture-architecture.md) | Live class audit: livego vs Cloudflare Stream Live, integration design, record-to-lecture flow |

Load test reports belong in [`load-test-reports/`](./load-test-reports/) after each staging run.