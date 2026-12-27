import type { Reason, Recommendation, RecommendationResponse, RouteResponse, ServiceCode } from "@careroute/shared";
import { Link } from "react-router";
import { EvidenceBadge, TravelMethodBadge } from "../components/Badges";
import { EmergencyCallCard } from "../components/Emergency";
import { AlertIcon, CheckIcon, ClockIcon, InfoIcon, MinusCircleIcon, RouteIcon } from "../components/Icons";
import { Note } from "../components/Notes";
import { categoryLabel, formatKm, formatMinutes, lowerFirst, OWNERSHIP_LABELS, serviceLabel } from "../lib/format";

export const MAX_COMPARE = 3;

const REASON_ICON: Record<Reason["type"], typeof InfoIcon> = {
  service_evidence: CheckIcon,
  travel: ClockIcon,
  tradeoff: RouteIcon,
  missing_information: MinusCircleIcon,
  eligibility: AlertIcon,
  limitation: InfoIcon,
};

function TravelSummary({ travel }: { travel: Recommendation["travel"] }) {
  const road = travel.method === "road_route";
  return (
    <p className="rec-card__travel">
      <span className="rec-card__time">
        <ClockIcon /> {road ? "" : "about "}
        {formatMinutes(travel.durationMin)}
      </span>
      <TravelMethodBadge method={travel.method} />
      <span className="muted">
        {road ? `${formatKm(travel.distanceKm)} by road` : `~${formatKm(travel.distanceKm)} estimated`} ·{" "}
        {formatKm(travel.straightLineKm)} straight line
      </span>
    </p>
  );
}

interface CardProps {
  rec: Recommendation;
  index: number;
  service: ServiceCode;
  compared: boolean;
  compareDisabled: boolean;
  route?: { loading: boolean; data?: RouteResponse; error?: string };
  onToggleCompare: (id: string) => void;
  onShowRoute: (id: string) => void;
}

export function RecommendationCard({ rec, index, service, compared, compareDisabled, route, onToggleCompare, onShowRoute }: CardProps) {
  const f = rec.facility;
  return (
    <li id={`rec-${f.id}`} className={`rec-card${rec.recommended ? " rec-card--frontier" : ""}`} tabIndex={-1}>
      <div className="rec-card__head">
        {rec.recommended && (
          <span className="rec-card__num" aria-hidden="true">
            {index + 1}
          </span>
        )}
        <div className="rec-card__title">
          <h3>
            <Link to={`/facility/${f.id}`}>{f.name}</Link>
          </h3>
          <p className="rec-card__meta">
            {categoryLabel(f.category)} · {OWNERSHIP_LABELS[f.ownership]}
            {f.district ? ` · ${f.district}` : ""}
          </p>
        </div>
      </div>
      <div className="rec-card__evidence">
        <span className="small muted">{serviceLabel(service)}:</span> <EvidenceBadge level={rec.evidenceLevel} />
      </div>
      <TravelSummary travel={rec.travel} />
      <ul className="reasons">
        {rec.reasons.map((r, i) => {
          const Icon = REASON_ICON[r.type];
          return (
            <li key={i} className={`reasons__item reasons__item--${r.type}`}>
              <Icon className="reasons__icon" />
              <span>{r.text}</span>
            </li>
          );
        })}
      </ul>
      {route?.data && (
        <div className="rec-card__route" role="status">
          {route.data.travel.method === "road_route" ? (
            <p>
              Route shown on the map: <strong>{formatMinutes(route.data.travel.durationMin)}</strong>,{" "}
              {formatKm(route.data.travel.distanceKm)} by road.
            </p>
          ) : (
            <p>{route.data.message ?? "No road route is available; the figures above are estimates."}</p>
          )}
        </div>
      )}
      {route?.error && (
        <p className="rec-card__route state--error" role="alert">
          {route.error}
        </p>
      )}
      <div className="rec-card__actions">
        <button type="button" className="btn btn--sm" onClick={() => onShowRoute(f.id)} disabled={route?.loading}>
          {route?.loading ? <span className="spinner" aria-hidden="true" /> : <RouteIcon />} Show route
        </button>
        <label className="checkbox">
          <input
            type="checkbox"
            checked={compared}
            disabled={!compared && compareDisabled}
            onChange={() => onToggleCompare(f.id)}
          />
          Compare
        </label>
        <Link className="btn btn--ghost btn--sm" to={`/facility/${f.id}`}>
          Details and sources
        </Link>
      </div>
    </li>
  );
}

interface ListProps {
  response: RecommendationResponse;
  compareIds: string[];
  routes: Record<string, { loading: boolean; data?: RouteResponse; error?: string }>;
  onToggleCompare: (id: string) => void;
  onShowRoute: (id: string) => void;
}

export function RecommendationList({ response, compareIds, routes, onToggleCompare, onShowRoute }: ListProps) {
  const service = response.service;
  const card = (rec: Recommendation, i: number) => (
    <RecommendationCard
      key={rec.facility.id}
      rec={rec}
      index={i}
      service={service}
      compared={compareIds.includes(rec.facility.id)}
      compareDisabled={compareIds.length >= MAX_COMPARE}
      route={routes[rec.facility.id]}
      onToggleCompare={onToggleCompare}
      onShowRoute={onShowRoute}
    />
  );
  const total = response.recommended.length + response.others.length;
  const anyRoad = [...response.recommended, ...response.others].some((r) => r.travel.method === "road_route");

  return (
    <div className="recs">
      {response.emergency && <EmergencyCallCard />}
      {!response.routing.available && response.routing.message && (
        <Note tone="caution" role="status">
          <p>{response.routing.message}</p>
        </Note>
      )}
      {total === 0 ? (
        <Note tone="info">
          <p>
            No facility with any information about {lowerFirst(serviceLabel(service))} was found within 150 km. This
            does not mean none exists: the data may be incomplete here. A local health worker (ASHA or ANM) or the
            nearest Primary Health Centre can usually tell you where this service is offered.
          </p>
        </Note>
      ) : (
        <>
          <section aria-labelledby="recs-title">
            <h2 id="recs-title" className="recs__title">
              Options to consider
            </h2>
            <p className="small muted">
              Each option is the quickest one found at its level of evidence for {lowerFirst(serviceLabel(service))}.
              None is ranked &ldquo;best&rdquo;: a closer facility may have weaker confirmation that it offers this
              service.
            </p>
            <ol className="rec-list">{response.recommended.map(card)}</ol>
            {anyRoad && (
              <p className="small muted">
                Road times come from OpenStreetMap routing and assume free-flowing traffic. Allow extra time in towns,
                at busy hours and on poor roads.
              </p>
            )}
          </section>
          {response.others.length > 0 && (
            <details className="recs__others">
              <summary>
                Other facilities nearby ({response.others.length})
              </summary>
              <p className="small muted">
                These are slower than an option above with the same or stronger evidence, or are open only to some
                patients.
              </p>
              <ul className="rec-list">{response.others.map(card)}</ul>
            </details>
          )}
        </>
      )}
      {response.notes.length > 0 && (
        <ul className="recs__notes small muted">
          {response.notes.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
