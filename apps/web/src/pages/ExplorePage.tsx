import {
  CATEGORY_CODES,
  SERVICE_CODES,
  evidenceRank,
  type CategoryCode,
  type EvidenceLevel,
  type FacilitySummary,
  type Place,
  type RouteResponse,
  type ServiceCode,
} from "@careroute/shared";
import { useQuery } from "@tanstack/react-query";
import type { LineString } from "geojson";
import { useCallback, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { api, ApiError } from "../api/client";
import { useFacilities } from "../api/queries";
import { EvidenceBadge } from "../components/Badges";
import { EmergencyCallCard } from "../components/Emergency";
import { CloseIcon, LocateIcon } from "../components/Icons";
import { ErrorState, Loading, MedicalDisclaimer, Note } from "../components/Notes";
import { ComparePanel, type CompareItem } from "../explore/ComparePanel";
import {
  FacilityLayer,
  FitTo,
  NumberedMarkers,
  OriginMarker,
  RouteLine,
  type TileFacility,
} from "../explore/ExploreLayers";
import { LocationConsent } from "../explore/LocationConsent";
import { PlaceSearch } from "../explore/PlaceSearch";
import { MAX_COMPARE, RecommendationList } from "../explore/Recommendations";
import { useGeolocation } from "../explore/useGeolocation";
import { EVIDENCE_COLORS } from "../lib/colors";
import { categoryLabel, evidenceLabel, MODE_LABELS, OWNERSHIP_LABELS, serviceLabel } from "../lib/format";
import { BaseMap } from "../map/BaseMap";

type Mode = "driving" | "walking";
type MinEvidence = "verified" | "reported" | "expected" | undefined;

interface Origin {
  lat: number;
  lon: number;
  label: string;
  accuracyM?: number;
}

interface RouteState {
  loading: boolean;
  data?: RouteResponse;
  error?: string;
}

const BROWSE_MIN_ZOOM = 11;

const isService = (v: string | null): v is ServiceCode => !!v && (SERVICE_CODES as readonly string[]).includes(v);

function EvidenceLegend() {
  const levels: EvidenceLevel[] = ["verified", "reported", "expected", "unknown"];
  return (
    <div className="map-legend">
      <h3>Evidence for the chosen service</h3>
      <ul>
        {levels.map((l) => (
          <li key={l}>
            <span className="swatch swatch--dot" style={{ background: EVIDENCE_COLORS[l] }} />
            {evidenceLabel(l)}
          </li>
        ))}
      </ul>
      <p className="map-legend__note">Grouped circles show the strongest evidence in the group.</p>
    </div>
  );
}

function BrowseList({
  items,
  service,
  more,
  onSelect,
}: {
  items: FacilitySummary[];
  service: ServiceCode;
  more: boolean;
  onSelect: (f: FacilitySummary) => void;
}) {
  const sorted = [...items].sort(
    (a, b) =>
      evidenceRank(b.services[service] ?? "unknown") - evidenceRank(a.services[service] ?? "unknown") ||
      a.name.localeCompare(b.name),
  );
  return (
    <section aria-labelledby="browse-title">
      <h2 id="browse-title" className="recs__title">
        Facilities in this area
      </h2>
      {sorted.length === 0 ? (
        <p className="muted small">No facilities match these filters in the current view.</p>
      ) : (
        <ul className="browse-list">
          {sorted.map((f) => (
            <li key={f.id}>
              <button type="button" className="browse-item" onClick={() => onSelect(f)}>
                <span className="browse-item__name">{f.name}</span>
                <span className="browse-item__meta">
                  {categoryLabel(f.category)}
                  {f.district ? ` · ${f.district}` : ""}
                </span>
                <EvidenceBadge level={f.services[service] ?? "unknown"} compact />
              </button>
            </li>
          ))}
        </ul>
      )}
      {more && <p className="small muted">Showing the first {items.length}. Zoom in to see the rest.</p>}
    </section>
  );
}

function SelectedCard({
  facility,
  service,
  canCompare,
  compared,
  compareFull,
  onToggleCompare,
  onClose,
}: {
  facility: TileFacility;
  service: ServiceCode;
  canCompare: boolean;
  compared: boolean;
  compareFull: boolean;
  onToggleCompare: () => void;
  onClose: () => void;
}) {
  return (
    <section className="selected card" aria-labelledby="selected-title">
      <header className="selected__head">
        <div>
          <h2 id="selected-title" className="selected__title">
            {facility.name}
          </h2>
          <p className="small muted">
            {categoryLabel(facility.category)} · {OWNERSHIP_LABELS[facility.ownership]}
          </p>
        </div>
        <button type="button" className="btn btn--ghost btn--sm" onClick={onClose} aria-label="Close facility details">
          <CloseIcon />
        </button>
      </header>
      <p className="small">
        {serviceLabel(service)}: <EvidenceBadge level={facility.evidence} />
      </p>
      <div className="selected__actions">
        <Link className="btn btn--primary btn--sm" to={`/facility/${facility.id}`}>
          Details and sources
        </Link>
        {canCompare && (
          <button
            type="button"
            className="btn btn--sm"
            aria-pressed={compared}
            disabled={!compared && compareFull}
            onClick={onToggleCompare}
          >
            {compared ? "In comparison" : "Add to comparison"}
          </button>
        )}
      </div>
    </section>
  );
}

export function ExplorePage() {
  const [params, setParams] = useSearchParams();
  const serviceParam = params.get("service");
  const service: ServiceCode = isService(serviceParam) ? serviceParam : "maternity";
  const mode: Mode = params.get("mode") === "walking" ? "walking" : "driving";
  const setParam = (key: string, value: string) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        next.set(key, value);
        return next;
      },
      { replace: true },
    );

  const [categories, setCategories] = useState<CategoryCode[]>([]);
  const [minEvidence, setMinEvidence] = useState<MinEvidence>(undefined);
  const [origin, setOrigin] = useState<Origin | null>(null);
  const [consentOpen, setConsentOpen] = useState(false);
  const geo = useGeolocation();
  const [selected, setSelected] = useState<TileFacility | null>(null);
  const [compare, setCompare] = useState<CompareItem[]>([]);
  const [compareOpen, setCompareOpen] = useState(false);
  const [routes, setRoutes] = useState<Record<string, RouteState>>({});
  const [routeLine, setRouteLine] = useState<LineString | null>(null);
  const [view, setView] = useState<{ bbox: [number, number, number, number]; zoom: number } | null>(null);
  const [focusPoints, setFocusPoints] = useState<{ lat: number; lon: number }[]>([]);

  const resetResults = () => {
    setRoutes({});
    setRouteLine(null);
    setCompare([]);
    setCompareOpen(false);
  };

  const recs = useQuery({
    queryKey: ["recommendations", origin?.lat, origin?.lon, service, mode],
    queryFn: ({ signal }) => api.recommendations({ lat: origin!.lat, lon: origin!.lon, service, mode }, signal),
    enabled: origin !== null,
    staleTime: 5 * 60_000,
  });

  const browseEnabled = !origin && !!view && view.zoom >= BROWSE_MIN_ZOOM;
  const browse = useFacilities(
    { bbox: view?.bbox, service, minEvidence, category: categories, limit: 60 },
    browseEnabled,
  );

  const recommendedPoints = useMemo(
    () =>
      (recs.data?.recommended ?? []).map((r, i) => ({
        id: r.facility.id,
        label: String(i + 1),
        name: r.facility.name,
        lat: r.facility.lat,
        lon: r.facility.lon,
      })),
    [recs.data],
  );

  const fitPoints = useMemo(() => {
    if (origin && recs.data) return [origin, ...recommendedPoints];
    return focusPoints;
  }, [origin, recs.data, recommendedPoints, focusPoints]);

  const setStart = (o: Origin) => {
    resetResults();
    setSelected(null);
    setOrigin(o);
    setFocusPoints([o]);
  };

  const onConfirmLocation = async () => {
    const pos = await geo.locate();
    if (pos) {
      setConsentOpen(false);
      setStart({ lat: pos.lat, lon: pos.lon, label: "Your current location", accuracyM: pos.accuracyM });
    }
  };

  const onSelectPlace = (p: Place) =>
    setStart({ lat: p.lat, lon: p.lon, label: [p.name, p.district, p.state].filter(Boolean).join(", ") });

  const selectFacility = useCallback(
    (f: FacilitySummary | TileFacility) => {
      const evidence = "evidence" in f ? f.evidence : (f.services[service] ?? "unknown");
      setSelected({ id: f.id, name: f.name, category: f.category, ownership: f.ownership, evidence, lat: f.lat, lon: f.lon });
      if (!("evidence" in f)) setFocusPoints([{ lat: f.lat, lon: f.lon }]);
    },
    [service],
  );

  const toggleCompare = (item: CompareItem) =>
    setCompare((items) =>
      items.some((i) => i.facility.id === item.facility.id)
        ? items.filter((i) => i.facility.id !== item.facility.id)
        : items.length >= MAX_COMPARE
          ? items
          : [...items, item],
    );

  const toggleCompareById = (id: string) => {
    const rec = [...(recs.data?.recommended ?? []), ...(recs.data?.others ?? [])].find((r) => r.facility.id === id);
    if (rec) toggleCompare({ facility: rec.facility, evidence: rec.evidenceLevel });
  };

  const showRoute = async (facilityId: string) => {
    if (!origin) return;
    setRoutes((r) => ({ ...r, [facilityId]: { loading: true } }));
    try {
      const data = await api.route({ fromLat: origin.lat, fromLon: origin.lon, facilityId, mode });
      setRoutes((r) => ({ ...r, [facilityId]: { loading: false, data } }));
      setRouteLine(data.geometry);
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "The route could not be calculated. Please try again.";
      setRoutes((r) => ({ ...r, [facilityId]: { loading: false, error: message } }));
    }
  };

  const focusCard = (id: string) => {
    const el = document.getElementById(`rec-${id}`);
    el?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    el?.focus({ preventScroll: true });
  };

  return (
    <div className="explore">
      <div className="explore__panel">
        <div className="explore__controls">
          <h1 className="explore__title">Find healthcare</h1>
          <div className="explore__row">
            <div className="field">
              <label htmlFor="service">Service</label>
              <select
                id="service"
                className="select"
                value={service}
                onChange={(e) => {
                  resetResults();
                  setSelected(null);
                  setParam("service", e.target.value);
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
              <span className="field__label" id="mode-label">
                Travel
              </span>
              <div className="segmented" role="group" aria-labelledby="mode-label">
                {(["driving", "walking"] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={mode === m}
                    onClick={() => {
                      resetResults();
                      setParam("mode", m);
                    }}
                  >
                    {m === "driving" ? "Vehicle" : "Walking"}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {service === "emergency" && !recs.data && <EmergencyCallCard />}

          <PlaceSearch onSelectPlace={onSelectPlace} onSelectFacility={selectFacility} />
          <div className="explore__locate">
            {origin ? (
              <p className="origin-chip">
                <LocateIcon aria-hidden="true" />
                <span>
                  Starting from <strong>{origin.label}</strong>
                  {origin.accuracyM ? (
                    <span className="muted"> (accurate to about {Math.round(origin.accuracyM)} m)</span>
                  ) : null}
                </span>
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  onClick={() => {
                    setOrigin(null);
                    resetResults();
                    geo.reset();
                  }}
                >
                  Clear
                </button>
              </p>
            ) : (
              <button type="button" className="btn" onClick={() => setConsentOpen(true)}>
                <LocateIcon /> Use my current location
              </button>
            )}
          </div>
          {consentOpen && !origin && (
            <LocationConsent
              busy={geo.state.status === "locating"}
              error={geo.state.status === "error" ? geo.state.message : null}
              onConfirm={() => void onConfirmLocation()}
              onCancel={() => {
                setConsentOpen(false);
                geo.reset();
              }}
            />
          )}

          <details className="filters">
            <summary>
              Map filters
              {categories.length || minEvidence ? ` (${categories.length + (minEvidence ? 1 : 0)} active)` : ""}
            </summary>
            <div className="field">
              <label htmlFor="min-evidence">Show facilities with</label>
              <select
                id="min-evidence"
                className="select"
                value={minEvidence ?? ""}
                onChange={(e) => setMinEvidence((e.target.value || undefined) as MinEvidence)}
              >
                <option value="">Any information (including none)</option>
                <option value="expected">At least expected under national norms</option>
                <option value="reported">At least reported by a source</option>
                <option value="verified">Verified only</option>
              </select>
            </div>
            <fieldset className="filters__categories">
              <legend className="field__label">Facility types</legend>
              {CATEGORY_CODES.map((c) => (
                <label key={c} className="checkbox">
                  <input
                    type="checkbox"
                    checked={categories.includes(c)}
                    onChange={() =>
                      setCategories((cs) => (cs.includes(c) ? cs.filter((x) => x !== c) : [...cs, c]))
                    }
                  />
                  {categoryLabel(c)}
                </label>
              ))}
              {categories.length > 0 && (
                <button type="button" className="btn btn--ghost btn--sm" onClick={() => setCategories([])}>
                  Show all types
                </button>
              )}
            </fieldset>
            <p className="small muted">Filters change the map and the area list. Recommendations always consider every type.</p>
          </details>
        </div>

        <div className="explore__results">
          {selected && (
            <SelectedCard
              facility={selected}
              service={service}
              canCompare={!!origin}
              compared={compare.some((c) => c.facility.id === selected.id)}
              compareFull={compare.length >= MAX_COMPARE}
              onToggleCompare={() => toggleCompare({ facility: selected, evidence: selected.evidence })}
              onClose={() => setSelected(null)}
            />
          )}

          {compare.length > 0 && origin && !compareOpen && (
            <div className="compare-bar">
              <span>
                {compare.length} selected for comparison (up to {MAX_COMPARE})
              </span>
              <button type="button" className="btn btn--primary btn--sm" onClick={() => setCompareOpen(true)}>
                Compare
              </button>
            </div>
          )}
          {compareOpen && origin && compare.length > 0 && (
            <ComparePanel
              origin={origin}
              items={compare}
              mode={mode}
              service={service}
              onRemove={(id) => setCompare((items) => items.filter((i) => i.facility.id !== id))}
              onClose={() => setCompareOpen(false)}
            />
          )}

          {origin ? (
            recs.isPending ? (
              <Loading label={`Finding ${serviceLabel(service).toLowerCase()} near you…`} />
            ) : recs.isError ? (
              <ErrorState error={recs.error} onRetry={() => void recs.refetch()} />
            ) : (
              <RecommendationList
                response={recs.data}
                compareIds={compare.map((c) => c.facility.id)}
                routes={routes}
                onToggleCompare={toggleCompareById}
                onShowRoute={(id) => void showRoute(id)}
              />
            )
          ) : browseEnabled ? (
            browse.isError ? (
              <ErrorState error={browse.error} onRetry={() => void browse.refetch()} />
            ) : browse.data ? (
              <BrowseList
                items={browse.data.items}
                service={service}
                more={browse.data.nextCursor !== null}
                onSelect={selectFacility}
              />
            ) : (
              <Loading label="Loading facilities in view…" />
            )
          ) : (
            <Note tone="info">
              <p>
                Search for a place or use your location to see options for {serviceLabel(service).toLowerCase()} with
                travel times. You can also zoom in on the map to list facilities in an area.
              </p>
            </Note>
          )}

          <div className="explore__disclaimer">
            <MedicalDisclaimer />
            <p className="small muted">
              {MODE_LABELS[mode]}. Travel times use road routes where available and straight-line estimates otherwise.{" "}
              <Link to="/about#methodology">How options are chosen</Link>
            </p>
          </div>
        </div>
      </div>

      <div className="explore__map">
        <BaseMap label="Map of health facilities" overlay={<EvidenceLegend />}>
          <FacilityLayer
            filters={{ service, categories, minEvidence }}
            selectedId={selected?.id ?? null}
            onSelect={selectFacility}
            onView={setView}
          />
          <RouteLine geometry={routeLine} />
          {origin && <OriginMarker lat={origin.lat} lon={origin.lon} />}
          {recommendedPoints.length > 0 && <NumberedMarkers points={recommendedPoints} onClick={focusCard} />}
          <FitTo points={fitPoints} />
        </BaseMap>
      </div>
    </div>
  );
}
