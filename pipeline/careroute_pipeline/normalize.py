"""Turn raw OSM health objects into CareRoute facility records.

Every rule here is deterministic and documented in docs/methodology. The
general principle: never invent information. A service is only attached to a
facility when a source states it (tags, or the facility's own name), when a
current certification verifies it, or, labelled as "expected", when national
norms assign it to that public facility type.
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass, field

# ---------------------------------------------------------------------------
# Names
# ---------------------------------------------------------------------------

_ABBREVIATIONS = {
    "phc": "primary health centre",
    "uphc": "urban primary health centre",
    "aphc": "additional primary health centre",
    "chc": "community health centre",
    "uchc": "urban community health centre",
    "hwc": "health and wellness centre",
    "shc": "sub health centre",
    "sdh": "sub district hospital",
    "govt": "government",
    "gov": "government",
    "goverment": "government",
    "hosp": "hospital",
    "dist": "district",
    "pvt": "private",
    "center": "centre",
    "centres": "centre",
    "centers": "centre",
    "subcentre": "sub centre",
    "subcenter": "sub centre",
    "hospitals": "hospital",
    "&": "and",
}
_PUNCT = re.compile(r"[^\w\s&]+", re.UNICODE)
_SPACE = re.compile(r"\s+")


def normalise_name(name: str | None) -> str:
    """Lower-case, strip punctuation and expand common Indian health-facility abbreviations."""
    if not name:
        return ""
    s = unicodedata.normalize("NFKC", name).lower()
    s = s.replace("&", " & ")
    s = s.replace("sub-centre", "sub centre").replace("sub-center", "sub centre")
    s = s.replace("h&wc", "hwc").replace("h & wc", "hwc")
    s = _PUNCT.sub(" ", s)
    tokens = [_ABBREVIATIONS.get(t, t) for t in _SPACE.split(s) if t]
    return _SPACE.sub(" ", " ".join(tokens)).strip()


def clean_display_name(name: str | None) -> str | None:
    if not name:
        return None
    s = _SPACE.sub(" ", unicodedata.normalize("NFKC", name)).strip(" .,-;")
    return s or None


def display_name(tags: dict[str, str]) -> str | None:
    """English name when the main name has no Latin letters (e.g. Punjabi or Kannada script)."""
    name = clean_display_name(tags.get("name"))
    name_en = clean_display_name(tags.get("name:en"))
    if name and not re.search(r"[A-Za-z]", name) and name_en:
        return name_en
    return name or name_en


def classification_text(tags: dict[str, str]) -> str:
    """Normalised text used for rule matching: name plus English name (if different)."""
    parts = [tags.get("name") or "", tags.get("name:en") or ""]
    joined = " ".join(dict.fromkeys(p for p in parts if p))
    return normalise_name(joined)


# ---------------------------------------------------------------------------
# Inclusion
# ---------------------------------------------------------------------------

# healthcare=* values that are out of scope (not facilities offering the
# services CareRoute covers) unless the object is also tagged as a hospital/clinic.
EXCLUDED_HEALTHCARE = {
    "pharmacy", "dentist", "optometrist", "physiotherapist", "psychotherapist", "podiatrist", "audiologist",
    "speech_therapist", "occupational_therapist", "alternative", "blood_donation", "blood_bank",
    "vaccination_centre", "counselling", "rehabilitation", "hospice", "nurse", "sample_collection",
    "dialysis", "yes", "no", "optician",
}
_NOT_HUMAN_HEALTH = re.compile(r"\b(veterinary|vet hospital|animal|pet clinic|pet care|cattle|livestock)\b")
_DENTAL_ONLY = re.compile(r"\b(dental|dentist|dentistry|orthodontic|tooth|teeth)\b")
_ELDER_CARE = re.compile(r"\b(old age|senior citizen|elderly|vridh|vriddh|ashram)\b")


def inclusion(tags: dict[str, str]) -> tuple[bool, str]:
    """Decide whether an OSM object is an in-scope health facility. Returns (include, reason)."""
    name = classification_text(tags)
    amenity = (tags.get("amenity") or "").split(";")[0]
    hc = tags.get("healthcare")
    if any(k.startswith(("disused:", "abandoned:", "was:")) for k in tags) or tags.get("disused") == "yes":
        return False, "disused"
    if not name:
        return False, "no_name"
    if _NOT_HUMAN_HEALTH.search(name):
        return False, "veterinary"
    speciality = tags.get("healthcare:speciality", "")
    if _DENTAL_ONLY.search(name) or speciality in ("dentistry", "orthodontics"):
        return False, "dental"
    if amenity == "nursing_home":
        # In India "nursing home" usually means a small private hospital; OSM uses the tag for elder care.
        if _ELDER_CARE.search(name):
            return False, "elder_care"
        if re.search(r"\b(hospital|maternity|nursing home|clinic)\b", name):
            return True, "nursing_home_hospital"
        return False, "nursing_home_unclear"
    if amenity in ("hospital", "clinic", "doctors", "health_post"):
        return True, f"amenity={amenity}"
    if hc == "yes":
        # Too vague on its own: include only when the name or government type identifies the facility.
        if classify_category(tags) != "other":
            return True, "healthcare=yes_named"
        return False, "healthcare=yes_unclear"
    if hc and hc not in EXCLUDED_HEALTHCARE:
        return True, f"healthcare={hc}"
    return False, f"healthcare={hc}" if hc else "no_health_tag"


# ---------------------------------------------------------------------------
# Category
# ---------------------------------------------------------------------------

_R = lambda p: re.compile(p)  # noqa: E731
CATEGORY_RULES: list[tuple[str, re.Pattern]] = [
    ("medical_college", _R(r"\b(medical college|aiims|all india institute of medical sciences|institute of medical sciences|"
                           r"medical sciences|postgraduate institute|pgimer|medical university)\b")),
    # "Civil hospital" is deliberately not here: it is the district hospital in some states (e.g. Punjab)
    # but a sub-district hospital in others (e.g. Madhya Pradesh), so its level is left unstated.
    ("district_hospital", _R(r"\b(district (headquarters? )?(hospital|women hospital|womens hospital)|"
                             r"zila (chikitsalaya|aspatal|hospital)|jilla (hospital|aspatal)|sadar hospital|"
                             r"district (women|womens|female|joint|combined) hospital)\b")),
    ("sub_district_hospital", _R(r"\b(sub district hospital|sub divisional hospital|subdivisional hospital|"
                                 r"taluka? (headquarters? )?hospital|area hospital|tehsil hospital|"
                                 r"upazila hospital|sub district)\b")),
    ("chc", _R(r"\b(community health centre|samudayik swasthya kendra|samudayik swasthya kendr|"
               r"सामुदायिक स्वास्थ्य केंद्र)\b")),
    ("phc", _R(r"\b(primary health centre|prathamik swasthya kendra|प्राथमिक स्वास्थ्य केंद्र|"
               r"primary health unit|new primary health centre)\b")),
    ("sub_centre", _R(r"\b(sub centre|sub health centre|health sub centre|health and wellness centre|"
                      r"ayushman arogya mandir|up swasthya kendra|उप स्वास्थ्य केंद्र|ayushman bharat health)\b")),
    ("maternity_home", _R(r"\b(maternity|prasuti|prasooti|matrutva|matritva|birthing centre|"
                          r"nursing and maternity)\b")),
]
_DIAGNOSTIC = _R(r"\b(diagnostic|diagnostics|pathology|path lab|pathlab|laboratory|laboratories|labs?|"
                 r"scan|scans|scanning|imaging|x ray|xray|ultrasound|ultrasonography|sonography|radiology|mri|"
                 r"ct scan|blood test|collection centre)\b")
_HOSPITAL = _R(r"\b(hospital|hospitals|chikitsalaya|aspatal|aspataal|nursing home|medical centre|"
               r"medical center|healthcare|health care|multispeciality|multi speciality|super speciality)\b")
_CLINIC = _R(r"\b(clinic|polyclinic|dispensary|aushadhalaya|dawakhana|doctor|dr)\b")


GOVERNMENT_TYPE_CATEGORIES: dict[str, str] = {
    # The 2019-21 import stored the government directory's facility type in `description`.
    "subcentre": "sub_centre",
    "sub centre": "sub_centre",
    "health sub centre": "sub_centre",
    "sub health centre": "sub_centre",
    "urban health posts": "sub_centre",
    "urban health post": "sub_centre",
    "primary health centre": "phc",
    "block primary health centre": "phc",
    "urban primary health centre": "phc",
    "urban health centre": "phc",
    "additional primary health centre": "phc",
    "mini primary health centre": "phc",
    "community health centre": "chc",
    "district hospital": "district_hospital",
    "sub district hospital": "sub_district_hospital",
    "medical colleges hospital": "medical_college",
    "medical college hospital": "medical_college",
    "maternity home": "maternity_home",
    "dispensaries": "clinic",
    "dispensary": "clinic",
    "civil hospital": "hospital",
    "government hospital": "hospital",
    "100 bedded hospital": "hospital",
    "post partum unit": "other",
}
PUBLIC_GOVERNMENT_TYPES = {"subcentre", "sub centre", "health sub centre", "sub health centre", "urban health posts",
                           "urban health post", "primary health centre", "block primary health centre",
                           "urban primary health centre", "urban health centre", "additional primary health centre",
                           "mini primary health centre", "community health centre", "district hospital",
                           "sub district hospital", "civil hospital", "government hospital", "post partum unit"}


def government_type(tags: dict[str, str]) -> str | None:
    """Normalised government facility type from an imported record's description, if recognised."""
    if "opengovernmentdata" not in (tags.get("source") or "").lower().replace(" ", ""):
        return None
    desc = normalise_name(tags.get("description"))
    desc = re.sub(r"^\W*|\bbedded\b", "", desc).strip()
    desc = desc.replace("health center", "health centre").replace("sub district", "sub district")
    return desc if desc in GOVERNMENT_TYPE_CATEGORIES else None


def classify_category(tags: dict[str, str]) -> str:
    name = classification_text(tags)
    hft = (tags.get("health_facility:type") or "").lower()
    hc = tags.get("healthcare")
    amenity = (tags.get("amenity") or "").split(";")[0]

    gov = government_type(tags)
    if gov:
        return GOVERNMENT_TYPE_CATEGORIES[gov]

    # Explicit health_facility:type values.
    explicit = {
        "district_hospital": "district_hospital",
        "community_health_centre": "chc",
        "primary_health_centre": "phc",
        "sub_centre": "sub_centre",
        "subcentre": "sub_centre",
        "dispensary": "clinic",
        "laboratory": "diagnostic_centre",
    }
    if hft in explicit:
        return explicit[hft]

    for code, pattern in CATEGORY_RULES:
        if pattern.search(name):
            if code == "maternity_home" and amenity not in ("hospital", "clinic", "doctors", "nursing_home") \
                    and hc not in ("hospital", "clinic", "birthing_center", "birthing_centre", "centre"):
                continue
            return code
    if hc in ("birthing_center", "birthing_centre"):
        return "maternity_home"
    is_hospital = amenity in ("hospital", "nursing_home") or hc == "hospital" or bool(_HOSPITAL.search(name))
    if hc == "laboratory" or (_DIAGNOSTIC.search(name) and not is_hospital):
        return "diagnostic_centre"
    if is_hospital:
        return "hospital"
    if amenity in ("clinic", "doctors") or hc in ("clinic", "doctor") or _CLINIC.search(name):
        return "clinic"
    if amenity == "health_post":
        return "sub_centre"  # village health posts are sub-centre level in the Indian system
    return "other"


# ---------------------------------------------------------------------------
# Ownership, system of medicine, eligibility
# ---------------------------------------------------------------------------

_PUBLIC_CATEGORIES = {"sub_centre", "phc", "chc", "sub_district_hospital", "district_hospital"}
_PUBLIC_NAME = _R(r"\b(government|sarkari|rajkiya|municipal|corporation hospital|esi|esic|railway|cghs|"
                  r"aiims|military|army|air force|naval|navy|police hospital|state hospital|civil hospital|"
                  r"combined hospital|joint hospital|sadar hospital|taluk hospital|area hospital|"
                  r"zila|primary health centre|community health centre|panchayat)\b")
_AYUSH = _R(r"\b(ayurved\w*|homoeo\w*|homeo\w*|unani|siddha|naturopathy|ayush|yoga|panchakarma)\b")
_AYUSH_SPECIALITIES = {"ayurveda", "homeopathy", "homoeopathy", "unani", "siddha", "naturopathy", "yoga", "ayush"}


def classify_ownership(tags: dict[str, str], category: str) -> str:
    op = (tags.get("operator:type") or "").lower()
    if op in ("government", "public", "state", "municipal", "military", "national", "regional"):
        return "public"
    if op in ("private", "business", "commercial", "corporate"):
        return "private"
    if op in ("charitable", "ngo", "religious", "community", "non_profit", "cooperative", "charity"):
        return "charitable"
    if category in _PUBLIC_CATEGORIES:
        return "public"
    if government_type(tags) in PUBLIC_GOVERNMENT_TYPES:
        return "public"
    name = classification_text(tags)
    if _PUBLIC_NAME.search(name):
        return "public"
    if re.search(r"\b(trust|charitable|mission|seva|sewa|foundation|society)\b", name):
        return "charitable"
    return "unknown"


@dataclass(frozen=True)
class StateLevelName:
    """A state's own name for a public facility level, with the official source for it."""

    state: str
    pattern: re.Pattern
    category: str
    source: str


# Names matched against the normalised name, or the government directory's facility type.
STATE_LEVEL_NAMES = (
    StateLevelName(
        "Maharashtra", _R(r"\b(rural hospital|gramin rugnalaya|grameen rugnalaya|ग्रामीण रुग्णालय)\b"), "chc",
        "CAG Report No. 2 of 2024 (Public Health Infrastructure and Management of Health Services in Maharashtra), "
        "Chapter 1, footnote 7: \"In Maharashtra Community Health Centre is termed as Rural Hospital (RH).\""),
    StateLevelName(
        "West Bengal", _R(r"\b(rural hospital|block primary health centre|block primary health|bphc)\b"), "chc",
        "CAG Report No. 3 of 2024 (Public Health Infrastructure and Management of Health Services, West Bengal), "
        "Chapter 1: Community Health Centres are \"known as Rural Hospitals (RHs)/ Block Primary Health Centres "
        "(BPHCs) in West Bengal\"."),
)
# Only facilities whose level is otherwise unstated (or, in West Bengal, BPHCs read as PHCs) are reclassified.
STATE_LEVEL_FROM = {"hospital", "phc"}
# Private and charitable hospitals that use these words in their names, e.g. the teaching hospitals
# Acharya Vinoba Bhave Rural Hospital (Sawangi) and Pravara Rural Hospital (Loni).
_NOT_STATE_LEVEL = _R(r"\b(medical college|institute|university|sciences|research|trust|charitable|mission|"
                      r"foundation|society|private|shri|shree|sri|sant|baba|acharya vinoba bhave|pravara)\b")


def state_level_name(category: str, ownership: str, tags: dict[str, str], state: str | None) -> StateLevelName | None:
    """The rule that gives this facility its official level from the state's own naming, if one applies."""
    if not state or category not in STATE_LEVEL_FROM or ownership in ("private", "charitable"):
        return None
    name = classification_text(tags)
    if _NOT_STATE_LEVEL.search(name):
        return None
    texts = [name, government_type(tags) or ""]
    for rule in STATE_LEVEL_NAMES:
        if rule.state == state and any(rule.pattern.search(t) for t in texts if t):
            return rule
    return None


def apply_state_level_name(record: "FacilityRecord", state: str | None) -> StateLevelName | None:
    """Reclassify ``record`` in place when its state names the level differently; return the rule used."""
    rule = state_level_name(record.category, record.ownership, record.tags, state)
    if rule is None:
        return None
    record.category = rule.category
    record.ownership = classify_ownership(record.tags, rule.category)
    record.claims = service_claims_from_tags(record.tags, rule.category)
    return rule


def classify_medicine_system(tags: dict[str, str]) -> str:
    specs = {s.strip().lower() for s in (tags.get("healthcare:speciality") or "").split(";") if s.strip()}
    ms = (tags.get("medical_system:india") or tags.get("medical_system") or "").lower()
    if specs & _AYUSH_SPECIALITIES or ms in _AYUSH_SPECIALITIES or _AYUSH.search(classification_text(tags)):
        return "ayush"
    if ms in ("western", "allopathy", "modern") or specs - _AYUSH_SPECIALITIES:
        return "allopathic"
    return "unknown"


ELIGIBILITY_RULES = [
    (_R(r"\b(military|army|air force|naval|navy|ins|command hospital|base hospital|echs)\b"),
     "Armed forces facility: civilian access may be restricted."),
    (_R(r"\b(esi|esic|employees state insurance)\b"),
     "ESIC facility: primarily serves insured workers and their families."),
    (_R(r"\b(railway|railways)\b"), "Railway facility: primarily serves railway employees and their families."),
    (_R(r"\b(cghs|central government health scheme)\b"), "CGHS facility: for CGHS beneficiaries."),
    (_R(r"\b(police hospital|bsf|crpf|cisf|itbp|ssb|assam rifles)\b"),
     "Police / paramilitary facility: civilian access may be restricted."),
]


def eligibility_note(tags: dict[str, str]) -> str | None:
    name = classification_text(tags)
    for pattern, note in ELIGIBILITY_RULES:
        if pattern.search(name):
            return note
    return None


# ---------------------------------------------------------------------------
# Contacts and address
# ---------------------------------------------------------------------------

_PHONE_SPLIT = re.compile(r"[;,/]|\s{2,}")


def normalise_phone(raw: str | None) -> list[str]:
    """Return valid Indian phone numbers in E.164-like form (+91...). Invalid values are dropped."""
    if not raw:
        return []
    out = []
    for part in _PHONE_SPLIT.split(raw):
        digits = re.sub(r"\D", "", part)
        if not digits:
            continue
        if digits.startswith("0091"):
            digits = digits[4:]
        elif digits.startswith("91") and len(digits) == 12:
            digits = digits[2:]
        elif digits.startswith("0") and len(digits) == 11:
            digits = digits[1:]
        if len(digits) == 10 and digits[0] != "0":
            number = "+91 " + (f"{digits[:5]} {digits[5:]}" if digits[0] in "6789" else f"{digits[:3]} {digits[3:]}")
            if number not in out:
                out.append(number)
        elif digits in ("108", "102", "112", "104"):
            continue  # emergency short codes are not facility contacts
    return out


_EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[a-z]{2,}$", re.IGNORECASE)


def normalise_email(raw: str | None) -> str | None:
    if not raw:
        return None
    first = raw.split(";")[0].strip()
    return first if _EMAIL.match(first) else None


def normalise_website(raw: str | None) -> str | None:
    if not raw:
        return None
    url = raw.split(";")[0].strip()
    if not re.match(r"^(https?://)?[\w.-]+\.[a-z]{2,}(/\S*)?$", url, re.IGNORECASE):
        return None
    return url if url.lower().startswith(("http://", "https://")) else "http://" + url


def normalise_pincode(raw: str | None) -> str | None:
    if not raw:
        return None
    digits = re.sub(r"\s", "", raw)
    return digits if re.fullmatch(r"[1-9]\d{5}", digits) else None


def build_address(tags: dict[str, str]) -> tuple[str | None, str | None]:
    """Return (address, locality) using only address tags present on the object."""
    if tags.get("addr:full"):
        full = clean_display_name(tags["addr:full"])
        return full, clean_display_name(tags.get("addr:city") or tags.get("addr:district"))
    parts = [
        " ".join(p for p in (tags.get("addr:housenumber"), tags.get("addr:street")) if p),
        tags.get("addr:place") or tags.get("addr:suburb"),
        tags.get("addr:city") or tags.get("addr:village") or tags.get("addr:town"),
        tags.get("addr:district"),
        tags.get("addr:state"),
    ]
    parts = [clean_display_name(p) for p in parts if p and p.strip()]
    deduped: list[str] = []
    for p in parts:
        if p and p.lower() not in (d.lower() for d in deduped):
            deduped.append(p)
    locality = clean_display_name(tags.get("addr:city") or tags.get("addr:village") or tags.get("addr:place"))
    return (", ".join(deduped) or None), locality


# ---------------------------------------------------------------------------
# Service evidence from source data
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class ServiceClaim:
    service: str
    level: str  # 'reported' for source-derived claims
    available: bool
    detail: str


SPECIALITY_SERVICES: dict[str, list[str]] = {
    "gynaecology": ["gynaecology", "obstetrics"],
    "gynecology": ["gynaecology", "obstetrics"],
    "obstetrics": ["obstetrics"],
    "obstetrics_gynaecology": ["gynaecology", "obstetrics"],
    "maternity": ["maternity"],
    "radiology": ["diagnostics"],
    "diagnostic_radiology": ["diagnostics"],
    "pathology": ["diagnostics"],
    "clinical_pathology": ["diagnostics"],
    "biochemistry": ["diagnostics"],
    "haematology": ["diagnostics"],
    "microbiology": ["diagnostics"],
    "nuclear_medicine": ["diagnostics"],
    "emergency": ["emergency"],
    "general": ["general_care"],
    "general_practice": ["general_care"],
    "family_medicine": ["general_care"],
    "internal": ["general_care"],
    "multi speciality": ["general_care"],
    "blood_check": ["diagnostics"],
}

# Free-text facility lists carried over from the government hospital directory (health_facility:type).
FACILITY_LIST_RULES: list[tuple[re.Pattern, list[str], str]] = [
    (_R(r"\b(obstetrics? (and|&) gyn\w*|gynae\w*|gyne\w*|labour room|delivery)\b"), ["gynaecology", "obstetrics"],
     "Government hospital directory facility list mentions obstetrics/gynaecology"),
    (_R(r"\b(mri|x ray|xray|ultra ?sound|ct scan|radiology|imaging|laborator\w*|pathology|lab)\b"), ["diagnostics"],
     "Government hospital directory facility list mentions diagnostic services"),
    (_R(r"\b(emergency|trauma|casualty)\b"), ["emergency"],
     "Government hospital directory facility list mentions emergency services"),
    (_R(r"\b(mammograph\w*)\b"), ["breast_health"], "Government hospital directory facility list mentions mammography"),
    (_R(r"\b(pap smear|cervical screening)\b"), ["cervical_screening"],
     "Government hospital directory facility list mentions cervical screening"),
]

NAME_SERVICE_RULES: list[tuple[re.Pattern, list[str], str]] = [
    (_R(r"\b(maternity|prasuti|prasooti|matrutva|matritva|maternal|mother and child|mch|janani|birthing)\b"),
     ["maternity"], "Facility name indicates maternity care"),
    (_R(r"\b(women|womens|woman|mahila|zanana|janana|stree|stri|ladies)\b.*\b(hospital|clinic|centre|chikitsalaya|"
        r"aspatal|nursing home)\b"),
     ["gynaecology"], "Facility name indicates a women's hospital or clinic"),
    (_R(r"\b(gynae\w*|gyne\w*|gynaec\w*|obs and gyn\w*|ob gyn|obgyn)\b"),
     ["gynaecology", "obstetrics"], "Facility name indicates obstetrics & gynaecology"),
    (_R(r"\b(obstetric\w*)\b"), ["obstetrics"], "Facility name indicates obstetrics"),
    (_DIAGNOSTIC, ["diagnostics"], "Facility name indicates diagnostic services"),
    (_R(r"\b(breast clinic|breast care|breast centre|mammography)\b"), ["breast_health"],
     "Facility name indicates breast health services"),
    (_R(r"\b(trauma centre|emergency|casualty)\b"), ["emergency"], "Facility name indicates emergency services"),
]

# Names that indicate a single non-general specialty: general care is not assumed.
_SINGLE_SPECIALTY = _R(
    r"\b(eye|netralaya|nethralaya|ophthalm\w*|ent|ear nose|ortho\w*|bone|skin|derma\w*|psychiatr\w*|mental|"
    r"neuro\w*|heart|cardiac|cardio\w*|kidney|nephro\w*|urology|cancer|onco\w*|ivf|fertility|test tube|physio\w*|"
    r"rehab\w*|de addiction|deaddiction|tb|tuberculosis|leprosy|chest|piles|fistula|diabet\w*|dialysis|"
    r"women|womens|mahila|maternity|children|child|paediatric|pediatric|shishu|bal)\b"
)
_GENERAL_HINT = _R(r"\b(multi ?speciality|multispecialty|general|super speciality)\b")
GENERAL_CARE_CATEGORIES = {"hospital", "clinic", "phc", "chc", "sub_district_hospital", "district_hospital",
                           "medical_college", "sub_centre"}


def service_claims_from_tags(tags: dict[str, str], category: str) -> list[ServiceClaim]:
    """Service evidence stated by the source (tags and the facility's own name)."""
    claims: dict[tuple[str, bool], ServiceClaim] = {}

    def add(service: str, detail: str, available: bool = True) -> None:
        key = (service, available)
        if key not in claims:
            claims[key] = ServiceClaim(service, "reported", available, detail)

    specs = [s.strip().lower() for s in (tags.get("healthcare:speciality") or "").split(";") if s.strip()]
    for s in specs:
        for service in SPECIALITY_SERVICES.get(s, []):
            note = " (OSM defines this value as obstetrics & gynaecology)" if s == "gynaecology" else ""
            add(service, f"OpenStreetMap healthcare:speciality={s}{note}")

    hc = tags.get("healthcare")
    if hc == "laboratory":
        add("diagnostics", "OpenStreetMap healthcare=laboratory")
    if hc in ("birthing_center", "birthing_centre"):
        add("maternity", f"OpenStreetMap healthcare={hc}")
    if hc == "midwife":
        add("maternity", "OpenStreetMap healthcare=midwife")

    emergency = (tags.get("emergency") or "").lower()
    if emergency == "yes":
        add("emergency", "OpenStreetMap emergency=yes")
    elif emergency == "no":
        add("emergency", "OpenStreetMap emergency=no (no emergency department)", available=False)

    facility_list = normalise_name(tags.get("health_facility:type"))
    if len(facility_list.split()) > 2:  # free-text lists only, not single type codes
        for pattern, services_, detail in FACILITY_LIST_RULES:
            if pattern.search(facility_list):
                for service in services_:
                    add(service, detail)

    gov = government_type(tags)
    if gov in ("maternity home", "post partum unit"):
        add("maternity", f"Government facility directory lists this facility as a {gov}")

    name = classification_text(tags)
    for pattern, services_, detail in NAME_SERVICE_RULES:
        if pattern.search(name):
            for service in services_:
                if service == "diagnostics" and category not in ("diagnostic_centre", "hospital", "clinic", "other"):
                    continue
                add(service, detail)

    single_specialty = bool(_SINGLE_SPECIALTY.search(name)) and not _GENERAL_HINT.search(name)
    non_general_specs = [s for s in specs if s not in SPECIALITY_SERVICES or SPECIALITY_SERVICES[s] != ["general_care"]]
    if category in GENERAL_CARE_CATEGORIES and not single_specialty and not (specs and non_general_specs and
                                                                             len(specs) == 1):
        if category != "sub_centre":
            label = tags.get("amenity") or tags.get("healthcare") or category
            add("general_care", f"Facility type ({label}) indicates general outpatient care")

    # A source stating the service is unavailable wins over a weaker positive claim for the same service.
    for (service, available), claim in list(claims.items()):
        if available and (service, False) in claims:
            del claims[(service, True)]
    return list(claims.values())


# ---------------------------------------------------------------------------
# Completeness
# ---------------------------------------------------------------------------

COMPLETENESS_FIELDS = ("address", "phone", "opening_hours", "ownership_known", "pincode", "web_or_email",
                       "specific_service")


@dataclass
class FacilityRecord:
    source_record_id: str
    name: str
    name_normalised: str
    category: str
    ownership: str
    system_of_medicine: str
    eligibility_note: str | None
    lon: float
    lat: float
    address: str | None = None
    locality: str | None = None
    pincode: str | None = None
    phones: list[str] = field(default_factory=list)
    email: str | None = None
    website: str | None = None
    opening_hours: str | None = None
    claims: list[ServiceClaim] = field(default_factory=list)
    imported_government_record: bool = False
    osm_type: str = "node"
    area_m2: float | None = None
    timestamp: str | None = None
    tags: dict[str, str] = field(default_factory=dict)

    def completeness(self) -> float:
        present = {
            "address": bool(self.address),
            "phone": bool(self.phones),
            "opening_hours": bool(self.opening_hours),
            "ownership_known": self.ownership != "unknown",
            "pincode": bool(self.pincode),
            "web_or_email": bool(self.website or self.email),
            "specific_service": any(c.service != "general_care" and c.available for c in self.claims),
        }
        return round(sum(present.values()) / len(COMPLETENESS_FIELDS), 3)


def to_facility(source_record_id: str, lon: float, lat: float, tags: dict[str, str], *, osm_type: str = "node",
                area_m2: float | None = None, timestamp: str | None = None) -> FacilityRecord:
    display = display_name(tags) or ""
    category = classify_category(tags)
    ownership = classify_ownership(tags, category)
    address, locality = build_address(tags)
    phones = normalise_phone(tags.get("contact:phone") or tags.get("phone"))
    for extra in (tags.get("contact:mobile"), tags.get("mobile")):
        phones += [p for p in normalise_phone(extra) if p not in phones]
    src = (tags.get("source") or "").lower()
    return FacilityRecord(
        source_record_id=source_record_id,
        name=display,
        name_normalised=normalise_name(display),
        category=category,
        ownership=ownership,
        system_of_medicine=classify_medicine_system(tags),
        eligibility_note=eligibility_note(tags),
        lon=lon,
        lat=lat,
        address=address,
        locality=locality,
        pincode=normalise_pincode(tags.get("addr:postcode")),
        phones=phones,
        email=normalise_email(tags.get("contact:email") or tags.get("email")),
        website=normalise_website(tags.get("contact:website") or tags.get("website")),
        opening_hours=(tags.get("opening_hours") or None),
        claims=service_claims_from_tags(tags, category),
        imported_government_record=any(s in src.replace(" ", "") for s in ("opengovernmentdata", "opendatatelangana")),
        osm_type=osm_type,
        area_m2=area_m2,
        timestamp=timestamp,
        tags=tags,
    )
