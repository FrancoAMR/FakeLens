import json
import os
from pathlib import Path
from typing import Any

import httpx

from app.schemas import AnalysisLabel


def load_local_env(path: Path) -> None:
    """Load simple KEY=VALUE entries without printing secrets."""
    if not path.is_file():
        return
    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        if key.startswith("$env:"):
            key = key[5:]
        value = value.strip().strip('"').strip("'")
        if key and key not in os.environ:
            os.environ[key] = value


class GroqAnalyzer:
    def __init__(self, api_key: str, model: str) -> None:
        self._api_key = api_key
        self._model = model

    @property
    def model(self) -> str:
        return self._model

    @classmethod
    def from_env(cls, env_path: Path) -> "GroqAnalyzer | None":
        load_local_env(env_path)
        api_key = os.environ.get("GROQ_API_KEY") or os.environ.get("AI_API_KEY")
        if not api_key:
            return None
        return cls(api_key, os.environ.get("GROQ_MODEL", "openai/gpt-oss-20b"))

    def analyze(self, claim: str) -> tuple[AnalysisLabel, float, str]:
        prompt = (
            "Analiza esta afirmación en español de forma breve y sencilla. Devuelve únicamente JSON válido con "
            "las claves label, veracity_percent y explanation. label debe ser exactamente "
            "supported, refuted_misleading o insufficient. veracity_percent debe ser un número entero entre 0 y 100 "
            "que represente una estimación orientativa de veracidad, no una certeza. "
            "Si no hay información suficiente, usa insufficient y un porcentaje bajo o intermedio. "
            "La explicación debe estar en español y tener como máximo dos frases. No inventes fuentes.\n\n"
            f"Afirmación: {claim}"
        )
        response = httpx.post(
            "https://api.groq.com/openai/v1/chat/completions",
            headers={"Authorization": f"Bearer {self._api_key}"},
            json={
                "model": self._model,
                "temperature": 0.1,
                "response_format": {"type": "json_object"},
                "messages": [
                    {"role": "system", "content": "Eres un asistente de análisis factual prudente."},
                    {"role": "user", "content": prompt},
                ],
            },
            timeout=30.0,
        )
        response.raise_for_status()
        payload: Any = response.json()
        content = payload["choices"][0]["message"]["content"]
        result = json.loads(content)
        label = AnalysisLabel(result["label"])
        percent = float(result["veracity_percent"])
        if not 0 <= percent <= 100:
            raise ValueError("Groq devolvió un porcentaje fuera del rango 0..100.")
        explanation = str(result.get("explanation", ""))[:500]
        return label, percent / 100, explanation
