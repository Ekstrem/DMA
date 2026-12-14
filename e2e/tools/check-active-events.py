#!/usr/bin/env python3
"""Read-only gate for @DO's Query active-event TSV; never queries or writes prod.

Input must be freshly exported from Commands.DomainEvents using COUNT(*) with an
exact SubjectName = design_id || ':' || api_version, not COUNT(DISTINCT Id): Id
identifies the aggregate, while (Id, Version) identifies an event. Exit 0 when
all active documents have events, 1 on missing events, 2 on invalid/incomplete
input. The producer owns the SQL and provenance of its export.
"""

import argparse
import csv
import pathlib
import sys

FIELDS = ("query_api_id", "design_id", "api_version", "status", "event_count")


def check(path: pathlib.Path, expected: int) -> int:
    try:
        with path.open("r", encoding="utf-8-sig", newline="") as handle:
            reader = csv.DictReader(handle, delimiter="\t")
            if reader.fieldnames != list(FIELDS):
                raise ValueError(f"ожидались столбцы {FIELDS}, получены {reader.fieldnames}")
            rows = list(reader)
    except (OSError, UnicodeError, csv.Error, ValueError) as exc:
        print(f"[exit 2] неверный TSV: {exc}")
        return 2
    if len(rows) != expected:
        print(f"[exit 2] неполный срез: {len(rows)} строк вместо {expected}")
        return 2
    seen_ids = set()
    seen_subjects = set()
    missing = []
    try:
        for row in rows:
            if None in row or not all(row.values()):
                raise ValueError(f"пустая ячейка или лишний столбец: {row}")
            ident = row["query_api_id"]
            subject = f'{row["design_id"]}:{row["api_version"]}'
            if ident in seen_ids or subject in seen_subjects:
                raise ValueError(f"дублирован query_api_id либо SubjectName={subject}")
            seen_ids.add(ident)
            seen_subjects.add(subject)
            if row["status"].lower() == "deprecated":
                raise ValueError(f"в срезе активных есть Deprecated: {ident}")
            count_text = row["event_count"]
            if not count_text.isdecimal():
                raise ValueError(f"нецелый неотрицательный event_count у {subject}: {count_text!r}")
            if int(count_text) == 0:
                missing.append((ident, subject))
    except ValueError as exc:
        print(f"[exit 2] неверный TSV: {exc}")
        return 2
    print(f"активных Query {len(rows)}/{expected}; с событиями {len(rows)-len(missing)}/{expected}")
    for ident, subject in missing:
        print(f"  НЕТ СОБЫТИЙ: query_api_id={ident}, SubjectName={subject}")
    if missing:
        print(f"[exit 1] активных без событий: {len(missing)}/{expected}")
        return 1
    print(f"[exit 0] у всех {expected} активных Query есть события (по входному TSV)")
    return 0


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("tsv", type=pathlib.Path, help="read-only выгрузка @DO с COUNT(*) по точному SubjectName")
    parser.add_argument("--expect", type=int, default=25, help="ожидаемое число активных документов (default: 25)")
    args = parser.parse_args()
    if args.expect < 1:
        parser.error("--expect должен быть положительным")
    sys.exit(check(args.tsv, args.expect))
