# Windows & Docker Deployment Guide

Target environment: **Windows 10/11 + VS Code + PowerShell + Python 3.12 + `uv` + Docker Desktop**.

## 1. Prerequisites

```powershell
python --version   # Python 3.12.x
uv --version       # uv package manager
docker --version   # Docker Desktop with Compose v2
```

## 2. Extract Repository & Sync Environment

```powershell
Expand-Archive -Path .\sentinel-ai.zip -DestinationPath . -Force
cd .\sentinel-ai
uv sync --python 3.12
```

## 3. Configure Secrets Locally

```powershell
Copy-Item .env.example .env
notepad .env
```

Set at minimum:
- `GEMINI_API_KEY` — required only for live Gemini API reasoning/probes.
- `GRAFANA_ADMIN_PASSWORD` — required before launching Grafana via Docker Compose.

## 4. Verify Code Quality & Tests

```powershell
uv run ruff check backend microservices telemetry ml_engine agents experiments tests
uv run pytest -v
```

## 5. Run Full Evaluation Benchmark

```powershell
uv run python -m experiments.run_full_evaluation
```

## 6. Start Local Backend (FastAPI Dev Mode)

```powershell
uv run uvicorn backend.main:app --reload --host 0.0.0.0 --port 8000
```

OpenAPI docs: `http://127.0.0.1:8000/docs`

## 7. Launch Full Docker Compose Stack

```powershell
docker compose up --build -d
docker compose ps
```

| Service | Local URL |
| ------- | --------- |
| SentinelAI Backend | `http://127.0.0.1:8000/api/v1/health` |
| Prometheus | `http://127.0.0.1:9090` |
| Grafana | `http://127.0.0.1:3001` |
| Loki | `http://127.0.0.1:3100` |
| Tempo | `http://127.0.0.1:3200` |

Inject a controlled failure and collect telemetry:

```powershell
uv run python -m microservices.fault_injector
uv run python -m telemetry.collector
```

Tear down cleanly:

```powershell
docker compose down
```

## 8. Troubleshooting

- **`503 unconfigured` on `/api/v1/health/gemini`**: confirm `GEMINI_API_KEY` is populated in `.env` and restart Uvicorn/Docker.
- **Docker port conflicts**: check existing listeners with `Get-NetTCPConnection -LocalPort 8000,9090,3001`.
- **Stale containers**: rebuild cleanly with `docker compose build --no-cache && docker compose up -d`.
