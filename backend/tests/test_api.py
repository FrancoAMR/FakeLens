from threading import Event
from uuid import uuid4

import anyio
import httpx

import app.main as main
from app.schemas import AnalysisLabel


def setup_function() -> None:
    # API tests exercise the local fallback and never call the external provider.
    main.groq_analyzer = None


class FakePredictor:
    def predict(self, claim: str) -> tuple[AnalysisLabel, float]:
        assert claim == "Una afirmación de prueba"
        return AnalysisLabel.INSUFFICIENT, 0.72


def request(method: str, path: str, **kwargs) -> httpx.Response:
    async def send() -> httpx.Response:
        transport = httpx.ASGITransport(app=main.app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            return await client.request(method, path, **kwargs)

    return anyio.run(send)


def test_health_reports_model_readiness(monkeypatch) -> None:
    monkeypatch.setattr(main, "predictor", None)
    response = request("GET", "/healthz")
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "model_ready": False}


def test_analysis_fails_explicitly_without_a_trained_model(monkeypatch) -> None:
    monkeypatch.setattr(main, "predictor", None)
    response = request("POST", "/v1/analyze", json={"claim": "Una afirmación"})
    assert response.status_code == 503
    assert "No hay un modelo entrenado" in response.json()["detail"]


def test_analysis_returns_limitations_and_model_score(monkeypatch) -> None:
    monkeypatch.setattr(main, "predictor", FakePredictor())
    response = request(
        "POST",
        "/v1/analyze",
        json={"claim": "  Una afirmación de prueba  ", "source": "manual"},
    )
    assert response.status_code == 200
    body = response.json()
    assert body["label"] == "insufficient"
    assert body["score"] == 0.72
    assert body["score_calibrated"] is False
    assert body["evidence"] == []
    assert len(body["limitations"]) == 3


def test_analysis_rejects_unapproved_sources_and_blank_claims() -> None:
    source_response = request(
        "POST",
        "/v1/analyze",
        json={"claim": "Una afirmación", "source": "x-scrape"},
    )
    blank_response = request("POST", "/v1/analyze", json={"claim": "   "})
    assert source_response.status_code == 422
    assert blank_response.status_code == 422


def test_groq_sources_are_returned_in_existing_contract(monkeypatch) -> None:
    class FakeGroq:
        model = "openai/gpt-oss-20b"
        def analyze(self, claim):
            return AnalysisLabel.SUPPORTED, 0.8, "Explicación", ["https://example.org/fuente"]
    monkeypatch.setattr(main, "groq_analyzer", FakeGroq())
    response = request("POST", "/v1/analyze", json={"claim": "Una afirmación"})
    assert response.status_code == 200
    assert response.json()["evidence"] == ["https://example.org/fuente"]


def test_groq_error_does_not_expose_internal_details(monkeypatch) -> None:
    class FakeGroq:
        def analyze(self, claim):
            raise ValueError("detalle sensible")
    monkeypatch.setattr(main, "groq_analyzer", FakeGroq())
    response = request("POST", "/v1/analyze", json={"claim": "Una afirmación"})
    assert response.status_code == 502
    assert "detalle sensible" not in response.text


def test_groq_rate_limit_is_forwarded(monkeypatch) -> None:
    from app.groq_client import RateLimitError
    class FakeGroq:
        def analyze(self, claim):
            raise RateLimitError(127)
    monkeypatch.setattr(main, "groq_analyzer", FakeGroq())
    result = request("POST", "/v1/analyze", json={"claim": "Una afirmación"})
    assert result.status_code == 429
    assert result.headers["retry-after"] == "127"
    assert result.json()["detail"]["retry_after_seconds"] == 127


def test_operation_runs_once_and_can_be_read_after_client_disconnect(monkeypatch) -> None:
    started = Event()
    release = Event()
    calls = []

    class SlowPredictor:
        def predict(self, claim):
            calls.append(claim)
            started.set()
            assert release.wait(5)
            return AnalysisLabel.INSUFFICIENT, None

    monkeypatch.setattr(main, "predictor", SlowPredictor())
    path = f"/v1/operations/{uuid4()}"
    data = {"claim": "Afirmación de prueba"}

    async def exercise() -> None:
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=main.app), base_url="http://test") as client:
            async def submit():
                assert (await client.put(path, json=data)).status_code == 202

            async with anyio.create_task_group() as group:
                # ASGITransport waits for background tasks before returning.
                group.start_soon(submit)
                assert await anyio.to_thread.run_sync(started.wait, 3)
                try:
                    await submit()
                    conflict = await client.put(path, json={"claim": "Distinta"})
                    assert conflict.status_code == 409
                    with anyio.move_on_after(0.05) as cancelled:
                        await client.get(path)
                    assert cancelled.cancel_called
                finally:
                    release.set()
            completed = await client.get(path)
            assert completed.status_code == 200
            assert completed.json()["score"] is None
            assert completed.headers["cache-control"] == "no-store"
            assert int(completed.headers["x-fakelens-finished-at"]) > 0
            await submit()
            assert (await client.get(path)).json() == completed.json()
            assert calls == [data["claim"]]

    anyio.run(exercise)


def test_operation_missing_or_invalid_does_not_start_analysis() -> None:
    path = f"/v1/operations/{uuid4()}"
    assert request("GET", path).status_code == 404
    assert request("PUT", path, json={"claim": " "}).status_code == 422
    assert request("GET", path).status_code == 404


def test_operation_retains_safe_error_and_retry_after(monkeypatch) -> None:
    from app.groq_client import RateLimitError

    class Limited:
        def analyze(self, claim):
            raise RateLimitError(45)

    monkeypatch.setattr(main, "groq_analyzer", Limited())
    path = f"/v1/operations/{uuid4()}"
    assert request("PUT", path, json={"claim": "Prueba"}).status_code == 202
    response = request("GET", path)
    assert response.status_code == 429
    assert response.headers["retry-after"] == "45"
    assert "Prueba" not in response.text
