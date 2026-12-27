import csv
from datetime import date

import pandas as pd
import pytest

from careroute_pipeline import coverage, hdi
from careroute_pipeline.clustering import label_cluster

# Text laid out as pdfplumber extracts it from the 2024-25 edition, cut down to three states.
PRIMARY_PAGE = """Table 1.
NUMBER OF SUB-CENTRES, PHCs, CHCs FUNCTIONING IN RURAL & URBAN AREAS
(As on 31st March 2025)
S. No. State/UT Sub centres PHCs CHCs
Rural Urban Rural Urban Rural Urban
1 Andhra Pradesh 11068 18 1144 559 139 34
2 Andaman & Nicobar Islands 126 0 22 5 4 0
The Dadra and Nagar Haveli
3 67 5 13 1 0 1
and Daman and Diu
All India 11261 23 1179 565 143 35
Notes:
Chandigarh has no Rural area
137"""

HOSPITAL_PAGE = """Table 2.
NUMBER OF SUB DIVISIONAL HOSPITAL, DISTRICT HOSPITAL & MEDICAL COLLEGES FUNCTIONING
(As on 31st March 2025)
1 Andhra Pradesh 54 0 9 2 19
2 Andaman & Nicobar Islands 0 0 2 1 0
The Dadra and Nagar Haveli
3 1 0 2 0 1
and Daman and Diu
All India/ Total 55 0 13 3 20
138"""


class TestParseStateTable:
    def test_rows_wrapped_names_and_references(self):
        t = hdi.parse_state_table(PRIMARY_PAGE, hdi.PRIMARY_COLUMNS)
        assert list(t.rows) == ["Andhra Pradesh", "Andaman & Nicobar Islands",
                                "Dadra and Nagar Haveli and Daman and Diu"]
        assert t.rows["Andhra Pradesh"] == {"sc_rural": 11068, "sc_urban": 18, "phc_rural": 1144, "phc_urban": 559,
                                            "chc_rural": 139, "chc_urban": 34}
        assert t.rows["Dadra and Nagar Haveli and Daman and Diu"]["chc_urban"] == 1
        assert t.as_on == date(2025, 3, 31)
        assert t.ref == "Table 1, p. 137"

    def test_rejects_rows_that_do_not_add_up(self):
        bad = PRIMARY_PAGE.replace("All India 11261", "All India 11262")
        with pytest.raises(ValueError, match="do not add up"):
            hdi.parse_state_table(bad, hdi.PRIMARY_COLUMNS)

    def test_rejects_missing_rows_and_totals(self):
        with pytest.raises(ValueError, match="not consecutive"):
            hdi.parse_state_table(PRIMARY_PAGE.replace("2 Andaman", "5 Andaman"), hdi.PRIMARY_COLUMNS)
        with pytest.raises(ValueError, match="All India"):
            hdi.parse_state_table(PRIMARY_PAGE.replace("All India 11261 23 1179 565 143 35\n", ""),
                                  hdi.PRIMARY_COLUMNS)

    def test_requires_a_reference_date(self):
        with pytest.raises(ValueError, match="reference date"):
            hdi.parse_state_table(PRIMARY_PAGE.replace("(As on 31st March 2025)\n", ""), hdi.PRIMARY_COLUMNS)

    def test_titles_match_both_tables(self):
        assert hdi.PRIMARY_TITLE.search(PRIMARY_PAGE.replace("\n", " "))
        assert hdi.HOSPITAL_TITLE.search(HOSPITAL_PAGE.replace("\n", " "))
        # The tribal-areas table has a similar title and must not be taken for Table 1.
        assert not hdi.PRIMARY_TITLE.search("NUMBER OF SUB-CENTRES, PHCs & CHCs FUNCTIONING in Tribal Areas")


def test_edition_follows_the_financial_year():
    assert hdi.edition_for(date(2025, 3, 31)) == "2024-25"
    assert hdi.edition_for(date(2023, 3, 31)) == "2022-23"
    assert hdi.edition_for(date(2000, 3, 31)) == "1999-00"


def test_state_counts_combine_columns_with_their_sources():
    primary = hdi.parse_state_table(PRIMARY_PAGE, hdi.PRIMARY_COLUMNS)
    hospital = hdi.parse_state_table(HOSPITAL_PAGE, hdi.HOSPITAL_COLUMNS)
    rows = {(r["state"], r["category"]): r for r in hdi.state_counts(primary, hospital)}
    assert len(rows) == 3 * len(hdi.CATEGORY_SOURCES)
    sc = rows[("Andhra Pradesh", "sub_centre")]
    assert sc["official_count"] == 11086
    assert sc["table_ref"] == "Table 1, p. 137: rural 11068 + urban 18"
    assert sc["as_on"] == "2025-03-31" and sc["edition"] == "2024-25"
    dh = rows[("Andhra Pradesh", "district_hospital")]
    assert dh["official_count"] == 11  # standalone 9 + 2 functioning as medical colleges; colleges not counted
    assert "functioning as medical college 2" in dh["table_ref"]


def test_without_a_pdf_coverage_stays_unknown_and_stale_counts_are_removed(tmp_path, monkeypatch, caplog):
    stale = tmp_path / "hdi_state_counts.csv"
    stale.write_text("state,category,official_count\n")
    monkeypatch.setattr(hdi, "HDI_RAW_DIR", tmp_path / "raw")
    monkeypatch.setattr(hdi, "HDI_STATE_COUNTS", stale)
    (tmp_path / "raw").mkdir()
    assert hdi.build_hdi() is None
    assert not stale.exists()
    assert "unknown" in caplog.text


def test_find_pdf_refuses_to_guess_between_several(tmp_path):
    (tmp_path / "a.pdf").write_bytes(b"")
    (tmp_path / "b.pdf").write_bytes(b"")
    with pytest.raises(ValueError, match="more than one"):
        hdi.find_pdf(tmp_path)


class TestCoverageUsesTheCounts:
    def test_state_names_match_across_sources(self):
        assert coverage._key("Andaman & Nicobar Islands") == coverage._key("Andaman and Nicobar Islands")
        assert coverage._key("The Dadra and Nagar Haveli and Daman and Diu") == \
            coverage._key("Dadra and Nagar Haveli and Daman and Diu")
        assert coverage._key("Theni") == "theni"  # only a separate leading word "The" is dropped

    def test_categories_are_the_extracted_ones(self):
        assert coverage.OFFICIAL_CATEGORIES == tuple(hdi.CATEGORY_SOURCES)
        for cats in coverage.SERVICE_COVERAGE_CATEGORIES.values():
            assert set(cats) <= set(coverage.OFFICIAL_CATEGORIES)

    def test_official_source_names_edition_date_and_table(self):
        assert coverage.official_source("2024-25", "2025-03-31", "Table 1, p. 137: rural 1 + urban 2") == \
            "Health Dynamics of India 2024-25, MoHFW, as on 2025-03-31 (Table 1, p. 137: rural 1 + urban 2)"
        assert coverage.official_source(None, None, None) == "Health Dynamics of India, MoHFW"

    def test_official_edition_is_read_from_the_counts(self, tmp_path, monkeypatch):
        path = tmp_path / "counts.csv"
        with path.open("w", newline="") as f:
            w = csv.DictWriter(f, fieldnames=["state", "category", "official_count", "table_ref", "as_on", "edition"])
            w.writeheader()
            w.writerow({"state": "Goa", "category": "phc", "official_count": 28, "table_ref": "Table 1",
                        "as_on": "2025-03-31", "edition": "2024-25"})
        monkeypatch.setattr(coverage, "HDI_COUNTS", path)
        assert coverage.official_edition() == "2024-25"
        assert isinstance(coverage.official_counts(), pd.DataFrame)
        monkeypatch.setattr(coverage, "HDI_COUNTS", tmp_path / "missing.csv")
        assert coverage.official_edition() is None

    def test_mapping_gap_names_the_source(self):
        _, _, _, basis = label_cluster("including_expected", None, 0.3, "Health Dynamics of India 2024-25, MoHFW")
        assert "2024-25" in basis
