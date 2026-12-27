"""Official state counts of public facilities from *Health Dynamics of India*, MoHFW.

*Health Dynamics of India (Infrastructure & Human Resources)* (formerly *Rural Health Statistics*) is
the Ministry of Health and Family Welfare's annual publication of state-reported facility counts. The
PDF is downloaded by hand into ``data/raw/hdi/`` (see docs/data-sources.md). This module reads two of
its state-wise tables:

* "Number of Sub-Centres, PHCs, CHCs functioning in rural & urban areas" (Table 1 in 2024-25), and
* "Number of Sub Divisional Hospital, District Hospital & Medical Colleges functioning" (Table 2).

Tables are found by their titles rather than page numbers, every column is checked against the
publication's own All India row, and the result is written to ``data/interim/hdi_state_counts.csv``
in the long format that ``coverage.py`` reads::

    state, category, official_count, table_ref, as_on, edition

CareRoute's categories combine the publication's columns as follows:

* ``sub_centre``, ``phc``, ``chc``: rural + urban. OpenStreetMap and the government directories it
  imported do not separate urban from rural facilities, and CareRoute maps both.
* ``sub_district_hospital``: standalone SDH + SDH functioning as a medical college.
* ``district_hospital``: standalone DH + DH functioning as a medical college. Some of the latter are
  mapped under their medical-college names, so coverage of district hospitals can be understated.
  This errs towards "data gap" rather than "underserved". Standalone medical colleges are not counted.
"""

from __future__ import annotations

import csv
import logging
import re
from dataclasses import dataclass
from datetime import date
from pathlib import Path

from .config import INTERIM_DIR, RAW_DIR

log = logging.getLogger(__name__)

HDI_RAW_DIR = RAW_DIR / "hdi"
HDI_STATE_COUNTS = INTERIM_DIR / "hdi_state_counts.csv"

PRIMARY_TITLE = re.compile(r"number of sub-?\s?centres,? phcs,? (?:&|and)? ?chcs functioning in rural\s*(?:&|and)\s*urban",
                           re.IGNORECASE)
HOSPITAL_TITLE = re.compile(r"number of sub divisional hospitals?,? district hospitals?\s*(?:&|and)\s*medical colleges? "
                            r"functioning", re.IGNORECASE)
AS_ON = re.compile(r"as on (\d{1,2})(?:st|nd|rd|th)?\s+([a-z]+),?\s+(\d{4})", re.IGNORECASE)
MONTHS = {m: i for i, m in enumerate(["january", "february", "march", "april", "may", "june", "july", "august",
                                      "september", "october", "november", "december"], start=1)}

# Column layout of each table, left to right after the state name.
PRIMARY_COLUMNS = ("sc_rural", "sc_urban", "phc_rural", "phc_urban", "chc_rural", "chc_urban")
HOSPITAL_COLUMNS = ("sdh", "sdh_as_mc", "dh", "dh_as_mc", "mc")

# CareRoute category -> (table, columns summed, how each column is described in table_ref).
CATEGORY_SOURCES = {
    "sub_centre": ("primary", (("sc_rural", "rural"), ("sc_urban", "urban"))),
    "phc": ("primary", (("phc_rural", "rural"), ("phc_urban", "urban"))),
    "chc": ("primary", (("chc_rural", "rural"), ("chc_urban", "urban"))),
    "sub_district_hospital": ("hospital", (("sdh", "standalone"), ("sdh_as_mc", "functioning as medical college"))),
    "district_hospital": ("hospital", (("dh", "standalone"), ("dh_as_mc", "functioning as medical college"))),
}


@dataclass
class StateTable:
    """One parsed state-wise table."""

    number: str | None          # "Table 1", as printed
    printed_page: str | None     # page number printed on the page
    as_on: date
    rows: dict[str, dict[str, int]]  # state name -> column -> count

    @property
    def ref(self) -> str:
        parts = [p for p in (self.number, f"p. {self.printed_page}" if self.printed_page else None) if p]
        return ", ".join(parts)


def parse_as_on(text: str) -> date:
    m = AS_ON.search(text)
    if not m:
        raise ValueError("no 'As on <date>' reference date found in the table")
    day, month, year = int(m.group(1)), MONTHS.get(m.group(2).lower()), int(m.group(3))
    if month is None:
        raise ValueError(f"unrecognised month in reference date: {m.group(0)!r}")
    return date(year, month, day)


def edition_for(as_on: date) -> str:
    """Editions are named after the financial year (April-March) that ends on or before the reference date."""
    start = as_on.year - 1 if as_on.month <= 3 else as_on.year
    return f"{start}-{(start + 1) % 100:02d}"


def _clean_state(name: str) -> str:
    name = re.sub(r"\s+", " ", name).strip()
    return re.sub(r"^the\s+", "", name, flags=re.IGNORECASE)


def parse_state_table(text: str, columns: tuple[str, ...]) -> StateTable:
    """Parse a state-wise table from a page's extracted text and check it against its All India row.

    Rows look like ``"1 Andhra Pradesh 11068 18 1144 559 139 34"``. A long state name may wrap around
    its row, leaving the name's first part on the line above and the rest on the line below.
    """
    n = len(columns)
    row_re = re.compile(rf"^(\d{{1,2}})\s+(.*?)\s*((?:\d[\d,]*\s+){{{n - 1}}}\d[\d,]*)$")
    total_re = re.compile(rf"^all india(?:\s*/\s*total)?\s+((?:\d[\d,]*\s+){{{n - 1}}}\d[\d,]*)$", re.IGNORECASE)
    lines = [ln.strip() for ln in text.splitlines() if ln.strip()]

    def numbers(s: str) -> list[int]:
        return [int(x.replace(",", "")) for x in s.split()]

    rows: dict[str, dict[str, int]] = {}
    serials: list[int] = []
    total: list[int] | None = None
    used_as_name: set[int] = set()
    for i, line in enumerate(lines):
        if m := total_re.match(line):
            total = numbers(m.group(1))
            continue
        m = row_re.match(line)
        if not m or i in used_as_name:
            continue
        name = m.group(2)
        if not name:  # wrapped name: first part above the numbers, the rest below
            before = lines[i - 1] if i > 0 else ""
            after = lines[i + 1] if i + 1 < len(lines) else ""
            if row_re.match(before) or row_re.match(after) or total_re.match(after):
                raise ValueError(f"row {m.group(1)} has no state name: {line!r}")
            name = f"{before} {after}"
            used_as_name.add(i + 1)
        state = _clean_state(name)
        if state in rows:
            raise ValueError(f"state listed twice: {state}")
        rows[state] = dict(zip(columns, numbers(m.group(3)), strict=True))
        serials.append(int(m.group(1)))

    if serials != list(range(1, len(serials) + 1)):
        raise ValueError(f"serial numbers are not consecutive from 1: {serials}")
    if total is None:
        raise ValueError("no All India row found")
    sums = [sum(r[c] for r in rows.values()) for c in columns]
    if sums != total:
        diff = {c: (s, t) for c, s, t in zip(columns, sums, total, strict=True) if s != t}
        raise ValueError(f"state rows do not add up to the All India row (sum, published): {diff}")

    number = re.search(r"^table\s+(\d+)\.?", text, re.IGNORECASE | re.MULTILINE)
    page = lines[-1] if lines and lines[-1].isdigit() else None
    return StateTable(number=f"Table {number.group(1)}" if number else None, printed_page=page,
                      as_on=parse_as_on(text), rows=rows)


def find_pdf(directory: Path | None = None) -> Path:
    directory = directory or HDI_RAW_DIR
    pdfs = sorted(directory.glob("*.pdf"))
    if not pdfs:
        raise FileNotFoundError(f"no Health Dynamics of India PDF in {directory} (see docs/data-sources.md)")
    if len(pdfs) > 1:
        raise ValueError(f"more than one PDF in {directory}; pass the one to use with --pdf: "
                         + ", ".join(p.name for p in pdfs))
    return pdfs[0]


def read_tables(pdf_path: Path) -> tuple[StateTable, StateTable]:
    import pdfplumber

    found: dict[str, list[str]] = {"primary": [], "hospital": []}
    with pdfplumber.open(pdf_path) as pdf:
        for page in pdf.pages:
            text = page.extract_text() or ""
            if "all india" not in text.lower():
                continue
            # Titles can wrap; match against the text with line breaks folded into spaces.
            flat = re.sub(r"\s+", " ", text)
            if PRIMARY_TITLE.search(flat):
                found["primary"].append(text)
            elif HOSPITAL_TITLE.search(flat):
                found["hospital"].append(text)
    for key, pages in found.items():
        if len(pages) != 1:
            raise ValueError(f"expected one '{key}' facility table in {pdf_path.name}, found {len(pages)}")
    primary = parse_state_table(found["primary"][0], PRIMARY_COLUMNS)
    hospital = parse_state_table(found["hospital"][0], HOSPITAL_COLUMNS)
    if primary.as_on != hospital.as_on:
        raise ValueError(f"tables have different reference dates: {primary.as_on} and {hospital.as_on}")
    if set(primary.rows) != set(hospital.rows):
        raise ValueError(f"tables list different states: {sorted(set(primary.rows) ^ set(hospital.rows))}")
    return primary, hospital


def state_counts(primary: StateTable, hospital: StateTable) -> list[dict[str, object]]:
    tables = {"primary": primary, "hospital": hospital}
    edition = edition_for(primary.as_on)
    out = []
    for state in primary.rows:
        for category, (table_key, parts) in CATEGORY_SOURCES.items():
            table = tables[table_key]
            values = [(table.rows[state][col], label) for col, label in parts]
            detail = " + ".join(f"{label} {v}" for v, label in values)
            out.append({
                "state": state,
                "category": category,
                "official_count": sum(v for v, _ in values),
                "table_ref": f"{table.ref}: {detail}",
                "as_on": table.as_on.isoformat(),
                "edition": edition,
            })
    return out


def build_hdi(pdf_path: Path | None = None) -> Path | None:
    """Extract the official counts. Without a PDF, log a warning and return None: coverage is then unknown.

    Counts extracted earlier are removed first, so a missing PDF never leaves stale counts in use.
    """
    if pdf_path is None:
        try:
            pdf_path = find_pdf()
        except FileNotFoundError as e:
            HDI_STATE_COUNTS.unlink(missing_ok=True)
            log.warning("%s. Data coverage will be reported as unknown.", e)
            return None
    primary, hospital = read_tables(pdf_path)
    rows = state_counts(primary, hospital)
    HDI_STATE_COUNTS.parent.mkdir(parents=True, exist_ok=True)
    with HDI_STATE_COUNTS.open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)
    log.info("Health Dynamics of India %s (as on %s): %d states, %d rows written to %s",
             edition_for(primary.as_on), primary.as_on, len(primary.rows), len(rows), HDI_STATE_COUNTS)
    return HDI_STATE_COUNTS
