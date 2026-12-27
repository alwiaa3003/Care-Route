"""Command-line entry point: ``python -m careroute_pipeline <command>``."""

from __future__ import annotations

import argparse
import logging
import sys
from pathlib import Path


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="careroute-pipeline", description=__doc__)
    parser.add_argument("-v", "--verbose", action="store_true")
    sub = parser.add_subparsers(dest="command", required=True)

    p = sub.add_parser("download", help="Download raw inputs into data/raw")
    p.add_argument("--only", nargs="*", help="Source codes to fetch (default: all)")
    p.add_argument("--force", action="store_true")

    sub.add_parser("boundaries", help="Build state/district boundaries")
    sub.add_parser("extract-osm", help="Extract health facilities and places from the OSM extract")
    sub.add_parser("facilities", help="Normalise, validate and deduplicate facilities")
    sub.add_parser("laqshya", help="Parse LaQshya certifications and link them to facilities")
    p = sub.add_parser("hdi", help="Extract official state facility counts from Health Dynamics of India")
    p.add_argument("--pdf", type=Path, help="The publication PDF (default: the one PDF in data/raw/hdi/)")
    sub.add_parser("population", help="Build women population rasters from WorldPop bands")
    sub.add_parser("accessibility", help="Compute travel-time surfaces, E2SFCA and classifications")
    sub.add_parser("clusters", help="Detect underserved clusters")
    p = sub.add_parser("load", help="Load processed outputs into PostGIS")
    p.add_argument("--database-url", help="Defaults to $DATABASE_URL")
    sub.add_parser("all", help="Run every step after download, in order")
    p = sub.add_parser("validate-travel", help="Compare modelled travel times with OSRM road routes for a sample")
    p.add_argument("--pairs", type=int, default=200, help="Number of (cell, facility) pairs (default 200)")
    p.add_argument("--osrm-url", help="OSRM car server (default $OSRM_CAR_URL or the public FOSSGIS server)")

    args = parser.parse_args(argv)
    logging.basicConfig(
        level=logging.DEBUG if args.verbose else logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )

    # Imports are deferred so each step only loads what it needs.
    if args.command == "download":
        from .download import fetch_all

        fetch_all(only=set(args.only) if args.only else None, force=args.force)
    elif args.command == "boundaries":
        from .boundaries import build_boundaries

        build_boundaries()
    elif args.command == "extract-osm":
        from .osm_extract import extract

        extract()
    elif args.command == "facilities":
        from .facilities import build_facilities

        build_facilities()
    elif args.command == "laqshya":
        from .laqshya import build_laqshya

        build_laqshya()
    elif args.command == "hdi":
        from .hdi import build_hdi

        build_hdi(args.pdf)
    elif args.command == "population":
        from .population import build_population

        build_population()
    elif args.command == "accessibility":
        from .accessibility import build_accessibility

        build_accessibility()
    elif args.command == "clusters":
        from .clustering import build_clusters

        build_clusters()
    elif args.command == "load":
        from .load import load_all

        load_all(args.database_url)
    elif args.command == "all":
        from .run_all import run_all

        run_all()
    elif args.command == "validate-travel":
        from .travel_validation import validate_travel

        validate_travel(n_pairs=args.pairs, osrm_url=args.osrm_url)
    return 0


if __name__ == "__main__":
    sys.exit(main())
