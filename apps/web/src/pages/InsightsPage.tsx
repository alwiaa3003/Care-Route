import {
  EVIDENCE_SCOPES,
  SERVICE_CODES,
  TRAVEL_MODES,
  taxonomy,
  thresholdsFor,
  type DistrictAccessRow,
  type EvidenceScope,
  type ServiceCode,
  type TravelMode,
} from "@careroute/shared";
import type { Geometry } from "geojson";
import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import type { Combo } from "../api/client";
import {
  useClusters,
  useCoverage,
  useDistrictAccess,
  useDistrictBoundaries,
  useInsightsSummary,
  useNational,
  useStateAccess,
  useStates,
} from "../api/queries";
import { ErrorState, Loading, Note } from "../components/Notes";
import { CategoryChart, EvidenceBreakdown, StateRankChart } from "../insights/Charts";
import { ClusterDetail, DistrictDetail, ShareMeters } from "../insights/DetailPanel";
import { Headline } from "../insights/Headline";
import { InsightsMap, type Selection } from "../insights/InsightsMap";
import { ACCESS_LABELS, metricInfo, shareAt, type MetricKey } from "../insights/metrics";
import { ClusterTable, CoveragePanel, DistrictTable } from "../insights/Tables";
import { ANALYSIS_MODE_LABELS, formatMinutes, formatShare, lowerFirst, SCOPE_SHORT, serviceLabel } from "../lib/format";

type BBox = [number, number, number, number];

const METRICS: MetricKey[] = ["access", "beyond", "minutes"];

function oneOf<T extends string>(value: string | null, options: readonly T[], fallback: T): T {
  return value && (options as readonly string[]).includes(value) ? (value as T) : fallback;
}

function bboxOf(geometries: Geometry[]): BBox | null {
  let w = Infinity;
  let s = Infinity;
  let e = -Infinity;
  let n = -Infinity;
  const visit = (c: unknown): void => {
    if (Array.isArray(c) && typeof c[0] === "number") {
      const [x, y] = c as [number, number];
      w = Math.min(w, x);
      e = Math.max(e, x);
      s = Math.min(s, y);
      n = Math.max(n, y);
    } else if (Array.isArray(c)) c.forEach(visit);
  };
  for (const g of geometries) if ("coordinates" in g) visit(g.coordinates);
  return Number.isFinite(w) ? [w, s, e, n] : null;
}

export function InsightsPage() {
  const [params, setParams] = useSearchParams();
  const combo: Combo = {
    service: oneOf<ServiceCode>(params.get("service"), SERVICE_CODES, "maternity"),
    mode: oneOf<TravelMode>(params.get("mode"), TRAVEL_MODES, "motorised"),
    scope: oneOf<EvidenceScope>(params.get("scope"), EVIDENCE_SCOPES, "confirmed"),
  };
  const metric = oneOf<MetricKey>(params.get("metric"), METRICS, "access");
  const stateId = Number(params.get("state")) || undefined;
  const update = (changes: Record<string, string | null>) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        for (const [k, v] of Object.entries(changes)) {
          if (v === null) next.delete(k);
          else next.set(k, v);
        }
        return next;
      },
      { replace: true },
    );

  const [selection, setSelection] = useState<Selection>(null);
  const [showClusters, setShowClusters] = useState(true);
  const [fit, setFit] = useState<BBox | null>(null);

  const states = useStates();
  const boundaries = useDistrictBoundaries();
  const national = useNational(combo);
  const stateAccess = useStateAccess(combo);
  const districts = useDistrictAccess(combo);
  const clusters = useClusters(combo);
  const summary = useInsightsSummary(stateId);
  const coverage = useCoverage();

  const t = thresholdsFor(combo.service);
  const nationalRow = national.data?.find(
    (r) => r.service === combo.service && r.mode === combo.mode && r.scope === combo.scope,
  );
  const stateRow = stateId ? stateAccess.data?.find((r) => r.stateId === stateId) : undefined;
  const stateName = stateId ? states.data?.find((s) => s.id === stateId)?.name : undefined;

  const districtState = useMemo(
    () => new Map(boundaries.data?.features.map((f) => [f.properties.id, f.properties.stateId]) ?? []),
    [boundaries.data],
  );
  const rowsById = useMemo(() => new Map((districts.data ?? []).map((r) => [r.districtId, r])), [districts.data]);
  const scopedRows = useMemo(
    () => (districts.data ?? []).filter((r) => !stateId || districtState.get(r.districtId) === stateId),
    [districts.data, stateId, districtState],
  );
  const clusterProps = useMemo(() => {
    const all = clusters.data?.features ?? [];
    const scoped = stateName ? all.filter((f) => f.properties.states.includes(stateName)) : all;
    return scoped.map((f) => f.properties);
  }, [clusters.data, stateName]);
  const clusterCentroids = useMemo(
    () => new Map((clusters.data?.features ?? []).map((f) => [f.properties.id, f.geometry.coordinates as [number, number]])),
    [clusters.data],
  );

  const selectState = (id: number | undefined) => {
    setSelection(null);
    update({ state: id ? String(id) : null });
    if (!boundaries.data) return;
    const geoms = boundaries.data.features.filter((f) => !id || f.properties.stateId === id).map((f) => f.geometry);
    setFit(id ? bboxOf(geoms) : [68.1, 6.5, 97.4, 37.1]);
  };

  const selectDistrict = (id: number) => {
    setSelection({ kind: "district", id });
    const f = boundaries.data?.features.find((x) => x.properties.id === id);
    if (f) setFit(bboxOf([f.geometry]));
  };

  const selectCluster = (id: number) => {
    setSelection({ kind: "cluster", id });
    const c = clusterCentroids.get(id);
    if (c) setFit([c[0] - 0.6, c[1] - 0.6, c[0] + 0.6, c[1] + 0.6]);
  };

  const describe = (row: DistrictAccessRow | undefined): string => {
    if (!row || row.accessClass === "no_data") return "Not assessed";
    if (metric === "minutes") return `Median ${row.minutesMedian === null ? "not reachable" : formatMinutes(row.minutesMedian)}`;
    const within = shareAt(row, t.limited);
    if (metric === "beyond") return `${formatShare(within === null ? null : 1 - within)} more than ${t.limited} min away`;
    return `${ACCESS_LABELS[row.accessClass]} · ${formatShare(within)} within ${t.limited} min`;
  };

  const selectedDistrict = selection?.kind === "district" ? rowsById.get(selection.id) : undefined;
  const selectedCluster =
    selection?.kind === "cluster" ? clusters.data?.features.find((f) => f.properties.id === selection.id)?.properties : undefined;
  const info = metricInfo(metric, combo.service);
  const serviceText = lowerFirst(serviceLabel(combo.service));

  const mapReady = boundaries.data && districts.data;

  return (
    <div className="page page--wide insights">
      <header className="page-header">
        <p className="eyebrow">Accessibility Insights</p>
        <h1>Where women can and cannot reach care</h1>
        <p>
          Modelled travel time from every populated square kilometre of India to the nearest facility offering each
          service, combined with estimates of how many women live there. Choose a service, then explore by state and
          district.
        </p>
      </header>

      <div className="filter-bar" role="group" aria-label="Filters">
        <div className="field">
          <label htmlFor="f-service">Service</label>
          <select
            id="f-service"
            className="select"
            value={combo.service}
            onChange={(e) => {
              setSelection(null);
              update({ service: e.target.value });
            }}
          >
            {SERVICE_CODES.map((s) => (
              <option key={s} value={s}>
                {serviceLabel(s)}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <span className="field__label" id="f-scope">
            Evidence
          </span>
          <div className="segmented" role="group" aria-labelledby="f-scope">
            {EVIDENCE_SCOPES.map((s) => (
              <button key={s} type="button" aria-pressed={combo.scope === s} onClick={() => update({ scope: s })}>
                {SCOPE_SHORT[s]}
              </button>
            ))}
          </div>
        </div>
        <div className="field">
          <span className="field__label" id="f-mode">
            Travel
          </span>
          <div className="segmented" role="group" aria-labelledby="f-mode">
            {TRAVEL_MODES.map((m) => (
              <button key={m} type="button" aria-pressed={combo.mode === m} onClick={() => update({ mode: m })}>
                {ANALYSIS_MODE_LABELS[m]}
              </button>
            ))}
          </div>
        </div>
        <div className="field">
          <label htmlFor="f-state">Area</label>
          <select
            id="f-state"
            className="select"
            value={stateId ?? ""}
            onChange={(e) => selectState(Number(e.target.value) || undefined)}
          >
            <option value="">All India</option>
            {(states.data ?? []).map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="f-metric">Map shows</label>
          <select
            id="f-metric"
            className="select"
            value={metric}
            onChange={(e) => update({ metric: e.target.value })}
          >
            {METRICS.map((m) => (
              <option key={m} value={m}>
                {metricInfo(m, combo.service).title}
              </option>
            ))}
          </select>
        </div>
        <label className="checkbox filter-bar__toggle">
          <input type="checkbox" checked={showClusters} onChange={(e) => setShowClusters(e.target.checked)} />
          Outline underserved areas
        </label>
      </div>

      {national.isError ? (
        <ErrorState error={national.error} onRetry={() => void national.refetch()} />
      ) : (
        <Headline
          combo={combo}
          national={nationalRow}
          state={stateRow}
          stateName={stateName}
          onIncludeExpected={() => update({ scope: "including_expected" })}
        />
      )}

      <div className="insights__map-grid">
        <div className="insights__map">
          {boundaries.isError || districts.isError ? (
            <ErrorState
              error={boundaries.error ?? districts.error}
              onRetry={() => {
                void boundaries.refetch();
                void districts.refetch();
              }}
            />
          ) : mapReady ? (
            <InsightsMap
              combo={combo}
              metric={metric}
              boundaries={boundaries.data}
              rows={districts.data}
              rowsById={rowsById}
              describe={describe}
              showClusters={showClusters}
              selection={selection}
              fit={fit}
              onSelect={(s) => (s?.kind === "district" ? setSelection(s) : s ? selectCluster(s.id) : setSelection(null))}
            />
          ) : (
            <Loading label="Loading district boundaries…" />
          )}
        </div>
        <aside className="insights__side" aria-label="Details">
          {selectedDistrict ? (
            <DistrictDetail row={selectedDistrict} service={combo.service} onClose={() => setSelection(null)} />
          ) : selectedCluster ? (
            <ClusterDetail cluster={selectedCluster} onClose={() => setSelection(null)} />
          ) : (
            <div className="detail">
              <h3>{info.title}</h3>
              <p className="small">{info.description}</p>
              {nationalRow?.assessable && !stateId && (
                <>
                  <h4 className="detail__subhead">Across India</h4>
                  <ShareMeters
                    rows={[
                      { label: "Within 30 min", value: nationalRow.shareWithin30 },
                      { label: "Within 1 hour", value: nationalRow.shareWithin60 },
                      { label: "Within 2 hours", value: nationalRow.shareWithin120 },
                    ]}
                  />
                </>
              )}
              {stateRow && (
                <>
                  <h4 className="detail__subhead">{stateName}</h4>
                  <ShareMeters
                    rows={[
                      { label: `Within ${t.good} min`, value: stateRow.shareWithinGood },
                      { label: `Within ${t.limited} min`, value: stateRow.shareWithinLimited },
                    ]}
                  />
                </>
              )}
              <p className="small muted">
                Select a district or an outlined area on the map for details. Outlines mark groups of populated land
                where women live more than {t.limited} minutes from {serviceText} (each group has at least 5,000 such
                women within 5 km of its core).
              </p>
            </div>
          )}
        </aside>
      </div>

      <section className="section" aria-labelledby="clusters-title">
        <h2 id="clusters-title">Areas where many women live far from {serviceText}</h2>
        <p className="section__lede">
          Groups of populated land where the modelled travel time is longer than {t.limited} minutes. An area is marked
          as a <strong>likely data gap</strong> when most of these women would be within reach if facilities expected to
          offer the service under national norms really do, or when official counts show that fewer than{" "}
          {Math.round(taxonomy.analysis.clusters.mappingGapCoverage * 100)}% of the relevant public facilities in its state
          are on the map. In both cases the problem may be missing information rather than missing care.
        </p>
        {combo.mode === "walking" ? (
          <Note tone="info">
            <p>
              Underserved areas are only identified for motorised travel. Most women in India live more than an hour&apos;s
              walk from confirmed maternity care, so walking-only areas would cover most of the country and would not
              help to prioritise.
            </p>
          </Note>
        ) : nationalRow && !nationalRow.assessable ? (
          <Note tone="caution">
            <p>Not identified: there is too little confirmed information about this service to separate real gaps from data gaps.</p>
          </Note>
        ) : clusters.isError ? (
          <ErrorState error={clusters.error} onRetry={() => void clusters.refetch()} />
        ) : clusters.data ? (
          <ClusterTable
            clusters={clusterProps}
            scope={combo.scope}
            selectedId={selection?.kind === "cluster" ? selection.id : undefined}
            onSelect={selectCluster}
          />
        ) : (
          <Loading />
        )}
      </section>

      <section className="section grid-2 insights__pair" aria-label="States and data coverage">
        {stateAccess.data ? (
          <StateRankChart
            rows={stateAccess.data}
            limitedMinutes={t.limited}
            selectedStateId={stateId}
            onSelectState={(id) => selectState(id)}
          />
        ) : stateAccess.isError ? (
          <ErrorState error={stateAccess.error} onRetry={() => void stateAccess.refetch()} />
        ) : (
          <Loading />
        )}
        {coverage.data ? <CoveragePanel rows={coverage.data} stateId={stateId} /> : coverage.isError ? <ErrorState error={coverage.error} /> : <Loading />}
      </section>

      <section className="section" aria-labelledby="districts-title">
        <h2 id="districts-title">Districts{stateName ? ` in ${stateName}` : ""}</h2>
        <p className="section__lede">
          Sorted from the lowest share of women within {t.limited} minutes. Facilities in neighbouring districts count,
          because people cross district lines for care.
        </p>
        {districts.data ? (
          <DistrictTable
            rows={scopedRows}
            service={combo.service}
            selectedId={selection?.kind === "district" ? selection.id : undefined}
            onSelect={selectDistrict}
          />
        ) : (
          <Loading />
        )}
      </section>

      <section className="section" aria-labelledby="data-title">
        <h2 id="data-title">What the facility data can and cannot tell us</h2>
        <p className="section__lede">
          Access figures are only as good as the facility data behind them.
          {summary.data &&
            ` Only ${formatShare(summary.data.dataCoverage.shareWithServiceInfo, 1)} of mapped facilities${stateName ? ` in ${stateName}` : ""} have any information about a specific women's health service.`}
        </p>
        {summary.data ? (
          <div className="grid-2">
            <EvidenceBreakdown rows={summary.data.serviceEvidence} totalFacilities={summary.data.totals.facilities} />
            <CategoryChart items={summary.data.byCategory} where={stateName ?? "All India"} />
          </div>
        ) : summary.isError ? (
          <ErrorState error={summary.error} onRetry={() => void summary.refetch()} />
        ) : (
          <Loading />
        )}
      </section>

      <section className="section">
        <Note tone="neutral">
          <p>
            <strong>How to read these figures.</strong> Travel times are modelled from the Malaria Atlas Project 2020
            friction surface, not measured journeys; population figures are WorldPop 2020 estimates. Each facility
            counts as one unit of supply regardless of its size. Thresholds: {t.good} and {t.limited} minutes for{" "}
            {serviceText}. <Link to="/about#methodology">Full methodology and limitations</Link>
          </p>
        </Note>
      </section>
    </div>
  );
}
