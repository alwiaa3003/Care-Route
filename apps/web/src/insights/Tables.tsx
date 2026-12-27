import {
  thresholdsFor,
  type ClusterFeatureProps,
  type CoverageRow,
  type DistrictAccessRow,
  type EvidenceScope,
  type ServiceCode,
} from "@careroute/shared";
import { useMemo, useState } from "react";
import { EvidenceBadge } from "../components/Badges";
import { Note } from "../components/Notes";
import { categoryLabel, formatCount, formatDate, formatMinutes, formatPeople, formatShare, lowerFirst } from "../lib/format";
import { AccessClassBadge } from "./DetailPanel";
import { shareAt } from "./metrics";

const PAGE = 15;

type NearestOption = ClusterFeatureProps["nearestFacilities"][number];

/**
 * The quickest option that counts in the chosen evidence scope, so it agrees with the area's average time:
 * confirmed means verified or reported, and the wider scope adds facilities expected under national norms.
 */
export function nearestInScope(options: NearestOption[], scope: EvidenceScope): NearestOption | undefined {
  const counted = scope === "confirmed" ? options.filter((n) => n.evidenceLevel !== "expected") : options;
  return counted.reduce<NearestOption | undefined>(
    (best, n) => (best === undefined || n.minutesModelled < best.minutesModelled ? n : best),
    undefined,
  );
}

type SortKey = "district" | "women" | "share" | "minutes";

const OVER_LAND_NOTE =
  "No facility in this evidence scope can be reached without crossing water. The travel model covers roads and land only, not boats or ferries.";

/** Shown instead of a time when the model finds no route over land (islands, for example). */
function NotOverLand() {
  return (
    <span className="muted" title={OVER_LAND_NOTE}>
      none over land
    </span>
  );
}

export function DistrictTable({
  rows,
  service,
  selectedId,
  onSelect,
}: {
  rows: DistrictAccessRow[];
  service: ServiceCode;
  selectedId?: number;
  onSelect: (id: number) => void;
}) {
  const t = thresholdsFor(service);
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "share", dir: 1 });
  const [showAll, setShowAll] = useState(false);

  const sorted = useMemo(() => {
    const value = (r: DistrictAccessRow): number | string => {
      switch (sort.key) {
        case "district":
          return r.district;
        case "women":
          return r.womenPop;
        case "share":
          return shareAt(r, t.limited) ?? Number.POSITIVE_INFINITY;
        case "minutes":
          return r.minutesMedian ?? Number.POSITIVE_INFINITY;
      }
    };
    return [...rows]
      .filter((r) => r.accessClass !== "no_data")
      .sort((a, b) => {
        const va = value(a);
        const vb = value(b);
        const c = typeof va === "string" ? va.localeCompare(vb as string) : va - (vb as number);
        return c * sort.dir;
      });
  }, [rows, sort, t.limited]);

  const visible = showAll ? sorted : sorted.slice(0, PAGE);
  const header = (key: SortKey, label: string, numeric = false) => (
    <th
      scope="col"
      className={numeric ? "num" : undefined}
      aria-sort={sort.key === key ? (sort.dir === 1 ? "ascending" : "descending") : "none"}
    >
      <button
        type="button"
        className="sort"
        onClick={() => setSort((s) => ({ key, dir: s.key === key ? ((-s.dir) as 1 | -1) : key === "district" ? 1 : -1 }))}
      >
        {label}
        <span aria-hidden="true">{sort.key === key ? (sort.dir === 1 ? " ↑" : " ↓") : ""}</span>
      </button>
    </th>
  );

  if (sorted.length === 0) return <p className="muted">No district figures for this combination.</p>;

  return (
    <>
      <div className="table-wrap">
        <table className="data-table">
          <caption className="visually-hidden">District access figures; select a district to show it on the map</caption>
          <thead>
            <tr>
              {header("district", "District")}
              <th scope="col">Access</th>
              {header("share", `Within ${t.limited} min`, true)}
              {header("minutes", "Median time", true)}
              {header("women", "Women", true)}
            </tr>
          </thead>
          <tbody>
            {visible.map((r) => (
              <tr key={r.districtId} className={r.districtId === selectedId ? "is-selected" : undefined}>
                <th scope="row">
                  <button type="button" className="link-button" onClick={() => onSelect(r.districtId)}>
                    {r.district}
                  </button>
                  <div className="small muted">{r.state}</div>
                </th>
                <td>
                  <AccessClassBadge cls={r.accessClass} />
                </td>
                <td className="num">{formatShare(shareAt(r, t.limited))}</td>
                <td className="num">{r.minutesMedian === null ? <NotOverLand /> : formatMinutes(r.minutesMedian)}</td>
                <td className="num">{formatPeople(r.womenPop)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {visible.some((r) => r.minutesMedian === null) && (
        <p className="small muted">None over land: {lowerFirst(OVER_LAND_NOTE)}</p>
      )}
      {sorted.length > PAGE && (
        <p>
          <button type="button" className="btn btn--sm" onClick={() => setShowAll((v) => !v)}>
            {showAll ? "Show fewer" : `Show all ${sorted.length} districts`}
          </button>
        </p>
      )}
    </>
  );
}

export function ClusterTable({
  clusters,
  scope,
  selectedId,
  onSelect,
}: {
  clusters: ClusterFeatureProps[];
  scope: EvidenceScope;
  selectedId?: number;
  onSelect: (id: number) => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const sorted = useMemo(() => [...clusters].sort((a, b) => b.womenAffected - a.womenAffected), [clusters]);
  const visible = showAll ? sorted : sorted.slice(0, PAGE);
  if (sorted.length === 0) {
    return <p className="muted">No areas beyond the benchmark were found for this combination.</p>;
  }
  return (
    <>
      <div className="table-wrap">
        <table className="data-table">
          <caption className="visually-hidden">Areas where many women live beyond the travel benchmark</caption>
          <thead>
            <tr>
              <th scope="col">Area</th>
              <th scope="col">Finding</th>
              <th scope="col" className="num">
                Women affected
              </th>
              <th scope="col" className="num">
                Average time
              </th>
              <th scope="col">Quickest option from the middle</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((c) => {
              const nearest = nearestInScope(c.nearestFacilities, scope);
              return (
                <tr key={c.id} className={c.id === selectedId ? "is-selected" : undefined}>
                  <th scope="row">
                    <button type="button" className="link-button" onClick={() => onSelect(c.id)}>
                      {c.districts.slice(0, 2).join(", ") || c.states.join(", ")}
                      {c.districts.length > 2 ? ` +${c.districts.length - 2}` : ""}
                    </button>
                    <div className="small muted">{c.states.join(", ")}</div>
                  </th>
                  <td>
                    <span className={`finding finding--${c.label}`}>
                      {c.label === "underserved" ? "Underserved" : "Likely data gap"}
                    </span>
                    <div className="small muted">{c.confidence} confidence</div>
                  </td>
                  <td className="num">{formatPeople(c.womenAffected)}</td>
                  <td className="num">{c.minutesMean === null ? <NotOverLand /> : formatMinutes(c.minutesMean)}</td>
                  <td className="small">
                    {nearest ? (
                      <>
                        {nearest.name} <EvidenceBadge level={nearest.evidenceLevel} compact />
                        <div className="muted">
                          {categoryLabel(nearest.category)} · about {formatMinutes(nearest.minutesModelled)}
                        </div>
                      </>
                    ) : (
                      <span className="muted">None reachable</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {visible.some((c) => c.minutesMean === null) && (
        <p className="small muted">None over land: {lowerFirst(OVER_LAND_NOTE)}</p>
      )}
      {sorted.length > PAGE && (
        <p>
          <button type="button" className="btn btn--sm" onClick={() => setShowAll((v) => !v)}>
            {showAll ? "Show fewer" : `Show all ${formatCount(sorted.length)} areas`}
          </button>
        </p>
      )}
    </>
  );
}

const OFFICIAL_ORDER = ["sub_centre", "phc", "chc", "sub_district_hospital", "district_hospital"] as const;

/** "Health Dynamics of India 2024-25, MoHFW, as on 2025-03-31 (Table 1 …)" -> "… 2024–25, MoHFW, as on 31 Mar 2025". */
export function officialSourceSummary(rows: CoverageRow[]): string | null {
  const source = rows.find((r) => r.officialSource)?.officialSource;
  if (!source) return null;
  return source
    .replace(/\s*\(.*\)\s*$/, "")
    .replace(/(\d{4})-(\d{2})\b(?!-)/, "$1–$2")
    .replace(/as on (\d{4}-\d{2}-\d{2})/, (_, iso: string) => `as on ${formatDate(iso)}`);
}

function coverageText(mapped: number, official: number | null): string {
  if (!official) return "–";
  return mapped > official ? "over 100%" : formatShare(mapped / official);
}

export function CoveragePanel({ rows, stateId }: { rows: CoverageRow[]; stateId?: number }) {
  const scoped = stateId ? rows.filter((r) => r.stateId === stateId) : rows;
  const assessed = scoped.some((r) => r.officialCount !== null);
  const source = officialSourceSummary(scoped);
  const totals = OFFICIAL_ORDER.map((cat) => {
    const items = scoped.filter((r) => r.category === cat);
    const mapped = items.reduce((a, r) => a + r.mappedCount, 0);
    const official = items.every((r) => r.officialCount !== null) && items.length > 0
      ? items.reduce((a, r) => a + (r.officialCount ?? 0), 0)
      : null;
    return { cat, mapped, official };
  });
  const overCount = totals.some((t) => t.official !== null && t.mapped > t.official);

  return (
    <section className="card" aria-labelledby="coverage-title">
      <h3 id="coverage-title">How complete is the facility map?</h3>
      {assessed ? (
        <p className="small">
          Public facilities in CareRoute compared with the number reported as functioning
          {source ? ` in ${source}` : " in official statistics"}. Facilities mapped only under a general type, such as a
          plain &ldquo;hospital&rdquo;, are not counted, so coverage can be higher than shown.
        </p>
      ) : (
        <Note tone="caution">
          <p>
            <strong>Not yet assessed.</strong> Comparing mapped public facilities with official counts needs the
            state-wise tables of Health Dynamics of India (Ministry of Health and Family Welfare), which have not
            been loaded. Until they are, CareRoute cannot say how complete the map is in each state, and no
            underserved area is given high confidence.
          </p>
        </Note>
      )}
      <div className="table-wrap coverage__table">
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">Public facility type</th>
              <th scope="col" className="num">
                Mapped
              </th>
              <th scope="col" className="num">
                Official count
              </th>
              <th scope="col" className="num">
                Coverage
              </th>
            </tr>
          </thead>
          <tbody>
            {totals.map((t) => (
              <tr key={t.cat}>
                <th scope="row">{categoryLabel(t.cat)}</th>
                <td className="num">{formatCount(t.mapped)}</td>
                <td className="num">{t.official === null ? "not loaded" : formatCount(t.official)}</td>
                <td className="num">{coverageText(t.mapped, t.official)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {assessed && (
        <p className="small muted">
          Official counts include rural and urban sub-centres, PHCs and CHCs, and hospitals that also serve as
          medical colleges.
          {overCount && " Over 100% usually means facilities are named differently from their official level."}
        </p>
      )}
    </section>
  );
}
