FROM python:3.13-slim AS runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

WORKDIR /app

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY app ./app
COPY alembic ./alembic
COPY alembic.ini ./alembic.ini
RUN mkdir -p /app/uploads/scans
ENV SCAN_STORAGE_DIR=/app/uploads/scans

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=10s --start-period=40s --retries=3 \
    CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/v1/health', timeout=5).status==200 else 1)"

CMD ["sh", "-c", "alembic upgrade head && python -m app.seed_plans && python -m app.seed_conditions && exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000} --workers 1 --forwarded-allow-ips \"${TRUSTED_PROXY_IPS:-}\""]
