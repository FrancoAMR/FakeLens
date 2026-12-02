import argparse
import json
from collections import Counter
from pathlib import Path
from typing import Any

import joblib
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import Pipeline

from app.schemas import AnalysisLabel


def read_training_data(path: Path) -> tuple[list[str], list[str]]:
    claims: list[str] = []
    labels: list[str] = []
    allowed_labels = {label.value for label in AnalysisLabel}

    with path.open(encoding="utf-8") as source:
        for line_number, line in enumerate(source, start=1):
            if not line.strip():
                continue
            try:
                record: Any = json.loads(line)
            except json.JSONDecodeError as error:
                raise ValueError(f"JSON inválido en la línea {line_number}.") from error
            if not isinstance(record, dict):
                raise ValueError(f"La línea {line_number} debe ser un objeto JSON.")
            claim = record.get("claim")
            label = record.get("label")
            if not isinstance(claim, str) or not claim.strip():
                raise ValueError(f"La línea {line_number} no contiene una afirmación válida.")
            if not isinstance(label, str) or label not in allowed_labels:
                raise ValueError(f"Etiqueta no permitida en la línea {line_number}: {label!r}.")
            claims.append(claim.strip())
            labels.append(label)

    counts = Counter(labels)
    missing_or_small = sorted(
        label.value for label in AnalysisLabel if counts[label.value] < 2
    )
    if missing_or_small:
        raise ValueError(
            "Se requieren al menos dos ejemplos por clase; clases insuficientes: "
            + ", ".join(missing_or_small)
        )
    return claims, labels


def train(input_path: Path, output_path: Path) -> None:
    claims, labels = read_training_data(input_path)
    pipeline = Pipeline(
        [
            (
                "tfidf",
                TfidfVectorizer(
                    lowercase=True,
                    strip_accents="unicode",
                    ngram_range=(1, 2),
                    max_features=50_000,
                ),
            ),
            (
                "classifier",
                LogisticRegression(
                    class_weight="balanced",
                    max_iter=1_000,
                    random_state=42,
                ),
            ),
        ]
    )
    pipeline.fit(claims, labels)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    joblib.dump(pipeline, output_path)


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Entrena la línea base TF-IDF + regresión logística."
    )
    parser.add_argument("--input", type=Path, required=True, help="Corpus JSONL de entrenamiento.")
    parser.add_argument("--output", type=Path, required=True, help="Ruta del artefacto joblib.")
    args = parser.parse_args()
    train(args.input, args.output)


if __name__ == "__main__":
    main()
