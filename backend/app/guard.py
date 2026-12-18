"""Reject unauthorised/oversized traffic before parsing JSON or scheduling jobs."""
import asyncio
import sqlite3

from fastapi import HTTPException, Request
from starlette.responses import JSONResponse
from starlette.requests import ClientDisconnect
from starlette.datastructures import MutableHeaders

MAX_BODY = 16384


class Guard:
    def __init__(self, app, access):
        self.app, self.access = app, access

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)

        async def safe_send(message):
            if message["type"] == "http.response.start":
                MutableHeaders(scope=message)["Cache-Control"] = "no-store"
            await send(message)

        request = Request(scope, receive)
        try:
            self.access.authorize(request)
            if request.method == "PUT":
                if request.headers.get("content-type", "").split(";")[0].strip().lower() != "application/json":
                    raise HTTPException(415)
                body = bytearray()
                async with asyncio.timeout(8):
                    async for part in request.stream():
                        if len(body) + len(part) > MAX_BODY:
                            raise HTTPException(413)
                        body.extend(part)

                async def replay():
                    return {"type": "http.request", "body": bytes(body), "more_body": False}
                receive = replay
        except HTTPException as exc:
            return await JSONResponse({"detail": exc.detail}, exc.status_code, headers=exc.headers)(scope, receive, safe_send)
        except ClientDisconnect:
            return
        except (TimeoutError, sqlite3.Error):
            return await JSONResponse({"detail": "Servicio no disponible"}, 503)(scope, receive, safe_send)
        await self.app(scope, receive, safe_send)
