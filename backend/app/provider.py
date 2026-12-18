"""Bound provider responses before decoding; never forward provider bodies on error."""
import asyncio
import time
from contextvars import ContextVar

import httpx

owner = ContextVar("owner", default="local")
deadline = ContextVar("deadline", default=float("inf"))


def post(url, *, headers, json, timeout):
    remaining = deadline.get() - time.monotonic()
    if remaining <= 0:
        raise httpx.TimeoutException("Tiempo agotado")
    try:
        return asyncio.run(_bounded_post(url, headers, json, min(timeout, remaining)))
    except TimeoutError:
        raise httpx.TimeoutException("Tiempo agotado") from None


async def _bounded_post(url, headers, payload, timeout):
    # Runs in the inference thread; a slow trickle must not keep the slot forever.
    async with asyncio.timeout(timeout), httpx.AsyncClient(trust_env=False, timeout=timeout) as client:
        async with client.stream("POST", url, headers={**headers, "Accept-Encoding": "identity"},
                                 json=payload) as response:
            response.raise_for_status()
            if response.headers.get("content-encoding", "identity") != "identity":
                raise ValueError("Codificación no admitida")
            body = bytearray()
            async for chunk in response.aiter_raw():
                if len(body) + len(chunk) > 512 * 1024:
                    raise ValueError("Respuesta demasiado grande")
                body.extend(chunk)
            return httpx.Response(response.status_code, content=bytes(body), request=response.request)


class SearchLimit(Exception):
    def __init__(self, retry_after):
        self.retry_after = retry_after
