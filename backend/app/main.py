import json
import os
from pathlib import Path
from uuid import uuid4

from fastapi import FastAPI, HTTPException
import httpx

from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from app.access import Access, DB
from app.guard import Guard
from app.search import TavilySearch
from app.operations import operation_router
from app.groq_client import GroqAnalyzer, SourceRecoveryError, SearchConfigurationError, RateLimitError
from app.schemas import AnalyzeRequest, AnalyzeResponse


mode = os.getenv("FAKELENS_MODE", "local")
if mode not in ("remote", "local"):
    raise RuntimeError("Modo no reconocido")
remote = mode == "remote"
predictor = None
access = None
if remote:
    os.umask(0o077)
    if not all(os.getenv(k, "").strip() for k in ("GROQ_API_KEY", "TAVILY_API_KEY")):
        raise RuntimeError("Faltan credenciales de proveedores")
    if not os.getenv("GROQ_MODEL", "openai/gpt-oss-20b").strip():
        raise RuntimeError("Falta el identificador del modelo")
    groq_analyzer = GroqAnalyzer(
        os.environ["GROQ_API_KEY"], os.getenv("GROQ_MODEL", "openai/gpt-oss-20b"),
        TavilySearch(os.environ["TAVILY_API_KEY"]),
    )
    access = Access(DB, int(os.getenv("FAKELENS_DAILY_LIMIT", "20")),
                    int(os.getenv("FAKELENS_GLOBAL_DAILY_LIMIT", "50")))
else:
    root = Path(__file__).resolve().parents[1]
    groq_analyzer = GroqAnalyzer.from_env(root / ".env")
    if groq_analyzer is None:
        from app.baseline import load_baseline
        predictor = load_baseline(Path(os.getenv("FAKELENS_MODEL_PATH", root / "artifacts/isot-text-baseline.joblib")))

app = FastAPI(
    title="FakeLens API",
    description="Prototipo de análisis textual para apoyar la verificación humana.",
    version="0.2.0",
    openapi_url=None if remote else "/openapi.json",
    docs_url=None if remote else "/docs",
    redoc_url=None if remote else "/redoc",
)


@app.get("/healthz")
def health() -> dict[str, bool | str]:
    return {
        "status": "ok",
        "model_ready": groq_analyzer.search_ready if groq_analyzer is not None else predictor is not None,
    }


def analyze(request: AnalyzeRequest) -> AnalyzeResponse:
    if groq_analyzer is None and predictor is None:
        raise HTTPException(
            status_code=503,
            detail=(
                "No hay un modelo entrenado configurado. Entrena la línea base con "
                "datos autorizados antes de solicitar análisis."
            ),
        )

    if groq_analyzer is not None:
        try:
            label, score, explanation, evidence = groq_analyzer.analyze(request.claim)
        except SearchConfigurationError as error:
            raise HTTPException(status_code=503, detail="Configura TAVILY_API_KEY en el backend para habilitar la búsqueda web.") from error
        except RateLimitError as error:
            headers = {"Retry-After": str(error.retry_after)} if error.retry_after is not None else None
            raise HTTPException(status_code=429, detail={"code": "rate_limit_exceeded", "retry_after_seconds": error.retry_after}, headers=headers) from error
        except SourceRecoveryError as error:
            raise HTTPException(status_code=502, detail="No se pudieron recuperar fuentes de la búsqueda web. Inténtalo nuevamente.") from error
        except (httpx.HTTPError, KeyError, IndexError, TypeError, ValueError, json.JSONDecodeError) as error:
            raise HTTPException(status_code=502, detail="No se pudo completar la búsqueda o el análisis con Groq.") from error
        model_name = f"groq/{groq_analyzer.model}"
        limitations = [
            "La puntuación es una valoración del modelo y no una probabilidad objetiva de verdad.",
            "Las fuentes proceden de una búsqueda automatizada y deben comprobarse de forma independiente.",
            "El resultado no sustituye la verificación humana.",
        ]
    else:
        label, score = predictor.predict(request.claim)  # type: ignore[union-attr]
        model_name = "tfidf-logistic-baseline"
        explanation = None
        evidence = []
        limitations = [
            "La puntuación no está calibrada y no representa una probabilidad objetiva de verdad.",
            "Esta línea base clasifica texto y no recupera ni contrasta evidencias.",
            "El resultado no sustituye la verificación humana.",
        ]
    return AnalyzeResponse(
        request_id=uuid4(),
        model=model_name,
        label=label,
        score=score,
        explanation=explanation,
        evidence=evidence,
        limitations=limitations,
    )


if access is None:
    app.post("/v1/analyze", response_model=AnalyzeResponse)(analyze)
else:
    app.add_middleware(Guard, access=access)

    @app.exception_handler(RequestValidationError)
    async def invalid_body(request, exc):
        return JSONResponse({"detail": "Solicitud inválida"}, status_code=422)

app.include_router(operation_router(analyze, access))
