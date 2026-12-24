# syntax=docker/dockerfile:1.7

# ---- Stage 1: Dependency resolution & virtual environment via uv ----
FROM python:3.12-slim AS builder

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy

WORKDIR /app

COPY --from=ghcr.io/astral-sh/uv:0.6.12 /uv /uvx /bin/

COPY pyproject.toml uv.lock* ./

# Install runtime dependencies only into /app/.venv
RUN if [ -f uv.lock ]; then \
        uv sync --frozen --no-dev --no-install-project; \
    else \
        uv sync --no-dev --no-install-project; \
    fi

# ---- Stage 2: Minimal non-root runtime image ----
FROM python:3.12-slim AS runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONPATH="/app" \
    PATH="/app/.venv/bin:$PATH" \
    HOST=0.0.0.0 \
    PORT=8000

RUN apt-get update \
    && apt-get install -y --no-install-recommends libgomp1 \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --system --gid 1001 sentinel \
    && useradd --system --uid 1001 --gid sentinel --home-dir /app sentinel

WORKDIR /app

COPY --from=builder --chown=sentinel:sentinel /app/.venv /app/.venv
COPY --chown=sentinel:sentinel backend ./backend
COPY --chown=sentinel:sentinel alerting ./alerting
COPY --chown=sentinel:sentinel onboarding ./onboarding
COPY --chown=sentinel:sentinel deployments ./deployments
COPY --chown=sentinel:sentinel knowledge_base ./knowledge_base
COPY --chown=sentinel:sentinel ml_engine ./ml_engine
COPY --chown=sentinel:sentinel reports ./reports
COPY --chown=sentinel:sentinel pyproject.toml ./

USER sentinel

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD python -c "import os, urllib.request; port = os.getenv('PORT', '8000'); urllib.request.urlopen(f'http://127.0.0.1:{port}/api/v1/health', timeout=3)" || exit 1

CMD ["sh", "-c", "exec uvicorn backend.main:app --host 0.0.0.0 --port ${PORT:-8000} --workers 1"]
