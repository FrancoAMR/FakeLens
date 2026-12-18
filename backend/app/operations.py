"""Short-lived handoff between the local API and a suspendable MV3 worker."""

import asyncio
import hashlib
import sqlite3
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from uuid import UUID

from app import provider
from app.access import Access, limited
from fastapi import Request, APIRouter, BackgroundTasks, HTTPException, Response
from fastapi.concurrency import run_in_threadpool

from app.schemas import AnalyzeRequest, AnalyzeResponse


@dataclass
class Operation:
    fingerprint: bytes
    ready: asyncio.Event = field(default_factory=asyncio.Event)
    result: AnalyzeResponse | None = None
    error: HTTPException | None = None
    finished_at: int = 0


def operation_router(analyze: Callable[[AnalyzeRequest], AnalyzeResponse], access: Access | None = None) -> APIRouter:
    router = APIRouter(prefix="/v1/operations")
    # Only the local server's event loop accesses this map. No disk history.
    operations: dict[tuple[str, UUID], Operation] = {}

    async def run(key: tuple[str, UUID], request: AnalyzeRequest, job: Operation) -> None:
        tenant = provider.owner.set(key[0])
        budget = provider.deadline.set(time.monotonic() + 75)
        try:
            job.result = await run_in_threadpool(analyze, request)
        except HTTPException as error:
            # Do not retain tracebacks, provider payloads or credentials.
            job.error = HTTPException(error.status_code, error.detail, error.headers)
        except Exception:
            job.error = HTTPException(500, "No se pudo completar el análisis.")
        finally:
            provider.deadline.reset(budget)
            provider.owner.reset(tenant)
            job.finished_at = time.time_ns() // 1_000_000
            job.ready.set()
            asyncio.get_running_loop().call_later(300, operations.pop, key, None)

    @router.put("/{key}", status_code=202)
    async def start(key: UUID, request: AnalyzeRequest, tasks: BackgroundTasks, http: Request) -> Response:
        fingerprint = hashlib.sha256(request.claim.encode()).digest()
        # No await between checking and reserving the ID, even for concurrent PUTs.
        identity = (getattr(http.state, "owner", "local"), key)
        if identity not in operations:
            if access:
                if len(operations) >= 128 or any(not job.ready.is_set() for job in operations.values()):
                    raise limited(12)
                try:
                    access.admit(identity[0], http.state.ip)
                except sqlite3.Error:
                    raise HTTPException(503, "No se pudo reservar la cuota.") from None
            operations[identity] = Operation(fingerprint)
            tasks.add_task(run, identity, request, operations[identity])
        elif operations[identity].fingerprint != fingerprint:
            raise HTTPException(409, "Identificador de operación en uso.")
        return Response(status_code=202)

    @router.get("/{key}", response_model=AnalyzeResponse, responses={202: {"description": "En curso"}})
    async def status(key: UUID, response: Response, http: Request) -> AnalyzeResponse | Response:
        job = operations.get((getattr(http.state, "owner", "local"), key))
        if job is None:
            raise HTTPException(404, "Operación no disponible.")
        # Bound each wait below Chromium's 30 s fetch response deadline.
        try:
            await asyncio.wait_for(job.ready.wait(), timeout=12)
        except TimeoutError:
            return Response(status_code=202, headers={"Cache-Control": "no-store"})
        if access:
            # A long poll may outlive a credential or a revocation.
            try:
                access.authenticate(http.headers.get("authorization", ""))
            except sqlite3.Error:
                raise HTTPException(503) from None
        headers = {"Cache-Control": "no-store", "X-FakeLens-Finished-At": str(job.finished_at)}
        if job.error:
            raise HTTPException(job.error.status_code, job.error.detail, {**headers, **(job.error.headers or {})})
        if job.result is None:
            raise HTTPException(410, "Operación interrumpida.")
        response.headers.update(headers)
        return job.result

    return router
