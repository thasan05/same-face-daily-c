# Archive engine container (alternative to the systemd install; same commands).
#   docker build -f infrastructure/docker/Dockerfile -t sfe-engine .
FROM python:3.12-slim-bookworm

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy \
    SFE_STATE_DIR=/var/lib/sfe

RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg age postgresql-client ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --system --create-home --home-dir /var/lib/sfe sfe

COPY --from=ghcr.io/astral-sh/uv:0.8 /uv /usr/local/bin/uv

WORKDIR /app
COPY database/migrations /app/database/migrations
COPY services/archive-engine /app/services/archive-engine
RUN cd /app/services/archive-engine && uv sync --frozen --no-dev \
 && chown -R sfe:sfe /app /var/lib/sfe

USER sfe
WORKDIR /app/services/archive-engine
ENV PATH="/app/services/archive-engine/.venv/bin:$PATH"
HEALTHCHECK --interval=5m --timeout=60s CMD sfe health --no-ping >/dev/null || exit 1
CMD ["sfe", "work"]
