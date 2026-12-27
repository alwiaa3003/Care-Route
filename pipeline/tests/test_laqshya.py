from datetime import date

import pandas as pd

from careroute_pipeline.laqshya import (
    DEPARTMENTS,
    FACILITY_TYPES,
    core_similarity,
    core_tokens,
    link_name,
    link_record,
    match_district,
    match_state,
    repair_row,
    service_claims_for,
    split_subsequence,
    translit_key,
)
from careroute_pipeline.normalize import normalise_name


class TestOverflowRepair:
    def test_clean_cells(self):
        assert split_subsequence("SDH", FACILITY_TYPES) == ("SDH", "")
        assert split_subsequence("Labour Room", DEPARTMENTS) == ("Labour Room", "")

    def test_interleaved_type(self):
        assert split_subsequence("aSmDH", FACILITY_TYPES) == ("SDH", "am")
        assert split_subsequence("nSaDsH", FACILITY_TYPES) == ("SDH", "nas")
        assert split_subsequence("pDoHlitan", FACILITY_TYPES) == ("DH", "politan")
        assert split_subsequence("uCrHC", FACILITY_TYPES) == ("CHC", "ur")
        assert split_subsequence("MrC", FACILITY_TYPES) == ("MC", "r")

    def test_interleaved_department(self):
        assert split_subsequence("oMspatitearlnity OT", DEPARTMENTS) == ("Maternity OT", "ospital")

    def test_no_match(self):
        assert split_subsequence("xyz", FACILITY_TYPES) == (None, "xyz")

    def test_repair_row_moves_overflow(self):
        row = ["2116", "West Bengal", "South 24 Parga", "nSaDsH", "SDH Kakdwip", "Labour Room", "Yes", "",
               "01/06/2021", "31/05/2022"]
        r = repair_row(row)
        assert r["district"] == "South 24 Parganas"
        assert r["facility_type"] == "SDH"
        assert r["department"] == "Labour Room"
        assert r["certified"] and not r["conditional"]
        assert r["validity_date"] == date(2022, 5, 31)

    def test_repair_row_blank_department(self):
        r = repair_row(["2133", "Bihar", "Gaya", "CHC", "PHC Bodhgaya", "", "Yes", "", "04/02/2026", "03/02/2029"])
        assert r["department"] is None and r["facility_type"] == "CHC"


class TestMatching:
    def test_state_and_district(self):
        assert match_state("Jammu & Kashmir", ["Jammu and Kashmir", "Punjab"]) == "Jammu and Kashmir"
        dnh = "Dadra and Nagar Haveli and Daman and Diu"
        assert match_state("DNH, D&D", [dnh, "Goa"]) == dnh
        assert match_state("Arunachal Prades", ["Arunachal Pradesh", "Assam"]) == "Arunachal Pradesh"
        assert match_district("Ramanathapur", ["Ramanathapuram", "Madurai"]) == "Ramanathapuram"
        assert match_district("Xyzabc", ["Ramanathapuram", "Madurai"]) is None

    def test_core_tokens(self):
        assert core_tokens("community health centre bhimavaram") == "bhimavaram"
        assert core_tokens("district hospital") == ""

    def _cands(self):
        return pd.DataFrame([
            {"facility_id": "a", "category": "chc", "district_name": "West Godavari",
             "name_normalised": "community health centre bhimavaram"},
            {"facility_id": "b", "category": "chc", "district_name": "West Godavari",
             "name_normalised": "community health centre tanuku"},
            {"facility_id": "c", "category": "district_hospital", "district_name": "Muzaffarnagar",
             "name_normalised": "district hospital muzaffarnagar"},
            {"facility_id": "d", "category": "district_hospital", "district_name": "Muzaffarnagar",
             "name_normalised": "district women hospital muzaffarnagar"},
        ])

    def _rec(self, name, ftype, district):
        return {"facility_name": name, "facility_type": ftype, "district": district}

    def test_clear_name_match(self):
        r = link_record(self._rec("CHC Bhimavaram", "CHC", "West Godavari"), self._cands(), "West Godavari")
        assert r.status == "matched" and r.facility_id == "a"

    def test_womens_hospital_goes_to_womens_hospital(self):
        r = link_record(self._rec("District Women Hospital Muzaffernagar", "DH", "Muzaffarnagar"), self._cands(),
                        "Muzaffarnagar")
        assert r.facility_id == "d"

    def test_unmatched_when_no_similar_name(self):
        r = link_record(self._rec("CHC Narsapur", "CHC", "West Godavari"), self._cands(), "West Godavari")
        assert r.status == "unmatched" and r.facility_id is None


def _one(name, category="hospital", district="D"):
    return pd.DataFrame([{"facility_id": "x", "category": category, "district_name": district,
                          "name_normalised": normalise_name(name)}])


def _link(rec_name, ftype, cand_name, category="hospital"):
    rec = {"facility_name": rec_name, "facility_type": ftype, "district": "D"}
    return link_record(rec, _one(cand_name, category), "D")


class TestNameSimilarity:
    """Cases taken from the real LaQshya list against real OSM names."""

    def test_subset_names_are_not_matches(self):
        # A plain token-set ratio scored all of these 100.
        assert _link("Area Hospital Gudur", "SDH", "Mukhyamantri Arogya Kendram Gudur").status == "unmatched"
        assert _link("J K Loan Hospital, Kota", "MC", "Government Medical College Hospital, Kota",
                     "medical_college").status == "unmatched"
        assert _link("DH Narsinghpur", "DH", "PSU Narsinghpur").status == "unmatched"
        assert _link("DB Government Hospital", "DH", "Sub Tb Clinic, Db Hospital, Churu").status == "unmatched"

    def test_womens_designations(self):
        assert link_name("Devangere W&C Hospital").split()[1:4] == ["women", "and", "child"]
        assert _link("DWH Bijnor", "DH", "District Hospital Bijnor", "district_hospital").status == "unmatched"
        assert _link("DWH Bijnor", "DH", "District Women Hospital Bijnor", "district_hospital").status == "matched"
        assert _link("Govt Hospital for Women & Child", "MC", "A.R.A Hospital For Women").status == "unmatched"

    def test_abbreviated_types_and_spelling_variants_match(self):
        assert _link("RH Junnar", "CHC", "Rural Hospital Junnar").status == "matched"
        assert _link("BILAGI TH", "SDH", "Taluka Hospital Bilagi", "sub_district_hospital").status == "matched"
        assert _link("SDH Kankawali", "SDH", "Sub District Hospital Kankavli",
                     "sub_district_hospital").status == "matched"
        assert _link("SDH Bodinaickannur", "SDH", "Government Hospital Bodinayakkanur").status == "matched"
        assert _link("CHC Chhuikhadan", "CHC", "Govt. Hospital Chuikhadan").status == "matched"
        assert _link("CHC Jaswant Nagar", "CHC", "Community Health Center Jasvantnagar", "chc").status == "matched"
        assert _link("Guru Gobing Singh Govt Hospital", "DH", "Guru Gobind Singh Hospital").status == "matched"

    def test_typos_initials_and_district_words(self):
        assert _link("Civil Hospiral Udalguri", "DH", "Udalguri Civil Hospital").status == "matched"
        assert _link("SDH Achalpur", "SDH", "Sub District Hosptial Achalpur").status == "matched"
        assert _link("SPS Rishikesh", "SDH", "S P S Government Hospital Rishikesh").status == "matched"
        assert _link("Ram Sagar Misra Hospital", "DH", "Ram Sagar Misra 100 Beded Hospital").status == "matched"
        rec = {"facility_name": "GH Sector 10", "facility_type": "DH", "district": "Gurugram"}
        cands = _one("Civil Hospital Sector 10 Gurugram", district="Gurugram")
        assert link_record(rec, cands, "Gurugram").status == "matched"
        # Different hospitals in the same district town stay apart.
        rec = {"facility_name": "Area Hospital Kamareddy", "facility_type": "DH", "district": "Kamareddy"}
        cands = _one("Balaji Hospital Kamareddy", district="Kamareddy")
        assert link_record(rec, cands, "Kamareddy").status == "unmatched"

    def test_numbers_must_agree(self):
        assert _link("DH Ulhasnagar 3", "DH", "Government hospital ulhasnagar 4").status == "unmatched"
        assert _link("DH Ulhasnagar 4", "DH", "Government hospital ulhasnagar 4").status == "matched"

    def test_district_hospital_shortcut(self):
        rec = {"facility_name": "DH Pali", "facility_type": "DH", "district": "Pali"}
        assert link_record(rec, _one("District Hospital, Pali", "district_hospital", "Pali"), "Pali").status == "matched"
        rec = {"facility_name": "District HQ Hospital Dindigul", "facility_type": "DH", "district": "Dindigul"}
        r = link_record(rec, _one("Thandikudi District Hospital", "district_hospital", "Dindigul"), "Dindigul")
        assert r.status == "ambiguous" and r.facility_id is None

    def test_translit_key(self):
        assert translit_key("chhuikhadan") == translit_key("chuikhadan")
        assert translit_key("chandwad") == translit_key("chandvad")

    def test_similarity_is_symmetric_and_penalises_extra_words(self):
        assert core_similarity("gudur", "mukhyamantri arogya kendram gudur") < 85
        assert core_similarity("a b", "b a") == 100
        assert core_similarity("", "x") == 0

    def test_exact_category_breaks_ties(self):
        cands = pd.DataFrame([
            {"facility_id": "dh", "category": "district_hospital", "district_name": "D",
             "name_normalised": "civil hospital faridkot"},
            {"facility_id": "h", "category": "hospital", "district_name": "D", "name_normalised": "hospital faridkot"},
        ])
        r = link_record({"facility_name": "Civil Hospital Faridkot", "facility_type": "DH", "district": "D"}, cands, "D")
        assert r.status == "matched" and r.facility_id == "dh"


class TestClaims:
    base = {"department": "Labour Room", "certified": True, "conditional": False,
            "result_date": date(2025, 1, 1), "validity_date": date(2028, 1, 1)}

    def test_valid_labour_room_is_verified_maternity(self):
        claims = service_claims_for(self.base, as_of=date(2026, 12, 26))
        assert [(c["service"], c["level"]) for c in claims] == [("maternity", "verified")]
        assert claims[0]["valid_until"] == "2028-01-01"

    def test_expired_is_reported_not_verified(self):
        rec = {**self.base, "validity_date": date(2024, 1, 1)}
        claims = service_claims_for(rec, as_of=date(2026, 12, 26))
        assert claims[0]["level"] == "reported" and claims[0]["valid_until"] is None
        assert "expired" in claims[0]["detail"]

    def test_maternity_ot_gives_obstetrics(self):
        rec = {**self.base, "department": "Maternity OT"}
        services = {c["service"] for c in service_claims_for(rec, as_of=date(2026, 12, 26))}
        assert services == {"obstetrics", "maternity"}


def test_record_named_as_rural_hospital_can_match_a_chc():
    # Real case: LaQshya lists "RH Raigad Mahad" as a DH; the facility is Maharashtra's "Rural Hospital, Mahad",
    # classified as a CHC because Maharashtra's rural hospitals are CHCs.
    rec = {"facility_name": "RH Raigad Mahad", "facility_type": "DH", "district": "Raigad"}
    assert link_record(rec, _one("Rural Hospital, Mahad", "chc", "Raigad"), "Raigad").status == "matched"
    # Without the rural-hospital name, a DH record still never matches a CHC.
    rec = {"facility_name": "DH Mahad", "facility_type": "DH", "district": "Raigad"}
    r = link_record(rec, _one("Community Health Centre Mahad", "chc", "Raigad"), "Raigad")
    assert r.status == "unmatched" and "compatible type" in r.notes
