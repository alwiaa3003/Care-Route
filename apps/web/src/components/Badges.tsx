import { EVIDENCE, type EvidenceLevel, type TravelEstimate } from "@careroute/shared";
import { EVIDENCE_COLORS } from "../lib/colors";
import { CheckIcon } from "./Icons";

export function EvidenceBadge({ level, compact = false }: { level: EvidenceLevel; compact?: boolean }) {
  const info = EVIDENCE[level];
  const label = compact && level === "expected" ? "Expected (norms)" : info.label;
  return (
    <span className="badge" title={info.description} data-evidence={level}>
      {level === "verified" ? (
        <CheckIcon style={{ color: EVIDENCE_COLORS.verified }} />
      ) : (
        <span className="badge__dot" style={{ background: EVIDENCE_COLORS[level] }} aria-hidden="true" />
      )}
      {label}
    </span>
  );
}

export function TravelMethodBadge({ method }: { method: TravelEstimate["method"] }) {
  return method === "road_route" ? (
    <span className="badge badge--road">Road route</span>
  ) : (
    <span className="badge badge--estimate" title="Straight-line distance × 1.4 at an assumed average speed; not a road route">
      Estimate
    </span>
  );
}
