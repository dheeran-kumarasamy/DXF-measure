"""Unified Excel (.xlsx/.xls) and CSV tabular reader."""
from __future__ import annotations

import csv
import io
from pathlib import Path
from typing import Any

import openpyxl
import xlrd


def _cell_to_str(val: Any) -> str:
    if val is None:
        return ""
    if isinstance(val, bool):
        return "true" if val else "false"
    if isinstance(val, float) and val.is_integer():
        return str(int(val))
    return str(val).strip()


def read_tabular_rows_from_bytes(
    data: bytes, filename: str = "", mimetype: str = ""
) -> list[list[str]]:
    """Read first sheet/table rows from .xlsx, .xls, or .csv bytes."""
    ext = Path(filename or "").suffix.lower()
    mime = (mimetype or "").lower()

    if ext == ".csv" or mime == "text/csv":
        text = data.decode("utf-8-sig", errors="replace")
        reader = csv.reader(io.StringIO(text))
        return [[_cell_to_str(c) for c in row] for row in reader if any(str(c).strip() for c in row)]

    if ext == ".xls" or mime == "application/vnd.ms-excel":
        try:
            book = xlrd.open_workbook(file_contents=data)
            sheet = book.sheet_by_index(0)
            rows: list[list[str]] = []
            for r in range(sheet.nrows):
                row_vals = [_cell_to_str(sheet.cell_value(r, c)) for c in range(sheet.ncols)]
                if any(row_vals):
                    rows.append(row_vals)
            return rows
        except Exception:
            # Some .xls exports are actually XML/xlsx or CSV; fall through to openpyxl/csv
            pass

    if ext in {".xlsx", ".xlsm", ".xls"} or "spreadsheet" in mime or "excel" in mime:
        try:
            wb = openpyxl.load_workbook(io.BytesIO(data), data_only=True, read_only=True)
            try:
                ws = wb.worksheets[0]
                rows = []
                for row in ws.iter_rows(values_only=True):
                    vals = [_cell_to_str(c) for c in row]
                    if any(vals):
                        rows.append(vals)
                return rows
            finally:
                wb.close()
        except Exception:
            # Fallback to CSV if content is plain text CSV with wrong extension
            text = data.decode("utf-8-sig", errors="replace")
            reader = csv.reader(io.StringIO(text))
            return [[_cell_to_str(c) for c in row] for row in reader if any(str(c).strip() for c in row)]

    text = data.decode("utf-8-sig", errors="replace")
    reader = csv.reader(io.StringIO(text))
    return [[_cell_to_str(c) for c in row] for row in reader if any(str(c).strip() for c in row)]


def read_tabular_rows_from_path(file_path: str | Path) -> list[list[str]]:
    path = Path(file_path)
    return read_tabular_rows_from_bytes(path.read_bytes(), filename=path.name)
