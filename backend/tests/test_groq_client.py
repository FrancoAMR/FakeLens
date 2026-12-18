import json
import logging

import httpx
from app import provider
import pytest

from app.groq_client import GroqAnalyzer, RateLimitError, SourceRecoveryError, retry_seconds
from app.search import TavilySearch, SearchError
from app.schemas import AnalysisLabel

MODEL = "openai/gpt-oss-20b"


def mock_response(data, status=200, headers=None):
    return httpx.Response(status, json=data, headers=headers, request=httpx.Request("POST", "https://test"))


def test_end_to_end_contract_budget_dedup_and_cache(monkeypatch, caplog):
    calls = []
    monkeypatch.setenv("FAKELENS_CONTEXT_BYTES", "1024")
    def post(url, *, headers, json, timeout):
        calls.append((url, json))
        if "tavily" in url:
            return mock_response({"results": [{"url": "https://example.org/a", "title": "Fuente", "content": "á" * 10000}, {"url": "https://example.org/a#fragment", "title": "Duplicada", "content": "texto"}], "usage": {"credits": 1}})
        return mock_response({"choices": [{"message": {"content": '{"label":"supported","veracity_percent":80,"explanation":"Respaldada."}'}}], "usage": {"prompt_tokens":100,"completion_tokens":30,"total_tokens":130}})
    monkeypatch.setattr(provider, "post", post)
    analyzer = GroqAnalyzer("secret", MODEL, TavilySearch("tvly-secret"))
    with caplog.at_level(logging.INFO):
        label, score, _, urls = analyzer.analyze("Afirmación")
        analyzer.analyze("Afirmación")
    assert (label, score, urls) == (AnalysisLabel.SUPPORTED, .8, ["https://example.org/a"])
    assert len(calls) == 2
    assert calls[0][1]["max_results"] == 5 and calls[0][1]["include_raw_content"] is False
    payload = calls[1][1]
    assert payload["model"] == MODEL and "tools" not in payload and "tool_choice" not in payload
    evidence = json.loads(payload["messages"][1]["content"])["evidencias"]
    assert len(json.dumps(evidence, ensure_ascii=False).encode("utf-8")) <= 1024
    assert len(evidence) == 1
    assert "entrada=100 salida=30 total=130" in caplog.text
    assert "créditos=1" in caplog.text
    assert "secret" not in caplog.text


def test_no_sources_stops_before_groq(monkeypatch):
    monkeypatch.setattr(provider, "post", lambda *a, **k: mock_response({"results": []}))
    with pytest.raises(SourceRecoveryError):
        GroqAnalyzer("key", MODEL, TavilySearch("key")).analyze("texto")


def test_search_error_and_invalid_urls(monkeypatch):
    monkeypatch.setattr(provider, "post", lambda *a, **k: mock_response({"results": [{"url":"javascript:bad", "title":"x", "content":"x"}]}))
    assert TavilySearch("key").search("texto") == []
    monkeypatch.setattr(provider, "post", lambda *a, **k: mock_response({"detail":"secret"}, 401))
    with pytest.raises(SearchError):
        TavilySearch("key").search("texto")


def test_rate_limit_from_groq_not_retried(monkeypatch):
    class Search:
        def search(self, claim):
            return [{"url":"https://example.org", "title":"x", "content":"x"}]
    calls = []
    def post(*a, **k):
        calls.append(1)
        return mock_response({}, 429, {"Retry-After":"120"})
    monkeypatch.setattr(provider, "post", post)
    analyzer = GroqAnalyzer("key", MODEL, Search())
    with pytest.raises(RateLimitError): analyzer.analyze("a")
    with pytest.raises(RateLimitError): analyzer.analyze("b")
    assert len(calls) == 1
    assert retry_seconds("nan") is None


def test_insufficient_has_no_score(monkeypatch):
    class Search:
        def search(self, claim): return [{"url":"https://example.org", "title":"x", "content":"x"}]
    monkeypatch.setattr(provider, "post", lambda *a, **k: mock_response({"choices":[{"message":{"content":'{"label":"insufficient","veracity_percent":50,"explanation":"Falta información."}'}}]}))
    label, score, _, _ = GroqAnalyzer("key", MODEL, Search()).analyze("a")
    assert label == AnalysisLabel.INSUFFICIENT and score is None


def test_cache_expires_and_new_search_occurs(monkeypatch):
    import app.groq_client as module
    clock = [100.0]
    monkeypatch.setattr(module.time, "monotonic", lambda: clock[0])
    counts = {"search": 0, "model": 0}
    class Search:
        def search(self, claim):
            counts["search"] += 1
            return [{"url": "https://example.org", "title": "x", "content": "dato"}]
    def post(*args, **kwargs):
        counts["model"] += 1
        return mock_response({"choices": [{"message": {"content": '{"label":"supported","veracity_percent":80,"explanation":"Evidencia."}'}}]})
    monkeypatch.setattr(provider, "post", post)
    analyzer = GroqAnalyzer("key", MODEL, Search())
    analyzer.analyze("texto")
    analyzer.analyze("texto")
    assert counts == {"search": 1, "model": 1}
    clock[0] += 301
    analyzer.analyze("texto")
    assert counts == {"search": 2, "model": 2}
