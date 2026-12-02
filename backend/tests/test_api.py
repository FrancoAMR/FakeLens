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
