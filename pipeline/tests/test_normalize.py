from careroute_pipeline.normalize import (
    apply_state_level_name,
    build_address,
    classify_category,
    classify_medicine_system,
    classify_ownership,
    eligibility_note,
    inclusion,
    normalise_email,
    normalise_name,
    normalise_phone,
    normalise_pincode,
    normalise_website,
    service_claims_from_tags,
    state_level_name,
    to_facility,
)


def services(tags, category=None):
    category = category or classify_category(tags)
    return {(c.service, c.available) for c in service_claims_from_tags(tags, category)}


class TestNames:
    def test_expands_abbreviations(self):
        assert normalise_name("PHC Rampur") == "primary health centre rampur"
        assert normalise_name("Govt. CHC, Bhadra") == "government community health centre bhadra"
        assert normalise_name("Sub-Centre Kheri") == "sub centre kheri"

    def test_unifies_centre_spelling_and_ampersand(self):
        assert normalise_name("Health & Wellness Center") == "health and wellness centre"

    def test_empty(self):
        assert normalise_name(None) == ""
        assert normalise_name("   ") == ""


class TestInclusion:
    def test_hospital_included(self):
        assert inclusion({"amenity": "hospital", "name": "City Hospital"})[0]

    def test_unnamed_excluded(self):
        assert inclusion({"amenity": "hospital"}) == (False, "no_name")

    def test_pharmacy_excluded(self):
        assert not inclusion({"healthcare": "pharmacy", "name": "Apollo Pharmacy"})[0]

    def test_dental_excluded(self):
        assert inclusion({"amenity": "clinic", "name": "Smile Dental Clinic"}) == (False, "dental")

    def test_veterinary_excluded(self):
        assert inclusion({"amenity": "hospital", "name": "Veterinary Hospital"}) == (False, "veterinary")

    def test_disused_excluded(self):
        assert inclusion({"disused:amenity": "hospital", "healthcare": "hospital", "name": "Old Hospital"})[1] == "disused"

    def test_nursing_home_rules(self):
        assert inclusion({"amenity": "nursing_home", "name": "Sharma Nursing Home"})[0]
        assert not inclusion({"amenity": "nursing_home", "name": "Senior Citizen Old Age Home"})[0]

    def test_laboratory_included(self):
        assert inclusion({"healthcare": "laboratory", "name": "Lal Path Labs"})[0]


class TestCategory:
    def test_public_hierarchy_from_names(self):
        assert classify_category({"healthcare": "centre", "name": "PHC Rampur"}) == "phc"
        assert classify_category({"healthcare": "centre", "name": "CHC Bhadra"}) == "chc"
        assert classify_category({"healthcare": "centre", "name": "Sub Centre Kheri"}) == "sub_centre"
        assert classify_category({"amenity": "hospital", "name": "District Hospital Ludhiana"}) == "district_hospital"
        assert classify_category({"amenity": "hospital", "name": "Sadar Hospital Hajipur"}) == "district_hospital"

    def test_civil_hospital_level_not_assumed(self):
        tags = {"amenity": "hospital", "name": "Civil Hospital Sanawad"}
        assert classify_category(tags) == "hospital"
        assert classify_ownership(tags, "hospital") == "public"
        assert classify_category({"amenity": "hospital", "name": "Sub Divisional Hospital Kharar"}) == "sub_district_hospital"
        assert classify_category({"amenity": "hospital", "name": "AIIMS Bhopal"}) == "medical_college"

    def test_explicit_import_type_wins(self):
        tags = {"healthcare": "centre", "name": "Rampur", "health_facility:type": "primary_health_centre"}
        assert classify_category(tags) == "phc"

    def test_maternity_requires_medical_tag(self):
        assert classify_category({"amenity": "hospital", "name": "Shanti Maternity Home"}) == "maternity_home"
        assert classify_category({"healthcare": "birthing_centre", "name": "Janani Centre"}) == "maternity_home"

    def test_diagnostic_vs_hospital(self):
        assert classify_category({"healthcare": "laboratory", "name": "Metro Labs"}) == "diagnostic_centre"
        assert classify_category({"amenity": "clinic", "name": "City Diagnostic Centre"}) == "diagnostic_centre"
        assert classify_category({"amenity": "hospital", "name": "City Hospital and Diagnostic Centre"}) == "hospital"

    def test_clinic_and_other(self):
        assert classify_category({"amenity": "doctors", "name": "Dr Mehta"}) == "clinic"
        assert classify_category({"healthcare": "centre", "name": "Arogya Kendra"}) == "other"


class TestOwnershipEtc:
    def test_operator_type(self):
        assert classify_ownership({"operator:type": "private", "name": "X"}, "hospital") == "private"
        assert classify_ownership({"operator:type": "government", "name": "X"}, "hospital") == "public"

    def test_public_category_implies_public(self):
        assert classify_ownership({"name": "PHC Rampur"}, "phc") == "public"

    def test_name_cues(self):
        assert classify_ownership({"name": "Government Hospital Tonk"}, "hospital") == "public"
        assert classify_ownership({"name": "Ramakrishna Mission Seva Hospital"}, "hospital") == "charitable"
        assert classify_ownership({"name": "Sunrise Hospital"}, "hospital") == "unknown"

    def test_medicine_system(self):
        assert classify_medicine_system({"name": "Government Ayurvedic Dispensary"}) == "ayush"
        assert classify_medicine_system({"name": "X", "healthcare:speciality": "homeopathy"}) == "ayush"
        assert classify_medicine_system({"name": "X", "healthcare:speciality": "gynaecology"}) == "allopathic"
        assert classify_medicine_system({"name": "X"}) == "unknown"

    def test_eligibility(self):
        assert "ESIC" in eligibility_note({"name": "ESIC Hospital Noida"})
        assert "Armed forces" in eligibility_note({"name": "Military Hospital Jalandhar"})
        assert eligibility_note({"name": "District Hospital"}) is None


class TestContacts:
    def test_phone_formats(self):
        assert normalise_phone("+91 98765 43210") == ["+91 98765 43210"]
        assert normalise_phone("09876543210;011-23456789") == ["+91 98765 43210", "+91 112 3456789"]
        assert normalise_phone("919876543210") == ["+91 98765 43210"]

    def test_phone_invalid_dropped(self):
        assert normalise_phone("12345") == []
        assert normalise_phone("108") == []
        assert normalise_phone(None) == []

    def test_email_website_pincode(self):
        assert normalise_email("info@hosp.in") == "info@hosp.in"
        assert normalise_email("not an email") is None
        assert normalise_website("www.hosp.in") == "http://www.hosp.in"
        assert normalise_website("https://hosp.in/contact") == "https://hosp.in/contact"
        assert normalise_website("call us") is None
        assert normalise_pincode("110 001") == "110001"
        assert normalise_pincode("011001") is None

    def test_address_uses_only_present_tags(self):
        addr, loc = build_address({"addr:street": "MG Road", "addr:city": "Pune", "addr:state": "Maharashtra"})
        assert addr == "MG Road, Pune, Maharashtra"
        assert loc == "Pune"
        assert build_address({}) == (None, None)


class TestServiceClaims:
    def test_speciality_gynaecology(self):
        s = services({"amenity": "hospital", "name": "City Hospital", "healthcare:speciality": "gynaecology;paediatrics"})
        assert ("gynaecology", True) in s and ("obstetrics", True) in s

    def test_no_services_invented_for_plain_hospital(self):
        s = services({"amenity": "hospital", "name": "Sunrise Hospital"})
        assert s == {("general_care", True)}

    def test_emergency_yes_no(self):
        assert ("emergency", True) in services({"amenity": "hospital", "name": "A Hospital", "emergency": "yes"})
        s = services({"amenity": "hospital", "name": "A Hospital", "emergency": "no"})
        assert ("emergency", False) in s and ("emergency", True) not in s

    def test_negative_beats_name_claim(self):
        s = services({"amenity": "hospital", "name": "Trauma Centre", "emergency": "no"})
        assert ("emergency", False) in s and ("emergency", True) not in s

    def test_name_based_claims(self):
        assert ("maternity", True) in services({"amenity": "hospital", "name": "Shanti Maternity Home"})
        assert ("gynaecology", True) in services({"amenity": "hospital", "name": "Government Women Hospital"})
        assert ("diagnostics", True) in services({"healthcare": "laboratory", "name": "Metro Pathology Lab"})

    def test_single_specialty_no_general_care(self):
        assert ("general_care", True) not in services({"amenity": "hospital", "name": "Shankar Eye Hospital"})
        assert ("general_care", True) not in services(
            {"amenity": "hospital", "name": "X Hospital", "healthcare:speciality": "ophthalmology"})

    def test_sub_centre_gets_no_general_claim_from_tags(self):
        assert ("general_care", True) not in services({"healthcare": "centre", "name": "Sub Centre Kheri"})


class TestGovernmentImport:
    gov = {"source": "OpenGovernmentData"}

    def test_description_type_is_used(self):
        assert classify_category({**self.gov, "healthcare": "centre", "name": "Tola", "description": "SubCentre"}) \
            == "sub_centre"
        assert classify_category({**self.gov, "amenity": "hospital", "name": "X", "description": "Community Health Center"}) \
            == "chc"
        assert classify_category({**self.gov, "amenity": "hospital", "name": "X",
                                  "description": "Sub-District Hospital"}) == "sub_district_hospital"

    def test_description_ignored_without_import_source(self):
        assert classify_category({"healthcare": "centre", "name": "Tola", "description": "SubCentre"}) == "other"

    def test_public_ownership_from_government_type(self):
        tags = {**self.gov, "amenity": "hospital", "name": "Rampur", "description": "Government Hospital"}
        assert classify_ownership(tags, classify_category(tags)) == "public"

    def test_post_partum_unit_reports_maternity(self):
        tags = {**self.gov, "healthcare": "centre", "name": "PPU Civil Hospital", "description": "Post Partum Unit"}
        assert ("maternity", True) in services(tags)

    def test_facility_list_free_text(self):
        tags = {"amenity": "hospital", "name": "Care Hospital",
                "health_facility:type": "ENT; General Surgery; Obstetrics and Gynaecology; MRI; 24 7 Emergency"}
        s = services(tags)
        assert {("gynaecology", True), ("diagnostics", True), ("emergency", True)} <= s

    def test_health_post_and_healthcare_yes(self):
        assert inclusion({"amenity": "health_post", "healthcare": "yes", "name": "Subcentre Muthangi"})[0]
        assert classify_category({"amenity": "health_post", "name": "Basthi Dawakhana"}) == "clinic"
        assert classify_category({"amenity": "health_post", "name": "Muthangi"}) == "sub_centre"
        assert inclusion({"healthcare": "yes", "name": "PHC Kadukutty"})[0]
        assert not inclusion({"healthcare": "yes", "name": "Sounds good"})[0]

    def test_regional_script_name_uses_english(self):
        f = to_facility("n9", 75.9, 30.9, {**self.gov, "amenity": "hospital", "healthcare": "centre",
                                           "name": "ਕਮਿਊਨਿਟੀ ਹੈਲਥ ਸੈਂਟਰ, ਸਾਹਨੇਵਾਲ", "name:en": "CHC Sahnewal",
                                           "description": "Community Health Centre"})
        assert f.name == "CHC Sahnewal" and f.category == "chc" and f.ownership == "public"
        assert f.imported_government_record


def test_to_facility_end_to_end():
    f = to_facility("n1", 77.2, 28.6, {
        "amenity": "hospital", "name": "Govt. Women Hospital ", "phone": "011 2345 6789",
        "addr:postcode": "110001", "source": "OpenGovernmentData", "emergency": "yes",
    })
    assert f.name == "Govt. Women Hospital"
    assert f.ownership == "public"
    assert f.imported_government_record
    assert f.phones == ["+91 112 3456789"]
    assert 0 < f.completeness() <= 1
    assert {c.service for c in f.claims} >= {"gynaecology", "emergency"}


def _rec(name, **tags):
    return to_facility("n1", 77.0, 20.0, {"amenity": "hospital", "name": name, **tags})


class TestStateLevelNames:
    def test_maharashtra_rural_hospital_is_a_chc(self):
        r = _rec("Rural Hospital, Vaduj")
        assert (r.category, r.ownership) == ("hospital", "unknown")
        rule = apply_state_level_name(r, "Maharashtra")
        assert rule is not None and "termed as Rural Hospital" in rule.source
        assert (r.category, r.ownership) == ("chc", "public")  # public by level, so norm-expected services apply

    def test_rule_is_state_specific(self):
        r = _rec("Rural Hospital")
        assert apply_state_level_name(r, "Punjab") is None
        assert r.category == "hospital"

    def test_west_bengal_rural_hospitals_and_block_phcs(self):
        assert state_level_name("hospital", "unknown", {"name": "Jangipara Rural Hospital"}, "West Bengal").category == "chc"
        bphc = _rec("Mangolkote Block Primary Health Centre")
        assert bphc.category == "phc"
        assert apply_state_level_name(bphc, "West Bengal") is not None and bphc.category == "chc"
        # Elsewhere a block PHC stays a PHC.
        assert state_level_name("phc", "public", {"name": "Mangolkote Block Primary Health Centre"}, "Bihar") is None

    def test_government_directory_type_counts_as_the_name(self):
        tags = {"source": "Open Government Data (OGD) Platform India", "description": "Block Primary Health Centre",
                "name": "Mangolkote"}
        assert state_level_name("phc", "public", tags, "West Bengal").category == "chc"

    def test_private_and_teaching_hospitals_are_left_alone(self):
        for name in ("Acharya Vinoba Bhave Rural Hospital Sawangi (M)", "Pravara Rural Hospital",
                     "Shri Shaneshwar Rural Hospital", "Malabar Medical College Rural Hospital"):
            assert state_level_name("hospital", "unknown", {"name": name}, "Maharashtra") is None, name
        assert state_level_name("hospital", "private", {"name": "Rural Hospital, Vita"}, "Maharashtra") is None
        r = _rec("Rural Hospital, Vita", **{"operator:type": "private"})
        assert apply_state_level_name(r, "Maharashtra") is None and r.category == "hospital"

    def test_explicit_levels_are_not_overridden(self):
        assert state_level_name("medical_college", "unknown", {"name": "Talegaon Rural Hospital"}, "Maharashtra") is None
        assert state_level_name("sub_district_hospital", "public", {"name": "Rural Hospital"}, "Maharashtra") is None
