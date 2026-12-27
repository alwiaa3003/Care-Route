#!/usr/bin/env bash
# Prepare self-hosted OSRM routing data (car and foot) from the OpenStreetMap India extract.
#
#   bash infra/osrm/prepare.sh            # both profiles
#   bash infra/osrm/prepare.sh car        # one profile
#
# Needs Docker and the extract at data/raw/osm/india-latest.osm.pbf
# (python -m careroute_pipeline download --only osm). Writes to data/osrm/<profile>/ (git-ignored).
#
# Resources: all-India preprocessing is heavy. Expect roughly 10-16 GB of memory available to Docker for the
# car profile and more for foot, about 10-15 GB of disk per profile, and an hour or more per profile. On a
# smaller machine, use the public FOSSGIS servers (ROUTING_PROVIDER=fossgis) or a state extract instead.
# Then start the routers with:
#   docker compose --env-file .env -f infra/docker-compose.yml --profile routing up -d
# and set ROUTING_PROVIDER=selfhosted, OSRM_CAR_URL=http://localhost:5001, OSRM_FOOT_URL=http://localhost:5002.
set -euo pipefail

IMAGE="ghcr.io/project-osrm/osrm-backend:v6.0.0"   # keep in step with infra/docker-compose.yml
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
PBF="$ROOT/data/raw/osm/india-latest.osm.pbf"
OUT="$ROOT/data/osrm"
if [[ $# -gt 0 ]]; then PROFILES=("$@"); else PROFILES=(car foot); fi

# Git Bash on Windows rewrites arguments that look like paths (/opt/car.lua); stop that, and give Docker a
# Windows-style host path instead.
export MSYS_NO_PATHCONV=1
host_path() { (cd "$1" && pwd -W 2>/dev/null) || (cd "$1" && pwd); }

if [[ ! -f "$PBF" ]]; then
  echo "Missing $PBF. Run: python -m careroute_pipeline download --only osm" >&2
  exit 1
fi

for profile in "${PROFILES[@]}"; do
  case "$profile" in car|foot) ;; *) echo "Unknown profile: $profile (use car or foot)" >&2; exit 1 ;; esac
  dir="$OUT/$profile"
  mkdir -p "$dir"
  # OSRM writes its files next to the input, so each profile gets its own copy (a link where possible).
  ln -f "$PBF" "$dir/india-latest.osm.pbf" 2>/dev/null || cp "$PBF" "$dir/india-latest.osm.pbf"
  vol="$(host_path "$dir"):/data"
  echo "== $profile: extract"
  docker run --rm -t -v "$vol" "$IMAGE" osrm-extract -p "/opt/$profile.lua" /data/india-latest.osm.pbf
  echo "== $profile: partition"
  docker run --rm -t -v "$vol" "$IMAGE" osrm-partition /data/india-latest.osrm
  echo "== $profile: customize"
  docker run --rm -t -v "$vol" "$IMAGE" osrm-customize /data/india-latest.osrm
  rm -f "$dir/india-latest.osm.pbf"
  echo "== $profile: done ($dir)"
done
