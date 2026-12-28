#!/usr/bin/env bash
set -euo pipefail

IMAGE="ghcr.io/project-osrm/osrm-backend:v6.0.0"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
PBF="$ROOT/data/raw/osm/india-latest.osm.pbf"
OUT="$ROOT/data/osrm"
if [[ $# -gt 0 ]]; then PROFILES=("$@"); else PROFILES=(car foot); fi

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
