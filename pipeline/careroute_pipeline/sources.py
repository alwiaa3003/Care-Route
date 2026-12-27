"""Registry of every external data source, with licence and attribution.

Each entry here becomes a row in the ``data_sources`` table, and every
facility, service claim and analysis result points back to one of them.
"""

from __future__ import annotations

from dataclasses import dataclass, field


@dataclass(frozen=True)
class DataSource:
    code: str
    name: str
    publisher: str
    url: str
    licence: str
    licence_url: str | None
    attribution: str
    notes: str = ""


@dataclass(frozen=True)
class Download:
    source_code: str
    url: str
    dest: str  # path relative to data/raw
    description: str = ""
    params: dict[str, str] = field(default_factory=dict)


SOURCES: dict[str, DataSource] = {
    s.code: s
    for s in [
        DataSource(
            code="osm",
            name="OpenStreetMap (Geofabrik India extract)",
            publisher="OpenStreetMap contributors; extract by Geofabrik GmbH",
            url="https://download.geofabrik.de/asia/india.html",
            licence="ODbL-1.0",
            licence_url="https://opendatacommons.org/licenses/odbl/1-0/",
            attribution="© OpenStreetMap contributors",
            notes="Includes facilities imported in 2019-21 from the Government of India National Hospital "
            "Directory and NIN health facility directories (tagged source=OpenGovernmentData).",
        ),
        DataSource(
            code="laqshya",
            name="LaQshya certification master data (Labour Room & Maternity OT)",
            publisher="National Health Systems Resource Centre (NHSRC), MoHFW",
            url="https://qps.nhsrcindia.org/",
            licence="Public government publication (no open licence stated)",
            licence_url=None,
            attribution="LaQshya master data, Quality & Patient Safety Division, NHSRC, Ministry of Health and Family Welfare",
            notes="Used with attribution, with the project owner's approval. Lists certified facilities by name; "
            "linked to mapped facilities by name and district matching.",
        ),
        DataSource(
            code="hdi_2024_25",
            name="Health Dynamics of India (Infrastructure & Human Resources) 2024-25",
            publisher="Statistics Division, Ministry of Health and Family Welfare",
            url="https://mohfw.gov.in/",
            licence="Public government publication (no open licence stated)",
            licence_url=None,
            attribution="Health Dynamics of India (Infrastructure & Human Resources) 2024-25, MoHFW, Government of India",
            notes="Formerly Rural Health Statistics. State-reported counts of functioning public facilities as on "
            "31 March 2025 (Tables 1 and 2). Used only to estimate how completely public facilities are mapped "
            "(data coverage). MoHFW's site does not serve its document list to automated clients, so the PDF is "
            "downloaded manually in a browser into data/raw/hdi/ (see docs/data-sources.md).",
        ),
        DataSource(
            code="iphs_2022",
            name="Indian Public Health Standards 2022",
            publisher="NHSRC / Ministry of Health and Family Welfare",
            url="https://nhsrcindia.org/IPHS2022/iphs-2022-guidelines",
            licence="Public government publication",
            licence_url=None,
            attribution="Indian Public Health Standards 2022, MoHFW",
            notes="Norms only. Used to label services as 'expected', never as confirmed.",
        ),
        DataSource(
            code="mohfw_ncd_screening",
            name="Operational Guidelines on Prevention, Screening and Control of Common NCDs",
            publisher="Ministry of Health and Family Welfare",
            url="https://main.mohfw.gov.in/sites/default/files/Operational%20Guidelines%20on%20Prevention%2C%20Screening%20and%20Control%20of%20Common%20NCDs_1.pdf",
            licence="Public government publication",
            licence_url=None,
            attribution="MoHFW, Government of India",
            notes="Norms only. Screening of women aged 30-65 for cervical (VIA) and breast (CBE) cancer.",
        ),
        DataSource(
            code="cag_maharashtra_2024",
            name="Performance Audit on Public Health Infrastructure and Management of Health Services in Maharashtra "
            "(Report No. 2 of 2024)",
            publisher="Comptroller and Auditor General of India",
            url="https://cag.gov.in/uploads/download_audit_report/2024/Chapter-1-Introduction-0676d3322ae1063.69772143.pdf",
            licence="Public government publication",
            licence_url=None,
            attribution="CAG of India, Report No. 2 of 2024 (Maharashtra)",
            notes="Chapter 1, footnote 7: \"In Maharashtra Community Health Centre is termed as Rural Hospital (RH).\" "
            "Used only to classify government rural hospitals in Maharashtra as CHCs.",
        ),
        DataSource(
            code="cag_west_bengal_2024",
            name="Performance Audit on Public Health Infrastructure and Management of Health Services, West Bengal "
            "(Report No. 3 of 2024)",
            publisher="Comptroller and Auditor General of India",
            url="https://cag.gov.in/uploads/download_audit_report/2022/Chapter-1-of-WB-PHIMHS-2021-22-(Report-No.-3-of-2024)-06a689e828ee5e2.73663688.pdf",
            licence="Public government publication",
            licence_url=None,
            attribution="CAG of India, Report No. 3 of 2024 (West Bengal)",
            notes="Chapter 1: CHCs are \"known as Rural Hospitals (RHs)/ Block Primary Health Centres (BPHCs) in West "
            "Bengal\". Used only to classify these facilities in West Bengal as CHCs.",
        ),
        DataSource(
            code="soi_boundaries",
            name="Survey of India state and district boundaries (via indian_admin_boundaries)",
            publisher="Survey of India; compiled by ramSeraph/indian_admin_boundaries (DataMeet community)",
            url="https://github.com/ramSeraph/indian_admin_boundaries",
            licence="CC0-1.0 (attribute DataMeet and the original government source)",
            licence_url="https://github.com/ramSeraph/indianopenmaps/blob/main/DATA_LICENSE.md",
            attribution="Boundaries: Survey of India, via DataMeet / ramSeraph indian_admin_boundaries",
            notes="SoI boundary data is the standard for political maps of India (Guidelines on Geospatial Data, DST 2021).",
        ),
        DataSource(
            code="lgd_boundaries",
            name="LGD district boundaries with LGD codes (via indian_admin_boundaries)",
            publisher="Local Government Directory / Bharatmaps; compiled by ramSeraph/indian_admin_boundaries",
            url="https://github.com/ramSeraph/indian_admin_boundaries",
            licence="CC0-1.0 (attribute DataMeet and the original government source)",
            licence_url="https://github.com/ramSeraph/indianopenmaps/blob/main/DATA_LICENSE.md",
            attribution="Local Government Directory (MoPR) / Bharatmaps, via DataMeet / ramSeraph",
            notes="Used only to attach official LGD codes to Survey of India districts.",
        ),
        DataSource(
            code="worldpop",
            name="WorldPop Global2 age and sex structures, India 2020, 1 km, constrained, UN-adjusted (R2025A v1)",
            publisher="WorldPop, University of Southampton",
            url="https://hub.worldpop.org/",
            licence="CC-BY-4.0",
            licence_url="https://creativecommons.org/licenses/by/4.0/",
            attribution="WorldPop (www.worldpop.org), University of Southampton. Global2 age and sex structures, R2025A.",
            notes="Modelled population estimates, not census counts.",
        ),
        DataSource(
            code="map_friction",
            name="Malaria Atlas Project 2020 friction surfaces (motorised and walking-only)",
            publisher="Malaria Atlas Project, The Kids Research Institute Australia / Curtin University",
            url="https://malariaatlas.org/project-resources/accessibility-to-healthcare/",
            licence="CC-BY-3.0",
            licence_url="https://creativecommons.org/licenses/by/3.0/",
            attribution="Weiss, D.J. et al. (2020) Global maps of travel time to healthcare facilities. Nature Medicine 26, 1835-1838. Malaria Atlas Project.",
            notes="Nominal year 2019. Minutes required to travel one metre at 1 km resolution.",
        ),
        DataSource(
            code="careroute_derived",
            name="CareRoute derived analysis",
            publisher="CareRoute",
            url="",
            licence="ODbL-1.0 (derived from OpenStreetMap)",
            licence_url="https://opendatacommons.org/licenses/odbl/1-0/",
            attribution="CareRoute analysis using the sources listed in its methodology",
            notes="Accessibility estimates and clusters computed by the CareRoute pipeline.",
        ),
    ]
}

WORLDPOP_BASE = (
    "https://data.worldpop.org/GIS/AgeSex_structures/Global_2015_2030/R2025A/2020/IND/v1/1km_ua/constrained/"
)
WORLDPOP_FEMALE_BANDS = [0, 1, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90]


def worldpop_female_filename(band: int) -> str:
    return f"ind_f_{band:02d}_2020_CN_1km_R2025A_UA_v1.tif"


MAP_WCS = "https://data.malariaatlas.org/geoserver/Explorer/ows"


def _map_params(coverage: str) -> dict[str, str]:
    # WCS 2.0.1 GetCoverage with an India subset (axis labels "Lat Long").
    return {
        "service": "WCS",
        "version": "2.0.1",
        "request": "GetCoverage",
        "coverageId": coverage,
        "format": "image/tiff",
        "subset": "Lat(6,38)",
        "subset2": "Long(68,98)",
    }


RELEASES = "https://github.com/ramSeraph/indian_admin_boundaries/releases/download"

DOWNLOADS: list[Download] = [
    Download("osm", "https://download.geofabrik.de/asia/india-latest.osm.pbf", "osm/india-latest.osm.pbf",
             "OpenStreetMap India extract"),
    Download("laqshya", "https://qps.nhsrcindia.org/sites/default/files/2026-04/LaQshya_Master_data-08-04-2026.pdf",
             "laqshya/LaQshya_Master_data-08-04-2026.pdf", "LaQshya certified facilities, 8 April 2026"),
    Download("soi_boundaries", f"{RELEASES}/states/SOI_States.parquet", "boundaries/SOI_States.parquet"),
    Download("soi_boundaries", f"{RELEASES}/districts/SOI_Districts.parquet", "boundaries/SOI_Districts.parquet"),
    Download("lgd_boundaries", f"{RELEASES}/districts/LGD_Districts.parquet", "boundaries/LGD_Districts.parquet"),
    Download("lgd_boundaries", f"{RELEASES}/states/LGD_States.parquet", "boundaries/LGD_States.parquet"),
    Download("map_friction", MAP_WCS, "map/motorized_friction_2020_india.tif", "MAP motorised friction (India subset)",
             _map_params("Explorer__2020_motorized_friction_surface")),
    Download("map_friction", MAP_WCS, "map/walking_friction_2020_india.tif", "MAP walking-only friction (India subset)",
             _map_params("Explorer__2020_walking_only_friction_surface")),
    *[
        Download("worldpop", WORLDPOP_BASE + worldpop_female_filename(b), f"worldpop/{worldpop_female_filename(b)}",
                 f"WorldPop females aged {b}+ band")
        for b in WORLDPOP_FEMALE_BANDS
    ],
]
