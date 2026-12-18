import asyncio
import hashlib
import os
import runpy
from pathlib import Path
import secrets
import time
from threading import Event
from uuid import uuid4

import httpx
import pytest

from app import provider, access
from app.groq_client import GroqAnalyzer, RateLimitError
from app.search import TavilySearch


@pytest.fixture
def remote(monkeypatch, tmp_path):
    monkeypatch.setenv("FAKELENS_MODE", "remote")
    monkeypatch.setenv("GROQ_MODEL", "openai/gpt-oss-20b")
    monkeypatch.setenv("GROQ_API_KEY", secrets.token_hex())
    monkeypatch.setenv("TAVILY_API_KEY", secrets.token_hex())
    monkeypatch.setenv("FAKELENS_DAILY_LIMIT", "2")
    monkeypatch.setenv("FAKELENS_GLOBAL_DAILY_LIMIT", "3")
    monkeypatch.setattr(access, "DB", tmp_path / "quota.sqlite3")
    old = os.umask(0o077)
    try:
        module = runpy.run_path(str(Path(__file__).parents[1] / "app/main.py"), run_name="app.production_test")
        guard = module["access"]
        tokens = [guard.issue(name, 1) for name in ("alpha", "beta")]
        headers = [{"Authorization": f"Bearer {token}"} for token in tokens]
        for token in tokens:
            assert token.encode() not in access.DB.read_bytes()
            assert hashlib.sha256(token.encode()).hexdigest().encode() in access.DB.read_bytes()
        calls = []

        def post(url, **kwargs):
            calls.append(url)
            req = httpx.Request("POST", url)
            if "tavily" in url:
                data = {"results": [{"url": "https://example.org", "title": "a", "content": "b"}]}
            else:
                data = {"choices": [{"message": {"content":
                    '{"label":"supported","veracity_percent":90,"explanation":"Datos."}'}}]}
            return httpx.Response(200, json=data, request=req)

        monkeypatch.setattr(provider, "post", post)
        yield module, guard, headers, calls
    finally:
        os.umask(old)


def url():
    return f"/v1/operations/{uuid4()}"


def client(module):
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=module["app"]), base_url="https://test")


def test_auth_size_expiry_and_routes(remote, monkeypatch):
    module, guard, (a, b), calls = remote
    assert module["predictor"] is None

    async def check():
        async with client(module) as c:
            assert (await c.get("/healthz")).json() == {"status": "ok", "model_ready": True}
            for path in ("/docs", "/redoc", "/openapi.json"):
                assert (await c.get(path, headers=a)).status_code == 404
            assert (await c.post("/v1/analyze", headers=a)).status_code == 404
            for headers in ({}, {"Authorization": "Bearer " + secrets.token_urlsafe(32)}):
                assert (await c.put(url(), json={"claim":"test"}, headers=headers)).status_code == 401
            assert (await c.put(url(), headers=a, content="not json")).status_code == 415
            assert (await c.put(url(), headers=a, json={"claim":"x"*17000})).status_code == 413
            invalid = await c.put(url(), headers=a, json={"claim":"private", "other":1})
            assert invalid.status_code == 422 and "private" not in invalid.text
            guard.revoke("alpha")
            assert (await c.get(url(), headers=a)).status_code == 403
            future = time.time() + 3601
            monkeypatch.setattr(time, "time", lambda: future)
            assert (await c.get(url(), headers=b)).status_code == 403
            assert calls == []
    asyncio.run(check())


def test_tenant_scope_idempotency_and_persistent_limits(remote):
    module, guard, (a, b), calls = remote
    path = url()
    data = {"claim":"texto"}

    async def check():
        async with client(module) as c:
            for _ in range(2):
                assert (await c.put(path, json=data, headers=a)).status_code == 202
            assert (await c.put(path, json={"claim":"otro"}, headers=a)).status_code == 409
            assert (await c.get(path, headers=b)).status_code == 404
            assert (await c.put(path, json=data, headers=b)).status_code == 202
            r1, r2 = [await c.get(path, headers=h) for h in (a, b)]
            assert r1.json()["request_id"] != r2.json()["request_id"]
            assert r1.headers["cache-control"] == "no-store"
            assert (await c.put(url(), json=data, headers=a)).status_code == 202
            assert len(calls) == 4  # distinct caches, repeat from alpha is cached
            for h in (a, b):
                r = await c.put(url(), json=data, headers=h)
                assert r.status_code == 429 and int(r.headers["retry-after"]) > 0
            guard.revoke("alpha")
            assert (await c.get(path, headers=a)).status_code == 403
    asyncio.run(check())
    restarted = access.Access(guard.path, 2, 3)
    with pytest.raises(access.HTTPException) as exc:
        restarted.admit("beta", "ip")
    assert exc.value.status_code == 429


def test_single_slot_and_repeated_put(remote, monkeypatch):
    module, _, (a, b), _ = remote
    started, release = Event(), Event()
    original = provider.post

    def slow(*args, **kwargs):
        started.set()
        assert release.wait(5)
        return original(*args, **kwargs)

    monkeypatch.setattr(provider, "post", slow)

    async def check():
        async with client(module) as c:
            path = url()
            data = {"claim":"dato"}
            first = asyncio.create_task(c.put(path, json=data, headers=a))
            try:
                assert await asyncio.to_thread(started.wait, 3)
                assert (await c.put(path, json=data, headers=a)).status_code == 202
                assert (await c.put(url(), json=data, headers=b)).status_code == 429
            finally:
                release.set()
            assert (await first).status_code == 202
            assert (await c.put(url(), json=data, headers=b)).status_code == 202
    asyncio.run(check())


def test_rate_window(remote):
    _, guard, _, _ = remote
    for _ in range(30):
        guard.rate(("read",), 30)
    with pytest.raises(access.HTTPException) as exc:
        guard.rate(("read",), 30)
    assert exc.value.status_code == 429


def test_no_keys_no_start(monkeypatch):
    monkeypatch.setenv("FAKELENS_MODE", "remote")
    monkeypatch.delenv("TAVILY_API_KEY", raising=False)
    with pytest.raises(RuntimeError, match="Faltan credenciales"):
        runpy.run_path(str(Path(__file__).parents[1] / "app/main.py"), run_name="app.no_keys")


@pytest.mark.parametrize("search_limit", [True, False])
def test_provider_limits_and_redaction(monkeypatch, caplog, search_limit):
    def post(url, **kwargs):
        response = httpx.Response(429, headers={"Retry-After":"41"}, text="private-body",
                                  request=httpx.Request("POST", url))
        if not search_limit and "tavily" in url:
            return httpx.Response(200, request=response.request, json={
                "results":[{"url":"https://example.org","title":"x","content":"y"}]})
        response.raise_for_status()
    monkeypatch.setattr(provider, "post", post)
    analyzer = GroqAnalyzer("private-key", "model", TavilySearch("private-key"))
    with pytest.raises(RateLimitError) as exc:
        analyzer.analyze("private-claim")
    assert exc.value.retry_after == 41
    assert "private" not in caplog.text


def test_real_http_transport_local_only():
    from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
    from threading import Thread

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_POST(self):
            self.rfile.read(int(self.headers["Content-Length"]))
            self.send_response(429 if self.path == "/rate" else 200)
            self.send_header("Retry-After", "13")
            self.end_headers()
            if self.path != "/rate":
                self.wfile.write(b"x" * 524289 if self.path == "/large" else b'{"ok":true}')

    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            def call(path):
                return provider.post(f"http://127.0.0.1:{server.server_port}/{path}", headers={}, json={}, timeout=3)
            assert call("ok").json() == {"ok": True}
            with pytest.raises(ValueError, match="demasiado grande"):
                call("large")
            with pytest.raises(httpx.HTTPStatusError) as exc:
                call("rate")
            assert exc.value.response.headers["Retry-After"] == "13"
            token = provider.deadline.set(0)
            try:
                with pytest.raises(httpx.TimeoutException):
                    call("ok")
            finally:
                provider.deadline.reset(token)
        finally:
            server.shutdown()
            thread.join()
