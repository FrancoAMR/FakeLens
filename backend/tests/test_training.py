import json

import pytest

from app.baseline import load_baseline
from app.train import read_training_data, train


def test_training_rejects_missing_classes(tmp_path) -> None:
    source = tmp_path / "train.jsonl"
    source.write_text(
        "\n".join(
            json.dumps({"claim": f"Afirmación {index}", "label": "supported"})
            for index in range(3)
        ),
        encoding="utf-8",
    )
    with pytest.raises(ValueError, match="al menos dos ejemplos por clase"):
        read_training_data(source)


def test_baseline_training_and_loading_round_trip(tmp_path) -> None:
    source = tmp_path / "synthetic-train-only.jsonl"
    rows = [
        ("La fuente oficial confirma la fecha del evento.", "supported"),
        ("El registro público coincide con la cifra informada.", "supported"),
        ("La imagen fue publicada años antes del evento indicado.", "refuted_misleading"),
        ("El documento contradice el lugar que afirma el mensaje.", "refuted_misleading"),
        ("No se encuentra una fuente para verificar esta afirmación.", "insufficient"),
        ("Falta información para determinar si el dato es correcto.", "insufficient"),
    ]
    source.write_text(
        "\n".join(json.dumps({"claim": claim, "label": label}) for claim, label in rows),
        encoding="utf-8",
    )

    artifact = tmp_path / "model.joblib"
    train(source, artifact)
    predictor = load_baseline(artifact)

    assert predictor is not None
    label, score = predictor.predict("Falta información sobre la afirmación.")
    assert label.value in {"supported", "refuted_misleading", "insufficient"}
    assert 0 <= score <= 1
