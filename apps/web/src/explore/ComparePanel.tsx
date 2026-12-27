import type { EvidenceLevel, FacilitySummary, ServiceCode } from "@careroute/shared";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { api } from "../api/client";
import { EvidenceBadge, TravelMethodBadge } from "../components/Badges";
import { CloseIcon } from "../components/Icons";
import { ErrorState, Loading, Note } from "../components/Notes";
import { categoryLabel, formatKm, formatMinutes, OWNERSHIP_LABELS, serviceLabel } from "../lib/format";

export interface CompareItem {
  facility: Pick<FacilitySummary, "id" | "name" | "category" | "ownership">;
  evidence: EvidenceLevel;
}

interface Props {
  origin: { lat: number; lon: number };
  items: CompareItem[];
  mode: "driving" | "walking";
  service: ServiceCode;
  onRemove: (id: string) => void;
  onClose: () => void;
}

/** Side-by-side travel comparison for up to three facilities, using one routing table request. */
export function ComparePanel({ origin, items, mode, service, onRemove, onClose }: Props) {
  const ids = items.map((i) => i.facility.id);
  const query = useQuery({
    queryKey: ["compare", origin.lat, origin.lon, mode, ids],
    queryFn: ({ signal }) => api.compare({ fromLat: origin.lat, fromLon: origin.lon, facilityIds: ids, mode }, signal),
    enabled: ids.length > 0,
    staleTime: 60_000,
  });

  return (
    <section className="compare card" aria-labelledby="compare-title">
      <header className="compare__head">
        <h2 id="compare-title">Compare facilities</h2>
        <button type="button" className="btn btn--ghost btn--sm" onClick={onClose}>
          <CloseIcon /> Close
        </button>
      </header>
      {query.isPending ? (
        <Loading label="Calculating travel times…" />
      ) : query.isError ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        <>
          {query.data[0]?.message && (
            <Note tone="caution">
              <p>{query.data[0].message}</p>
            </Note>
          )}
          <div className="table-wrap">
            <table className="data-table">
              <caption className="visually-hidden">Comparison of selected facilities</caption>
              <thead>
                <tr>
                  <th scope="col">Facility</th>
                  <th scope="col">{serviceLabel(service)}</th>
                  <th scope="col" className="num">
                    Travel time
                  </th>
                  <th scope="col" className="num">
                    Distance
                  </th>
                  <th scope="col" className="num">
                    Straight line
                  </th>
                  <th scope="col">
                    <span className="visually-hidden">Remove</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => {
                  const r = query.data.find((d) => d.facilityId === item.facility.id);
                  return (
                    <tr key={item.facility.id}>
                      <th scope="row">
                        <Link to={`/facility/${item.facility.id}`}>{item.facility.name}</Link>
                        <div className="small muted">
                          {categoryLabel(item.facility.category)} · {OWNERSHIP_LABELS[item.facility.ownership]}
                        </div>
                      </th>
                      <td>
                        <EvidenceBadge level={item.evidence} compact />
                      </td>
                      <td className="num">
                        {r ? (
                          <>
                            {r.travel.method === "road_route" ? "" : "~"}
                            {formatMinutes(r.travel.durationMin)}
                            <div>
                              <TravelMethodBadge method={r.travel.method} />
                            </div>
                          </>
                        ) : (
                          "–"
                        )}
                      </td>
                      <td className="num">{r ? formatKm(r.travel.distanceKm) : "–"}</td>
                      <td className="num">{r ? formatKm(r.travel.straightLineKm) : "–"}</td>
                      <td>
                        <button
                          type="button"
                          className="btn btn--ghost btn--sm"
                          onClick={() => onRemove(item.facility.id)}
                          aria-label={`Remove ${item.facility.name} from comparison`}
                        >
                          <CloseIcon />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="small muted compare__note">
            {mode === "walking" ? "Walking" : "Driving"} times. Road routes come from OpenStreetMap road data and do not
            include traffic, waiting time or opening hours.
          </p>
        </>
      )}
    </section>
  );
}
