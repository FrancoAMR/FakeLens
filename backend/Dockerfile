FROM python:3.12-slim-bookworm@sha256:44cf1793efa7c7a476bb0f2cff81443f4a072c90c1cb127e2924933daa3e8c64
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 FAKELENS_MODE=remote
WORKDIR /srv
COPY requirements-prod.lock .
RUN python -m pip install --disable-pip-version-check --no-cache-dir --only-binary=:all: --require-hashes -r requirements-prod.lock \
    && python -m pip check \
    && install -d -o 10001 -g 10001 -m 0700 /state
COPY app/__init__.py app/access.py app/groq_client.py app/guard.py app/main.py app/operations.py app/provider.py app/schemas.py app/search.py ./app/
USER 10001:10001
CMD ["python","-m","uvicorn","app.main:app","--host","0.0.0.0","--port","8000","--workers","1","--proxy-headers","--no-access-log","--log-level","warning","--limit-concurrency","32","--timeout-keep-alive","5","--timeout-graceful-shutdown","80"]
