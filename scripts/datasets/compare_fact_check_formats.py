import argparse
import csv
import json
import sqlite3
import re
import tempfile
from collections import Counter
from datetime import date, datetime, timezone
from pathlib import Path

import ijson


REPO_ROOT = Path(__file__).resolve().parents[2]

DEFAULT_DATA_ROOT = (
    REPO_ROOT.parent
    / "FakeLens-data"
    / "fact-check-insights"
)

MAX_EXAMPLES = 10

CLAIM_FIELDS = {
    "claimReviewed": "claimReviewed",
    "url": "url",
    "datePublished": "datePublished",
    "author.name": "author.name",
    "reviewRating.alternateName":
        "reviewRating.alternateName",
    "reviewRating.ratingValue":
        "reviewRating.ratingValue",
    "reviewRating.ratingExplanation":
        "reviewRating.ratingExplanation",
}

MEDIA_FIELDS = {
    "url": "url",
    "mediaAuthenticityCategory":
        "mediaAuthenticityCategory",
    "originalMediaContextDescription":
        "originalMediaContextDescription",
    "originalMediaLink": "originalMediaLink",
    "itemReviewed.contentUrl":
        "itemReviewed.contentUrl",
}


def normalize_value(value):
    if value is None:
        return ""

    if isinstance(value, (dict, list)):
        return json.dumps(
            value,
            ensure_ascii=False,
            sort_keys=True,
            default=str,
        )

    return str(value).strip()

def normalize_date(value):
    value = normalize_value(value)

    if not value:
        return ""

    original_value = value

    try:
        return date.fromisoformat(value).isoformat()
    except ValueError:
        pass

    try:
        if value.endswith(" UTC"):
            value = value[:-4] + "+00:00"

        elif value.endswith("Z"):
            value = value[:-1] + "+00:00"

        parsed_date = datetime.fromisoformat(value)

        if parsed_date.tzinfo is not None:
            parsed_date = parsed_date.astimezone(
                timezone.utc
            )

        return parsed_date.date().isoformat()

    except ValueError:
        match = re.fullmatch(
            r"(\d{5,}-\d{2}-\d{2})(?: 00:00:00 UTC)?",
            original_value,
        )

        if match:
            return f"INVALID_DATE:{match.group(1)}"

        return f"INVALID_DATE:{original_value}"
    
def get_nested_value(record, path):
    current = record

    for key in path.split("."):
        if not isinstance(current, dict):
            return None

        current = current.get(key)

    return current


def configure_csv_limit():
    csv.field_size_limit(10_000_000)


def get_json_root_keys(json_path):
    keys = []

    with json_path.open("rb") as file:
        for prefix, event, value in ijson.parse(file):
            if prefix == "" and event == "map_key":
                keys.append(value)

    return keys


def create_table(connection):
    connection.execute("""
        CREATE TABLE records (
            id TEXT PRIMARY KEY,
            payload TEXT NOT NULL
        )
    """)

    connection.commit()


def load_json_records(
    connection,
    json_path,
    array_name,
    fields,
):
    stats = Counter()
    duplicate_examples = []

    with json_path.open("rb") as file:
        records = ijson.items(
            file,
            f"{array_name}.item",
        )

        for record in records:
            stats["total_records"] += 1

            record_id = normalize_value(
                record.get("id")
            )

            if not record_id:
                stats["missing_ids"] += 1
                continue

            payload = {
                field: normalize_value(
                    get_nested_value(record, path)
                )
                for field, path in fields.items()
            }

            cursor = connection.execute(
                """
                INSERT OR IGNORE INTO records
                (id, payload)
                VALUES (?, ?)
                """,
                (
                    record_id,
                    json.dumps(
                        payload,
                        ensure_ascii=False,
                    ),
                ),
            )

            if cursor.rowcount == 0:
                stats["duplicate_ids"] += 1

                if len(duplicate_examples) < MAX_EXAMPLES:
                    duplicate_examples.append(record_id)
            else:
                stats["unique_ids"] += 1

    connection.commit()

    return {
        "total_records": stats["total_records"],
        "unique_ids": stats["unique_ids"],
        "missing_ids": stats["missing_ids"],
        "duplicate_ids": stats["duplicate_ids"],
        "duplicate_examples": duplicate_examples,
    }


def compare_csv_records(
    connection,
    csv_path,
    fields,
):
    stats = Counter()
    differences = Counter()

    seen_ids = set()
    csv_only_examples = []
    duplicate_examples = []
    mismatch_examples = []

    with csv_path.open(
        "r",
        encoding="utf-8-sig",
        newline="",
    ) as file:

        reader = csv.DictReader(file)

        available_columns = set(
            reader.fieldnames or []
        )

        if "id" not in available_columns:
            raise ValueError(
                f"Missing id column: {csv_path}"
            )

        comparable_fields = [
            field
            for field in fields
            if field in available_columns
        ]

        unavailable_fields = [
            field
            for field in fields
            if field not in available_columns
        ]

        for record in reader:
            stats["total_records"] += 1

            record_id = normalize_value(
                record.get("id")
            )

            if not record_id:
                stats["missing_ids"] += 1
                continue

            if record_id in seen_ids:
                stats["duplicate_ids"] += 1

                if len(duplicate_examples) < MAX_EXAMPLES:
                    duplicate_examples.append(record_id)

                continue

            seen_ids.add(record_id)
            stats["unique_ids"] += 1

            row = connection.execute(
                """
                SELECT payload
                FROM records
                WHERE id = ?
                """,
                (record_id,),
            ).fetchone()

            if row is None:
                stats["csv_only_ids"] += 1

                if len(csv_only_examples) < MAX_EXAMPLES:
                    csv_only_examples.append(record_id)

                continue

            stats["shared_ids"] += 1

            json_record = json.loads(row[0])
            changed_fields = []

            for field in comparable_fields:
                csv_value = normalize_value(
                    record.get(field)
                )

                json_value = json_record.get(
                    field, ""
                )

                if field == "datePublished":
                    csv_value = normalize_date(csv_value)
                    json_value = normalize_date(json_value)

                if csv_value != json_value:
                    differences[field] += 1
                    changed_fields.append(field)


            if changed_fields:
                stats["records_with_differences"] += 1

                if len(mismatch_examples) < MAX_EXAMPLES:
                    mismatch_examples.append({
                        "id": record_id,
                        "different_fields": changed_fields,
                    })
            else:
                stats["matching_records"] += 1

    json_only_count = 0
    json_only_examples = []

    for (record_id,) in connection.execute(
        "SELECT id FROM records"
    ):
        if record_id not in seen_ids:
            json_only_count += 1

            if len(json_only_examples) < MAX_EXAMPLES:
                json_only_examples.append(record_id)

    return {
        "total_records": stats["total_records"],
        "unique_ids": stats["unique_ids"],
        "missing_ids": stats["missing_ids"],
        "duplicate_ids": stats["duplicate_ids"],
        "duplicate_examples": duplicate_examples,
        "shared_ids": stats["shared_ids"],
        "csv_only_ids": stats["csv_only_ids"],
        "json_only_ids": json_only_count,
        "matching_records": stats["matching_records"],
        "records_with_differences":
            stats["records_with_differences"],
        "field_differences": dict(differences),
        "comparable_fields": comparable_fields,
        "unavailable_csv_fields": unavailable_fields,
        "csv_only_examples": csv_only_examples,
        "json_only_examples": json_only_examples,
        "mismatch_examples": mismatch_examples,
    }


def compare_dataset(
    json_path,
    csv_path,
    array_name,
    fields,
):
    with tempfile.TemporaryDirectory() as temp_dir:
        database_path = (
            Path(temp_dir) / "comparison.sqlite"
        )

        connection = sqlite3.connect(database_path)

        try:
            create_table(connection)

            print(f"Reading JSON: {array_name}")

            json_stats = load_json_records(
                connection,
                json_path,
                array_name,
                fields,
            )

            print(f"Comparing CSV: {csv_path.name}")

            csv_stats = compare_csv_records(
                connection,
                csv_path,
                fields,
            )

            equivalent_ids = (
                csv_stats["csv_only_ids"] == 0
                and csv_stats["json_only_ids"] == 0
            )

            equivalent_fields = (
                csv_stats["shared_ids"] > 0
                and bool(csv_stats["comparable_fields"])
                and csv_stats["records_with_differences"] == 0
            )

            clean_ids = (
                json_stats["missing_ids"] == 0
                and csv_stats["missing_ids"] == 0
                and json_stats["duplicate_ids"] == 0
                and csv_stats["duplicate_ids"] == 0
            )

            return {
                "json": json_stats,
                "csv": csv_stats,
                "equivalent_id_sets": equivalent_ids,
                "equivalent_comparable_fields":
                    equivalent_fields,
                "clean_identifiers": clean_ids,
                "selected_fields_match": (
                    equivalent_ids
                    and equivalent_fields
                    and clean_ids
                    and not csv_stats["unavailable_csv_fields"]
                ),
            }

        finally:
            connection.close()


def main():
    parser = argparse.ArgumentParser(
        description=(
            "Compare Fact-Check Insights "
            "JSON and CSV exports."
        )
    )

    parser.add_argument(
        "--data-dir",
        type=Path,
        default=DEFAULT_DATA_ROOT,
    )

    args = parser.parse_args()
    data_root = args.data_dir.resolve()

    raw_dir = data_root / "raw"
    reports_dir = data_root / "reports"

    json_path = raw_dir / "fact_check_insights.json"
    claim_path = raw_dir / "claim_review.csv"
    media_path = raw_dir / "media_review.csv"

    for path in (json_path, claim_path, media_path):
        if not path.is_file():
            raise FileNotFoundError(
                f"Required file not found: {path}"
            )

    configure_csv_limit()

    reports_dir.mkdir(
        parents=True,
        exist_ok=True,
    )

    root_keys = get_json_root_keys(json_path)

    print("JSON root keys:", root_keys)

    required_arrays = {
        "claimReviews",
        "mediaReviews",
    }

    missing_arrays = required_arrays.difference(
        root_keys
    )

    if missing_arrays:
        raise ValueError(
            f"Missing JSON arrays: {missing_arrays}"
        )

    report = {
        "generated_at": datetime.now(
            timezone.utc
        ).isoformat(),

        "json_root_keys": root_keys,

        "claim_review": compare_dataset(
            json_path,
            claim_path,
            "claimReviews",
            CLAIM_FIELDS,
        ),

        "media_review": compare_dataset(
            json_path,
            media_path,
            "mediaReviews",
            MEDIA_FIELDS,
        ),
    }

    report_path = (
        reports_dir / "format_comparison.json"
    )

    with report_path.open(
        "w",
        encoding="utf-8",
    ) as file:
        json.dump(
            report,
            file,
            indent=2,
            ensure_ascii=False,
        )

    for name in ("claim_review", "media_review"):
        result = report[name]
        csv_result = result["csv"]

        print(f"\n{name.upper()}")
        print("-" * 40)

        print(
            "JSON records:",
            result["json"]["total_records"],
        )

        print(
            "CSV records:",
            csv_result["total_records"],
        )

        print(
            "Shared IDs:",
            csv_result["shared_ids"],
        )

        print(
            "JSON-only IDs:",
            csv_result["json_only_ids"],
        )

        print(
            "CSV-only IDs:",
            csv_result["csv_only_ids"],
        )

        print(
            "Records with differences:",
            csv_result["records_with_differences"],
        )

        print(
            "Equivalent ID sets:",
            result["equivalent_id_sets"],
        )

        print(
            "Selected fields match:",
            result["selected_fields_match"],
        )

    print(f"\nReport saved: {report_path}")


if __name__ == "__main__":
    main()