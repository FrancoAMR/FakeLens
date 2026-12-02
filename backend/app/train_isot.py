"""Train the FakeLens baseline on the ISOT True/Fake CSV files.

This script deliberately excludes the source-specific ``subject`` and ``date``
columns and reports validation/test metrics for a reproducible 70/15/15 split.
The resulting binary labels are FakeLens ``supported`` and
``refuted_misleading``; this dataset does not contain an ``insufficient`` class.
"""

import argparse
import csv
import json
import re
import unicodedata
from collections import Counter
from pathlib import Path
from typing import Iterable

import joblib
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, classification_report, f1_score
from sklearn.model_selection import train_test_split
from sklearn.pipeline import Pipeline


LABEL_TRUE = "supported"
LABEL_FAKE = "refuted_misleading"


def clean_text(value: str) -> str:
    value = unicodedata.normalize("NFKC", value)
    value = re.sub(r"https?://\S+|www\.\S+", " ", value, flags=re.IGNORECASE)
    value = re.sub(r"\([^)]*\breuters\b[^)]*\)", " ", value, flags=re.IGNORECASE)
    value = re.sub(r"\b(?:photo|image|picture)\s+by\s+[^.]+\.?", " ", value, flags=re.IGNORECASE)
    value = value.replace("’", "'").replace("‘", "'").replace("“", '"').replace("”", '"')
    value = re.sub(r"\s+", " ", value)
    return value.strip().lower()


def read_file(path: Path, label: str) -> Iterable[tuple[str, str]]:
    with path.open("r", encoding="utf-8-sig", newline="") as source:
        reader = csv.DictReader(source)
        required = {"title", "text"}
        if not required.issubset(reader.fieldnames or set()):
            raise ValueError(f"{path} debe contener las columnas title y text.")
        for row in reader:
            text = clean_text(f"{row.get('title', '')}\n{row.get('text', '')}")
            if text:
                yield text, label


def load_isot(true_path: Path, fake_path: Path) -> tuple[list[str], list[str], dict[str, int]]:
    records = list(read_file(true_path, LABEL_TRUE)) + list(read_file(fake_path, LABEL_FAKE))
    before = len(records)
    unique: dict[str, str] = {}
    for text, label in records:
        unique.setdefault(text, label)
    claims = list(unique)
    labels = [unique[claim] for claim in claims]
    return claims, labels, {"rows_after_empty_filter": before, "rows_after_dedup": len(claims)}


def metrics(model: Pipeline, claims: list[str], labels: list[str]) -> dict[str, object]:
    predicted = model.predict(claims)
    return {
        "accuracy": accuracy_score(labels, predicted),
        "macro_f1": f1_score(labels, predicted, average="macro"),
        "classification_report": classification_report(labels, predicted, output_dict=True),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Entrena FakeLens con ISOT.")
    parser.add_argument("--true", type=Path, required=True)
    parser.add_argument("--fake", type=Path, required=True)
    parser.add_argument("--model-output", type=Path, required=True)
    parser.add_argument("--metrics-output", type=Path, required=True)
    args = parser.parse_args()

    claims, labels, counts = load_isot(args.true, args.fake)
    train_claims, holdout_claims, train_labels, holdout_labels = train_test_split(
        claims, labels, test_size=0.30, stratify=labels, random_state=42
    )
    validation_claims, test_claims, validation_labels, test_labels = train_test_split(
        holdout_claims, holdout_labels, test_size=0.50, stratify=holdout_labels, random_state=42
    )

    model = Pipeline([
        ("tfidf", TfidfVectorizer(
            lowercase=True, strip_accents="unicode", ngram_range=(1, 2),
            min_df=5, max_df=0.90, max_features=30_000,
        )),
        ("classifier", LogisticRegression(C=4, max_iter=1_000, random_state=42)),
    ])
    model.fit(train_claims, train_labels)

    report = {
        "dataset": "ISOT True.csv + Fake.csv",
        "seed": 42,
        "labels": {"True.csv": LABEL_TRUE, "Fake.csv": LABEL_FAKE},
        "class_counts": dict(Counter(labels)),
        "counts": counts,
        "split_sizes": {"train": len(train_claims), "validation": len(validation_claims), "test": len(test_claims)},
        "validation": metrics(model, validation_claims, validation_labels),
        "test": metrics(model, test_claims, test_labels),
        "limitations": [
            "ISOT contiene dos clases; insufficient no está entrenada.",
            "El corpus está en inglés, mientras que la interfaz de FakeLens está orientada al español.",
            "Las métricas no representan desempeño sobre tweets actuales ni verificación factual.",
        ],
    }
    args.model_output.parent.mkdir(parents=True, exist_ok=True)
    args.metrics_output.parent.mkdir(parents=True, exist_ok=True)
    joblib.dump(model, args.model_output)
    args.metrics_output.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({"model": str(args.model_output), "metrics": str(args.metrics_output), **report["split_sizes"]}, ensure_ascii=False))


if __name__ == "__main__":
    main()
