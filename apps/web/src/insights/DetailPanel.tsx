import { thresholdsFor, type ClusterFeatureProps, type DistrictAccessRow, type ServiceCode } from "@careroute/shared";
import { Link } from "react-router";
import { EvidenceBadge } from "../components/Badges";
import { CloseIcon } from "../components/Icons";
import { Note } from "../components/Notes";
import { ACCESS_COLORS } from "../lib/colors";
import { categoryLabel, formatCount, formatKm, formatMinutes, formatPeople, formatShare, lowerFirst, serviceLabel } from "../lib/format";
import { ACCESS_LABELS, shareAt } from "./metrics";

export function AccessClassBadge({ cls }: { cls: DistrictAccessRow["accessClass"] }) {
  return (
    <span className="badge">
      <span
        className={`badge__dot${cls === "no_data" ? " swatch--hatch" : ""}`}
        style={cls === "no_data" ? undefined : { background: ACCESS_COLORS[cls] }}
        aria-hidden="true"
      />
      {ACCESS_LABELS[cls]}
    </span>
  );
}

function Meter({ label, value }: { label: string; value: number | null }) {
  return (
    <li className="meter-row">
      <span>{label}</span>
      <span
        className="meter"
        role="meter"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value === null ? undefined : Math.round(value * 100)}
        aria-label={label}
      >
        <span className="meter__fill" style={{ width: `${Math.max(0, Math.min(1, value ?? 0)) * 100}%` }} />
      </span>
      <span className="meter-row__value">{formatShare(value)}</span>
    </li>
  );
}

export function ShareMeters({ rows }: { rows: { label: string; value: number | null }[] }) {
  return (
    <ul className="meter-list">
      {rows.map((r) => (
        <Meter key={r.label} {...r} />
      ))}
    </ul>
  );
}

export function DistrictDetail({ row, service, onClose }: { row: DistrictAccessRow; service: ServiceCode; onClose: () => void }) {
  const t = thresholdsFor(service);
  const notes = (row.explanation.notes as string[] | undefined) ?? [];
  const insufficient = row.explanation.insufficient_data as string | null | undefined;
  return (
    <section className="detail" aria-labelledby="detail-title">
      <header className="detail__head">
        <div>
          <p className="eyebrow">District · {row.state}</p>
          <h3 id="detail-title">{row.district}</h3>
        </div>
        <button type="button" className="btn btn--ghost btn--sm" onClick={onClose} aria-label="Close district details">
          <CloseIcon />
        </button>
      </header>
      <p>
        <AccessClassBadge cls={row.accessClass} />{" "}
        <span className="small muted">for {lowerFirst(serviceLabel(service))}</span>
      </p>
      {insufficient ? (
        <Note tone="caution">
          <p>{insufficient}</p>
        </Note>
      ) : (
        <>
          <ShareMeters
            rows={[
              { label: `Within ${t.good} min`, value: shareAt(row, t.good) },
              { label: `Within ${t.limited} min`, value: shareAt(row, t.limited) },
              ...(t.limited < 120 ? [{ label: "Within 2 hours", value: row.shareWithin120 }] : []),
            ]}
          />
          <dl className="facts detail__facts">
            <dt>Women in the group</dt>
            <dd>{formatPeople(row.womenPop)}</dd>
            <dt>Median travel time</dt>
            <dd>{row.minutesMedian === null ? "Not reachable over land for most" : formatMinutes(row.minutesMedian)}</dd>
            <dt>Facilities in district</dt>
            <dd>{formatCount(row.facilityCount)}</dd>
            <dt>Facilities per 10,000 women</dt>
            <dd>
              {row.e2sfcaPer10k === null ? "–" : row.e2sfcaPer10k.toFixed(2)}{" "}
              <span className="small muted">(travel-weighted, counts facilities, not their capacity)</span>
            </dd>
          </dl>
        </>
      )}
      <p className="small muted">Rule: {String(row.explanation.rule ?? "")}.</p>
      {notes.length > 0 && (
        <ul className="small muted detail__notes">
          {notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
    </section>
  );
}

const LABEL_TEXT = { underserved: "Underserved area", data_gap: "Likely data gap" } as const;

export function ClusterDetail({ cluster, onClose }: { cluster: ClusterFeatureProps; onClose: () => void }) {
  const e = cluster.explanation as {
    rule?: string;
    label_reason?: string;
    confidence_reason?: string;
    caveats?: string[];
    threshold_minutes?: number;
  };
  const places = cluster.districts.slice(0, 6).join(", ") + (cluster.districts.length > 6 ? ` and ${cluster.districts.length - 6} more` : "");
  return (
    <section className="detail" aria-labelledby="detail-title">
      <header className="detail__head">
        <div>
          <p className="eyebrow">
            {LABEL_TEXT[cluster.label]} · {cluster.confidence} confidence
          </p>
          <h3 id="detail-title">{places || cluster.states.join(", ")}</h3>
        </div>
        <button type="button" className="btn btn--ghost btn--sm" onClick={onClose} aria-label="Close area details">
          <CloseIcon />
        </button>
      </header>
      <dl className="facts detail__facts">
        <dt>Women affected</dt>
        <dd>{formatPeople(cluster.womenAffected)}</dd>
        <dt>Average travel time</dt>
        <dd>{cluster.minutesMean === null ? "Not reachable over land" : formatMinutes(cluster.minutesMean)}</dd>
        <dt>Longest travel time</dt>
        <dd>{cluster.minutesMax === null ? "–" : formatMinutes(cluster.minutesMax)}</dd>
        {cluster.womenUnreachable > 0 && (
          <>
            <dt>Cannot reach over land</dt>
            <dd>{formatPeople(cluster.womenUnreachable)}</dd>
          </>
        )}
        <dt>Area</dt>
        <dd>about {formatCount(cluster.cellCount)} km² of populated land</dd>
        <dt>States</dt>
        <dd>{cluster.states.join(", ")}</dd>
      </dl>
      {e.label_reason && <p className="small">{e.label_reason}</p>}
      {e.confidence_reason && <p className="small muted">Confidence: {e.confidence_reason}</p>}
      {cluster.nearestFacilities.length > 0 && (
        <>
          <h4 className="detail__subhead">Nearest option at each evidence level, from the middle of this area</h4>
          <ul className="nearest">
            {cluster.nearestFacilities.map((n) => (
              <li key={n.facilityId}>
                <Link to={`/facility/${n.facilityId}`}>{n.name}</Link>
                <span className="small muted">
                  {categoryLabel(n.category)} · about {formatMinutes(n.minutesModelled)} · {formatKm(n.straightLineKm)} straight line
                </span>
                <EvidenceBadge level={n.evidenceLevel} compact />
              </li>
            ))}
          </ul>
        </>
      )}
      {e.rule && <p className="small muted">How this area was found: {e.rule}</p>}
      {e.caveats && (
        <ul className="small muted detail__notes">
          {e.caveats.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
