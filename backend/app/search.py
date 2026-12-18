"""Independent, bounded web retrieval using Tavily."""
import logging
import os
from urllib.parse import urlsplit, urlunsplit

import httpx
from app import provider

logger = logging.getLogger("fakelens.search")


class SearchError(Exception):
    pass


class TavilySearch:
    def __init__(self, api_key: str):
        self._api_key = api_key

    def search(self, claim: str) -> list[dict[str, str]]:
        try:
            response = provider.post(
                "https://api.tavily.com/search",
                headers={"Authorization": f"Bearer {self._api_key}"},
                json={"query": claim, "search_depth": "basic", "max_results": 5,
                      "include_raw_content": False, "include_answer": False,
                      "auto_parameters": False, "include_usage": True},
                timeout=30.0,
            )
            response.raise_for_status()
            data = response.json()
            if not isinstance(data, dict) or not isinstance(data.get("results"), list):
                raise ValueError("Formato de búsqueda incompatible")
        except (httpx.HTTPError, ValueError) as exc:
            status = exc.response.status_code if isinstance(exc, httpx.HTTPStatusError) else None
            if status in (429, 432, 433):
                raise provider.SearchLimit(exc.response.headers.get("Retry-After")) from exc
            logger.warning("Tavily búsqueda fallida: tipo=%s estado=%s", type(exc).__name__, status)
            raise SearchError("No se pudo completar la búsqueda web.") from exc
        credits = data["usage"].get("credits") if isinstance(data.get("usage"), dict) else None
        logger.info("Tavily búsqueda: créditos=%s", credits if isinstance(credits, (int, float)) else None)
        results, seen = [], set()
        for item in data["results"]:
            if not isinstance(item, dict):
                continue
            url, title, content = item.get("url"), item.get("title"), item.get("content")
            if not all(isinstance(x, str) for x in (url, title, content)) or not content.strip():
                continue
            if len(url) > 2048:
                continue
            try:
                parts = urlsplit(url)
                if parts.scheme.lower() not in ("http", "https") or not parts.hostname or parts.username or parts.password:
                    continue
                key = urlunsplit((parts.scheme.lower(), parts.netloc.lower(), parts.path.rstrip("/"), parts.query, ""))
            except ValueError:
                continue
            if key in seen:
                continue
            seen.add(key)
            results.append({"url": url, "title": title[:500], "content": content})
            if len(results) == 5:
                break
        return results


def context_limit() -> int:
    """Maximum UTF-8 bytes of serialized evidence, conservatively bounding input size."""
    try:
        return max(1024, min(int(os.getenv("FAKELENS_CONTEXT_BYTES", "12000")), 64000))
    except ValueError:
        return 12000
