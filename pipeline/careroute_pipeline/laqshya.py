"""Parse the NHSRC LaQshya certification list and link it to mapped facilities.

The PDF table has a layout problem: long district names overflow into the
narrow "Type of Facility" column, and long facility names into "Department".
The PDF text layer then interleaves the two strings (for example the
district "Purba Medinipur" plus type "SDH" comes out as "MedinipuSrDH").
Because the type and department vocabularies are small, we recover them by
finding the vocabulary word as a character subsequence and returning the
leftover characters to the neighbouring field.

Linking: each certified facility (state, district, type, name) is matched to
a facility in the CareRoute database using the state, then the district
where it can be matched, a compatible category, and name similarity on the
distinctive (non-generic) words. Matches must be clear winners; otherwise the
record is kept as 'ambiguous' or 'unmatched' and no service claim is made.
"""

from __future__ import annotations

import json
import logging
import re
from dataclasses import dataclass
from functools import lru_cache
from datetime import date, datetime

import pandas as pd
from rapidfuzz import fuzz, process

from .config import INTERIM_DIR, PROCESSED_DIR, RAW_DIR, ensure_dirs
from .normalize import normalise_name

log = logging.getLogger(__name__)
PDF = RAW_DIR / "laqshya" / "LaQshya_Master_data-08-04-2026.pdf"
SOURCE_DATE = date(2026, 4, 8)

FACILITY_TYPES = ["UPHC", "UCHC", "SDH", "CHC", "PHC", "DH", "MC"]
DEPARTMENTS = ["Labour Room", "Maternity OT"]


def split_subsequence(cell: str, vocabulary: list[str]) -> tuple[str | None, str]:
    """Find the longest vocabulary word that is a subsequence of ``cell``.

    Returns (word, leftover) where leftover is ``cell`` minus the characters
    used by the word, in their original order.
    """
    cell = (cell or "").replace("\n", " ")
    stripped = cell.strip()
    for word in vocabulary:
        if stripped == word:
            return word, ""
    best: tuple[str, str] | None = None
    for word in sorted(vocabulary, key=len, reverse=True):
        idx = 0
        used: list[int] = []
        for pos, ch in enumerate(cell):
            if idx < len(word) and ch == word[idx]:
                used.append(pos)
                idx += 1
        if idx == len(word):
            leftover = "".join(ch for pos, ch in enumerate(cell) if pos not in set(used))
            if best is None or len(word) > len(best[0]):
                best = (word, leftover)
    if best:
        return best
    return None, cell


def repair_row(row: list[str | None]) -> dict:
    """Repair one 10-column table row from the PDF."""
    sno, state, district, ftype, name, dept, certified, conditional, result, validity = [
        (c or "").replace("\n", " ").strip() for c in row
    ]
    ftype_word, district_overflow = split_subsequence(ftype, FACILITY_TYPES)
    district_full = (district + district_overflow).strip() if district_overflow else district
    dept_word, name_overflow = (None, "") if not dept else split_subsequence(dept, DEPARTMENTS)
    name_full = re.sub(r"\s+", " ", f"{name} {name_overflow.strip()}" if name_overflow.strip() else name).strip()
    return {
        "sno": int(sno),
        "state": re.sub(r"\s+", " ", state),
        "district": re.sub(r"\s+", " ", district_full),
        "facility_type": ftype_word,
        "facility_name": name_full,
        "department": dept_word,
        "certified": certified.lower() == "yes",
        "conditional": conditional.lower() == "yes",
        "result_date": _parse_date(result),
        "validity_date": _parse_date(validity),
        "raw": row,
    }


def _parse_date(s: str) -> date | None:
    s = (s or "").strip()
    for fmt in ("%d/%m/%Y", "%d-%m-%Y", "%d.%m.%Y"):
        try:
            return datetime.strptime(s, fmt).date()
        except ValueError:
            continue
    return None


def parse_pdf(path=PDF) -> pd.DataFrame:
    import pdfplumber

    rows = []
    with pdfplumber.open(path) as pdf:
        for page_no, page in enumerate(pdf.pages, start=1):
            for table in page.extract_tables():
                for r in table:
                    if not r or not (r[0] or "").strip().isdigit() or len(r) != 10:
                        continue
                    rec = repair_row(r)
                    rec["page"] = page_no
                    rows.append(rec)
    df = pd.DataFrame(rows)
    log.info("parsed %d LaQshya rows from %d pages", len(df), df["page"].max() if len(df) else 0)
    return df


# ---------------------------------------------------------------------------
# Linking
# ---------------------------------------------------------------------------

GENERIC_TOKENS = {
    "district", "hospital", "sub", "divisional", "community", "health", "centre", "primary", "government", "general",
    "civil", "area", "combined", "joint", "medical", "college", "and", "the", "of", "for", "at", "in", "sadar",
    "state", "referral", "first", "unit", "fru", "headquarters", "headquarter", "hq", "taluk", "taluka", "tehsil",
    "rural", "urban", "chikitsalaya", "zila", "jila", "aspatal", "institute", "sciences", "science", "research",
    "govt", "hosp", "level", "new", "cum", "upgraded", "ug", "memorial", "wing", "bed", "beds", "bedded", "beded",
    # Facility-type abbreviations used in the LaQshya list (and sometimes in OSM names).
    "dh", "dhh", "sdh", "chc", "uchc", "phc", "uphc", "mc", "mch", "rh", "th", "ch", "gh", "dwh", "wh",
}
WOMEN_TOKENS = {"women", "womens", "woman", "mahila", "female", "zanana", "janana", "stree", "maternity", "mch",
                "dwh", "wh"}
# Words that only restate the women's designation; it is compared separately, so drop them from the core.
WOMEN_CORE_TOKENS = WOMEN_TOKENS | {"child", "children"}
# Category that corresponds exactly to each LaQshya facility type; used to break ties between equally named
# candidates (e.g. "Civil Hospital X" tagged as a district hospital and a generic "Hospital X").
TYPE_EXACT_CATEGORY = {"DH": "district_hospital", "SDH": "sub_district_hospital", "CHC": "chc", "UCHC": "chc",
                       "PHC": "phc", "UPHC": "phc", "MC": "medical_college"}
EXACT_CATEGORY_BONUS = 5.0
_W_AND_C = re.compile(r"\bw\s*(?:&|and)\s*c\b")

TYPE_CATEGORIES = {
    "DH": {"district_hospital", "hospital", "maternity_home", "medical_college"},
    "SDH": {"sub_district_hospital", "hospital", "chc", "district_hospital", "maternity_home"},
    "CHC": {"chc", "hospital", "phc", "sub_district_hospital", "maternity_home"},
    "UCHC": {"chc", "hospital", "phc"},
    "PHC": {"phc", "chc", "hospital"},
    "UPHC": {"phc", "hospital"},
    "MC": {"medical_college", "hospital", "district_hospital", "maternity_home"},
    None: {"district_hospital", "sub_district_hospital", "chc", "phc", "hospital", "medical_college", "maternity_home"},
}
MATCH_THRESHOLD = 85.0
MATCH_MARGIN = 5.0
# A record named as a rural hospital ("RH Raigad Mahad") can be a CHC whatever its listed type: in Maharashtra
# and West Bengal rural hospitals are CHCs, and are classified so (normalize.STATE_LEVEL_NAMES).
_RURAL_HOSPITAL_NAME = re.compile(r"\b(rh|rural hospital)\b")


_INITIALS = re.compile(r"\b(?:[a-z] ){1,}[a-z]\b")
_LONG_GENERIC = sorted(w for w in GENERIC_TOKENS if len(w) >= 6)


def link_name(name: str) -> str:
    """Normalised name for linking: the shared normalisation plus LaQshya abbreviations ("W&C" = women and
    child) and initials joined into one token ("S P S Hospital" = "SPS Hospital")."""
    n = name.lower()
    n = _W_AND_C.sub(" women and child ", n)
    n = normalise_name(n)
    return _INITIALS.sub(lambda m: m.group(0).replace(" ", ""), n)


@lru_cache(maxsize=65536)
def is_generic(token: str) -> bool:
    """A generic word, or a misspelling of a long one ("hospiral", "hosptial")."""
    if token in GENERIC_TOKENS or token in WOMEN_CORE_TOKENS:
        return True
    return len(token) >= 6 and any(fuzz.ratio(token, w) >= 85 for w in _LONG_GENERIC)


def core_tokens(name_norm: str, extra_generic: set[str] = frozenset()) -> str:
    toks = [t for t in name_norm.split()
            if (len(t) > 1 or t.isdigit()) and t not in extra_generic and not is_generic(t)]
    return " ".join(toks)


def has_women_token(name_norm: str) -> bool:
    return bool(set(name_norm.split()) & WOMEN_TOKENS)


def translit_key(token: str) -> str:
    """Fold common romanisation variants of Indian place names (w/v, aspirates, doubled letters, ...)."""
    t = re.sub(r"(.)\1+", r"\1", token)
    t = t.replace("w", "v").replace("ph", "f").replace("z", "j").replace("q", "k").replace("ck", "k")
    t = t.replace("ee", "i").replace("oo", "u").replace("ou", "u")
    t = t.replace("sh", "s")
    t = re.sub(r"([bcdgjkpt])h", r"\1", t)
    t = re.sub(r"(?<=[aeiou])y(?=[aeiou])", "i", t)
    return re.sub(r"(.)\1+", r"\1", t)


def core_similarity(a: str, b: str) -> float:
    """Symmetric fuzzy similarity of two core-token strings, 0-100.

    Every token on *both* sides is aligned with its best fuzzy counterpart on the other side and the
    alignment scores are averaged, so extra distinctive words on either side lower the score. (A plain
    token-set ratio scores 100 whenever one name is a subset of the other, which links "Area Hospital
    Gudur" to any facility in Gudur.) The space-free comparison catches "Jaswant Nagar" / "Jaswantnagar".
    """
    ta = [translit_key(t) for t in a.split()]
    tb = [translit_key(t) for t in b.split()]
    if not ta or not tb:
        return 0.0
    na, nb = {t for t in ta if t.isdigit()}, {t for t in tb if t.isdigit()}
    if na and nb and na != nb:
        return 0.0  # "Ulhasnagar 3" is not "Ulhasnagar 4"
    best_a = [max(fuzz.ratio(x, y) for y in tb) for x in ta]
    best_b = [max(fuzz.ratio(y, x) for x in ta) for y in tb]
    aligned = (sum(best_a) + sum(best_b)) / (len(ta) + len(tb))
    # Only a near-exact space-free match counts: a short extra word ("PSU Narsinghpur") still scores ~87.
    joined = fuzz.ratio("".join(ta), "".join(tb))
    return float(max(aligned, joined if joined >= 92 else 0.0))


def _norm_place(s: str) -> str:
    s = normalise_name(s).replace(" and ", " ")
    return re.sub(r"\s+", " ", s).strip()


STATE_ALIASES = {
    "dnh d d": "Dadra and Nagar Haveli and Daman and Diu",
    "dnh dd": "Dadra and Nagar Haveli and Daman and Diu",
    "j k": "Jammu and Kashmir",
    "a n islands": "Andaman and Nicobar Islands",
    "andaman nicobar": "Andaman and Nicobar Islands",
    "nct of delhi": "Delhi",
    "orissa": "Odisha",
    "pondicherry": "Puducherry",
}


def match_state(name: str, state_names: list[str]) -> str | None:
    target = _norm_place(name)
    alias = STATE_ALIASES.get(target)
    if alias in state_names:
        return alias
    choices = {_norm_place(s): s for s in state_names}
    if target in choices:
        return choices[target]
    best = process.extractOne(target, list(choices), scorer=fuzz.ratio)
    return choices[best[0]] if best and best[1] >= 85 else None


def match_district(name: str, district_names: list[str]) -> str | None:
    target = _norm_place(name)
    if not target:
        return None
    choices = {_norm_place(d): d for d in district_names}
    if target in choices:
        return choices[target]
    # The PDF often truncates district names: accept an unambiguous prefix match.
    prefix = [orig for norm, orig in choices.items() if len(target) >= 5 and norm.startswith(target)]
    if len(prefix) == 1:
        return prefix[0]
    best = process.extractOne(target, list(choices), scorer=fuzz.ratio)
    return choices[best[0]] if best and best[1] >= 88 else None


@dataclass
class LinkResult:
    status: str  # matched | ambiguous | unmatched
    facility_id: str | None
    score: float | None
    notes: str


def link_record(rec: dict, candidates: pd.DataFrame, district_name: str | None) -> LinkResult:
    """Pick the facility in ``candidates`` (already limited to the state) that this record refers to."""
    allowed = set(TYPE_CATEGORIES.get(rec["facility_type"], TYPE_CATEGORIES[None]))
    if _RURAL_HOSPITAL_NAME.search((rec["facility_name"] or "").lower()):
        allowed.add("chc")
    pool = candidates[candidates["category"].isin(allowed)]
    if district_name is not None:
        in_district = pool[pool["district_name"] == district_name]
        if len(in_district):
            pool = in_district
    if pool.empty:
        return LinkResult("unmatched", None, None, "no candidate facility of a compatible type")

    rec_norm = link_name(rec["facility_name"])
    district_tokens = set(_norm_place(rec["district"]).split()) if rec.get("district") else set()
    rec_core = core_tokens(rec_norm)
    rec_core_no_district = core_tokens(rec_norm, district_tokens)
    rec_women = has_women_token(rec_norm)
    exact_category = TYPE_EXACT_CATEGORY.get(rec["facility_type"])

    # (ranking score, name similarity, facility_id, candidate name, category)
    scores: list[tuple[float, float, str, str, str]] = []
    for row in pool.itertuples(index=False):
        cand_norm = getattr(row, "link_norm", None) or link_name(row.name_normalised)
        if has_women_token(cand_norm) != rec_women:
            continue  # never link a women's hospital certificate to a general hospital or vice versa
        cand_core = getattr(row, "link_core", None)
        if cand_core is None:
            cand_core = core_tokens(cand_norm)
        sim = core_similarity(rec_core, cand_core)
        if rec_core_no_district and rec_core_no_district != rec_core:
            # The district name may appear on only one side ("GH Sector 10" / "... Sector 10 Gurugram").
            cand_no_district = " ".join(t for t in cand_core.split() if t not in district_tokens)
            sim = max(sim, core_similarity(rec_core_no_district, cand_no_district))
        elif rec_core_no_district and district_tokens & set(cand_core.split()):
            sim = max(sim, core_similarity(rec_core, " ".join(t for t in cand_core.split()
                                                               if t not in district_tokens)))
        rank = sim + (EXACT_CATEGORY_BONUS if row.category == exact_category else 0.0)
        scores.append((rank, sim, row.facility_id, cand_norm, row.category))

    # District-level hospitals are often named only "District Hospital <district>": if the record has no
    # distinctive words beyond the district name and there is exactly one facility of the matching
    # district-level category in the district, accept it.
    if rec["facility_type"] in ("DH", "MC") and not rec_core_no_district and district_name is not None:
        level = "medical_college" if rec["facility_type"] == "MC" else "district_hospital"
        dh = [s for s in scores if s[4] == level]
        if len(dh) == 1:
            row = pool.loc[pool["facility_id"] == dh[0][2]].iloc[0]
            cand_core = row["link_core"] if "link_core" in pool.columns else core_tokens(dh[0][3])
            label = level.replace("_", " ")
            if not [t for t in cand_core.split() if t not in district_tokens]:
                return LinkResult("matched", dh[0][2], 0.85, f"only {label} in district: '{dh[0][3]}'")
            # The only district-level facility has a distinctive name of its own ("Thandikudi District
            # Hospital"): it may be a different facility or a mis-tag, so do not link automatically.
            return LinkResult("ambiguous", None, 0.85, f"only {label} in district is '{dh[0][3]}', which has a "
                              "distinctive name; not linked automatically")

    if not scores:
        return LinkResult("unmatched", None, None, "no candidate with matching women's-hospital designation")
    scores.sort(key=lambda s: s[0], reverse=True)
    best = scores[0]
    second = scores[1][0] if len(scores) > 1 else 0.0
    if best[1] >= MATCH_THRESHOLD and best[0] - second >= MATCH_MARGIN:
        return LinkResult("matched", best[2], round(best[1] / 100, 3), f"name match '{best[3]}'")
    if best[1] >= MATCH_THRESHOLD:
        n = sum(s[1] >= MATCH_THRESHOLD for s in scores)
        return LinkResult("ambiguous", None, round(best[1] / 100, 3), f"{n} candidates scored above threshold")
    return LinkResult("unmatched", None, round(best[1] / 100, 3), f"best candidate '{best[3]}' below threshold")


def service_claims_for(rec: dict, as_of: date) -> list[dict]:
    """Service evidence implied by one certification row."""
    valid = rec["validity_date"] is not None and rec["validity_date"] >= as_of
    level = "verified" if valid else "reported"
    validity = rec["validity_date"].isoformat() if rec["validity_date"] else "unknown"
    cond = " (conditional certification)" if rec["conditional"] and not rec["certified"] else ""
    when = f"valid until {validity}" if valid else f"expired {validity}"
    dept = rec["department"]
    if dept == "Maternity OT":
        services_ = [("obstetrics", "LaQshya-certified maternity operation theatre (caesarean section)"),
                     ("maternity", "LaQshya-certified maternity operation theatre")]
    elif dept == "Labour Room":
        services_ = [("maternity", "LaQshya-certified labour room")]
    else:
        services_ = [("maternity", "LaQshya certification (department not stated in the list)")]
    out = []
    for service, text in services_:
        detail = f"{text}{cond}, {when}."
        if not valid:
            detail += " Indicates the service existed when certified; current status not confirmed."
        out.append({"service": service, "level": level, "available": True, "detail": detail,
                    "source_date": rec["result_date"].isoformat() if rec["result_date"] else None,
                    "valid_until": rec["validity_date"].isoformat() if (valid and rec["validity_date"]) else None})
    return out


def _json_safe(v):
    """None for missing values (pandas NaN/NaT), which JSON cannot represent."""
    try:
        return None if pd.isna(v) else v
    except (TypeError, ValueError):
        return v


def build_laqshya(as_of: date | None = None) -> dict:
    ensure_dirs()
    as_of = as_of or date.today()
    df = parse_pdf()
    facilities = pd.read_parquet(PROCESSED_DIR / "facilities.parquet")
    facilities["link_norm"] = facilities["name_normalised"].map(link_name)
    facilities["link_core"] = facilities["link_norm"].map(core_tokens)
    state_names = sorted(facilities["state_name"].dropna().unique())
    records, claims = [], []
    for rec in df.to_dict("records"):
        state = match_state(rec["state"], state_names)
        cands = facilities[facilities["state_name"] == state] if state else facilities.iloc[0:0]
        district = match_district(rec["district"], sorted(cands["district_name"].dropna().unique())) if state else None
        result = link_record(rec, cands, district) if state else LinkResult("unmatched", None, None,
                                                                             f"state '{rec['state']}' not recognised")
        records.append({
            "sno": rec["sno"], "facility_id": result.facility_id, "verification_type":
                {"Labour Room": "laqshya_labour_room", "Maternity OT": "laqshya_maternity_ot"}.get(rec["department"],
                                                                                                  "laqshya"),
            "status": "certified" if rec["certified"] else ("conditionally_certified" if rec["conditional"] else "listed"),
            "certified_on": rec["result_date"], "valid_until": rec["validity_date"],
            "source_facility_name": rec["facility_name"], "source_facility_type": rec["facility_type"],
            "source_state": rec["state"], "source_district": rec["district"], "match_status": result.status,
            "match_score": result.score, "match_notes": result.notes,
            "raw": json.dumps({**{k: _json_safe(v) for k, v in rec.items() if k != "raw"}, "pdf_cells": rec["raw"]},
                              default=str, allow_nan=False),
        })
        if result.status == "matched":
            for c in service_claims_for(rec, as_of):
                claims.append({"facility_id": result.facility_id, **c})
    out = pd.DataFrame(records)
    out.to_parquet(PROCESSED_DIR / "verification_records.parquet", index=False)
    claims_df = pd.DataFrame(claims)
    claims_df.to_parquet(PROCESSED_DIR / "laqshya_claims.parquet", index=False)
    summary = {
        "rows": len(out), "as_of": as_of.isoformat(), "source_date": SOURCE_DATE.isoformat(),
        "match_status": out["match_status"].value_counts().to_dict(),
        "currently_valid_rows": int((out["valid_until"].notna() & (pd.to_datetime(out["valid_until"]).dt.date >= as_of)).sum()),
        "facilities_with_verified_claims": int(claims_df.loc[claims_df["level"] == "verified", "facility_id"].nunique())
        if len(claims_df) else 0,
    }
    (INTERIM_DIR / "laqshya_summary.json").write_text(json.dumps(summary, indent=2, default=str))
    log.info("LaQshya: %s", summary)
    return summary
