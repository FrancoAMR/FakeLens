import json

import httpx
import pytest

from app.groq_client import GroqAnalyzer, extract_urls
from app.schemas import AnalysisLabel


MODEL = "openai/gpt-oss-20b"


def response(content: str) -> httpx.Response:
    return httpx.Response(200, request=httpx.Request("POST", "https://api.groq.com"),
                          json={"choices": [{"message": {"content": content}}]})


def test_search_and_structured_classification_are_separate(monkeypatch) -> None:
    calls = []
    def post(url, *, headers, json, timeout):
        calls.append(json)
        if len(calls) == 1:
            return response("Informe: fuente oficial https://example.gov/report y prensa https://example.org/news.")
        return response('{"label":"supported","veracity_percent":80,"explanation":"Las fuentes respaldan la afirmación."}')
    monkeypatch.setattr(httpx, "post", post)
    result = GroqAnalyzer("test-key", MODEL).analyze("Afirmación")
    assert result == (AnalysisLabel.SUPPORTED, 0.8, "Las fuentes respaldan la afirmación.",
                      ["https://example.gov/report", "https://example.org/news"])
    assert len(calls) == 2
    assert all(call["model"] == MODEL for call in calls)
    assert calls[0]["tools"] == [{"type": "browser_search"}]
    assert calls[0]["tool_choice"] == "required"
    assert "response_format" not in calls[0]
    assert "tools" not in calls[1]
    assert calls[1]["response_format"]["json_schema"]["strict"] is True
    assert "ausencia" in calls[1]["messages"][0]["content"]
    assert "https://example.gov/report" in calls[1]["messages"][1]["content"]


def test_no_search_urls_is_insufficient_without_second_call(monkeypatch) -> None:
    calls = []
    def post(url, *, headers, json, timeout):
        calls.append(json)
        return response("No encontré fuentes pertinentes.")
    monkeypatch.setattr(httpx, "post", post)
    label, score, explanation, sources = GroqAnalyzer("test-key", MODEL).analyze("Una afirmación")
    assert label == AnalysisLabel.INSUFFICIENT
    assert score == 0.5 and sources == []
    assert "no hay información suficiente" in explanation
    assert len(calls) == 1


def test_insufficient_result_and_sources_are_preserved(monkeypatch) -> None:
    results = iter([response("Fuente: https://example.org/a"),
                    response('{"label":"insufficient","veracity_percent":50,"explanation":"No hay evidencia suficiente."}')])
    monkeypatch.setattr(httpx, "post", lambda *args, **kwargs: next(results))
    label, _, _, sources = GroqAnalyzer("test-key", MODEL).analyze("Afirmación")
    assert label == AnalysisLabel.INSUFFICIENT
    assert sources == ["https://example.org/a"]


def test_urls_only_from_search_and_safe_schemes() -> None:
    message = {"content": "https://example.org/a, https://example.org/a. ftp://bad.invalid", "annotations": [{"url_citation": {"url": "https://example.gov/b"}}, {"url": "javascript:alert(1)"}, {"url": "https://user:password@example.org/"}]}
    assert extract_urls(message) == ["https://example.org/a", "https://example.gov/b"]


@pytest.mark.parametrize("content", [
    '{"label":"supported","veracity_percent":101,"explanation":"x"}',
    '{"label":"supported","veracity_percent":true,"explanation":"x"}',
    '{"label":"bad","veracity_percent":50,"explanation":"x"}',
    'no es JSON',
])
def test_invalid_classification_is_rejected(monkeypatch, content) -> None:
    results = iter([response("https://example.org/a"), response(content)])
    monkeypatch.setattr(httpx, "post", lambda *args, **kwargs: next(results))
    with pytest.raises((ValueError, json.JSONDecodeError)):
        GroqAnalyzer("test-key", MODEL).analyze("Afirmación")


def test_search_failure_does_not_generate_verdict(monkeypatch) -> None:
    def fail(*args, **kwargs):
        raise httpx.ReadTimeout("timeout")
    monkeypatch.setattr(httpx, "post", fail)
    with pytest.raises(httpx.ReadTimeout):
        GroqAnalyzer("test-key", MODEL).analyze("Afirmación")
