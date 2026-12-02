from pathlib import Path
from typing import Protocol, Sequence

import joblib

from app.schemas import AnalysisLabel


class PredictivePipeline(Protocol):
    classes_: Sequence[str]

    def predict_proba(self, claims: list[str]) -> Sequence[Sequence[float]]: ...


class Predictor(Protocol):
    def predict(self, claim: str) -> tuple[AnalysisLabel, float]: ...


class TfidfLogisticBaseline:
    def __init__(self, pipeline: PredictivePipeline) -> None:
        self._pipeline = pipeline

    def predict(self, claim: str) -> tuple[AnalysisLabel, float]:
        probabilities = self._pipeline.predict_proba([claim])[0]
        class_index = max(range(len(probabilities)), key=probabilities.__getitem__)
        label = AnalysisLabel(str(self._pipeline.classes_[class_index]))
        return label, float(probabilities[class_index])


def load_baseline(path: Path) -> TfidfLogisticBaseline | None:
    if not path.is_file():
        return None
    pipeline = joblib.load(path)
    if not hasattr(pipeline, "predict_proba") or not hasattr(pipeline, "classes_"):
        raise ValueError(f"El artefacto en {path} no contiene un clasificador compatible.")
    return TfidfLogisticBaseline(pipeline)
