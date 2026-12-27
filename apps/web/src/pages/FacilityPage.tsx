import { SERVICE_CODES, type FacilityDetail, type ServiceEvidence } from "@careroute/shared";
import { useEffect } from "react";
import { Link, useParams } from "react-router";
import { ApiError } from "../api/client";
import { useFacility } from "../api/queries";
import { EvidenceBadge } from "../components/Badges";
import { AlertIcon, ExternalIcon, PhoneIcon } from "../components/Icons";
import { ErrorState, Loading, MedicalDisclaimer, Note } from "../components/Notes";
import { categoryLabel, formatDate, formatShare, OWNERSHIP_LABELS, serviceLabel } from "../lib/format";

const QUALITY_FLAG_TEXT: Record<string, string> = {
  no_contact_or_address: "No phone number or address is recorded for this facility.",
  merged_duplicate_records: "Several source records describing this facility were merged into one.",
  imported_position_approximate:
    "The record comes from a bulk import of government data into OpenStreetMap; its map position may be approximate.",
  address_district_mismatch: "The district in the address differs from the district where the map point falls.",
  shared_coordinates: "Another facility is mapped at exactly the same point, so the position may be approximate.",
  interstate_disputed_area: "The map point is not inside any state boundary in the official boundary data.",
  level_from_state_name:
    "Its facility level comes from the state's own name for it. Maharashtra calls its Community Health Centres rural " +
    "hospitals, and West Bengal calls them rural hospitals or block primary health centres (CAG audit reports, 2024).",
};

const VERIFICATION_TEXT: Record<string, string> = {
  laqshya_labour_room: "LaQshya: labour room",
  laqshya_maternity_ot: "LaQshya: maternity operation theatre",
};

/** OpenStreetMap record ids are stored as n123 / w123 / r123. */
function osmLink(recordId: string): { url: string; editUrl: string; label: string } | null {
  const m = /^([nwr])(\d+)$/.exec(recordId);
  if (!m) return null;
  const type = { n: "node", w: "way", r: "relation" }[m[1] as "n" | "w" | "r"];
  return {
    url: `https://www.openstreetmap.org/${type}/${m[2]}`,
    editUrl: `https://www.openstreetmap.org/edit?${type}=${m[2]}`,
    label: `${type} ${m[2]}`,
  };
}

function safeWebsite(url: string | null): string | null {
  if (!url) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`);
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}

function ServiceRow({ code, evidence }: { code: (typeof SERVICE_CODES)[number]; evidence?: ServiceEvidence }) {
  const level = evidence?.level ?? "unknown";
  return (
    <tr>
      <th scope="row">{serviceLabel(code)}</th>
      <td>
        <EvidenceBadge level={level} />
        {evidence?.reportedUnavailable && (
          <p className="small state--error service-negative">
            <AlertIcon /> A source reports this service is <strong>not</strong> available here.
          </p>
        )}
      </td>
      <td>
        {evidence && evidence.claims.length > 0 ? (
          <ul className="claims">
            {evidence.claims.map((c, i) => (
              <li key={i}>
                <span className="claims__detail">{c.detail}</span>
                <span className="claims__source small muted">
                  {c.source}
                  {c.sourceDate ? ` · ${formatDate(c.sourceDate)}` : ""}
                  {c.validUntil ? ` · valid until ${formatDate(c.validUntil)}` : ""}
                  {!c.available ? " · reports the service as unavailable" : ""}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <span className="small muted">No source mentions this service here. That does not mean it is unavailable.</span>
        )}
      </td>
    </tr>
  );
}

function Detail({ f }: { f: FacilityDetail }) {
  const website = safeWebsite(f.website);
  const byService = new Map(f.serviceEvidence.map((e) => [e.service, e]));
  const osm = f.sources.map((s) => (s.code === "osm" ? osmLink(s.recordId) : null)).find(Boolean) ?? null;
  const directions = `https://www.openstreetmap.org/directions?to=${f.lat.toFixed(5)}%2C${f.lon.toFixed(5)}`;

  return (
    <div className="page facility">
      <nav aria-label="Breadcrumb" className="breadcrumb small">
        <Link to="/explore">Explore healthcare</Link> <span aria-hidden="true">/</span> <span>{f.name}</span>
      </nav>
      <header className="page-header facility__header">
        <p className="eyebrow">{categoryLabel(f.category)}</p>
        <h1>{f.name}</h1>
        <p>
          {OWNERSHIP_LABELS[f.ownership]}
          {f.district || f.state ? ` · ${placeLine(f.locality, f.district, f.state)}` : ""}
        </p>
      </header>

      <div className="facility__notes">
        {f.eligibilityNote && (
          <Note tone="caution">
            <p>
              <strong>Who can use this facility:</strong> {f.eligibilityNote}
            </p>
          </Note>
        )}
        {f.systemOfMedicine === "ayush" && (
          <Note tone="info">
            <p>
              This facility provides AYUSH (traditional) systems of medicine. It is shown for completeness but is not
              counted in CareRoute&apos;s recommendations or accessibility analysis.
            </p>
          </Note>
        )}
      </div>

      <div className="facility__grid">
        <section className="facility__main" aria-labelledby="services-title">
          <h2 id="services-title">Services and evidence</h2>
          <p className="section__lede">
            How confident we can be that each service is offered here, and where that information comes from.
          </p>
          <div className="table-wrap">
            <table className="data-table services-table">
              <thead>
                <tr>
                  <th scope="col">Service</th>
                  <th scope="col">Evidence</th>
                  <th scope="col">What the sources say</th>
                </tr>
              </thead>
              <tbody>
                {SERVICE_CODES.map((code) => (
                  <ServiceRow key={code} code={code} evidence={byService.get(code)} />
                ))}
              </tbody>
            </table>
          </div>

          <section className="section" aria-labelledby="verification-title">
            <h2 id="verification-title">Certifications</h2>
            {f.verifications.length === 0 ? (
              <p className="muted">
                No certification record is linked to this facility. CareRoute currently links national LaQshya
                (labour room and maternity theatre) certifications only.
              </p>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th scope="col">Certification</th>
                      <th scope="col">Status</th>
                      <th scope="col">Certified on</th>
                      <th scope="col">Valid until</th>
                    </tr>
                  </thead>
                  <tbody>
                    {f.verifications.map((v, i) => (
                      <tr key={i}>
                        <th scope="row">{VERIFICATION_TEXT[v.type] ?? v.type}</th>
                        <td>
                          {v.status.replace(/_/g, " ")}
                          {!v.current && <span className="badge badge--estimate verification-expired">Not current</span>}
                        </td>
                        <td className="tabular">{formatDate(v.certifiedOn)}</td>
                        <td className="tabular">{formatDate(v.validUntil)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </section>

        <aside className="facility__side">
          <section className="card" aria-labelledby="contact-title">
            <h2 id="contact-title" className="card__title">
              Contact and location
            </h2>
            <dl className="facts">
              <dt>Address</dt>
              <dd>{[f.address, f.locality, f.pincode].filter(Boolean).join(", ") || "Not recorded"}</dd>
              <dt>Phone</dt>
              <dd>
                {f.phone ? (
                  <a href={`tel:${f.phone.replace(/[^\d+]/g, "")}`}>
                    <PhoneIcon /> {f.phone}
                  </a>
                ) : (
                  "Not recorded"
                )}
              </dd>
              {f.email && (
                <>
                  <dt>Email</dt>
                  <dd>{f.email}</dd>
                </>
              )}
              <dt>Website</dt>
              <dd>
                {website ? (
                  <a href={website} target="_blank" rel="noopener noreferrer nofollow">
                    {new URL(website).hostname} <ExternalIcon />
                  </a>
                ) : (
                  "Not recorded"
                )}
              </dd>
              <dt>Opening hours</dt>
              <dd>{f.openingHours ?? "Not recorded"}</dd>
            </dl>
            <p className="small muted card__footer">
              Contact details and hours come from OpenStreetMap and may be out of date. Please check before you travel.
            </p>
            <p>
              <a className="btn btn--sm" href={directions} target="_blank" rel="noopener noreferrer">
                Directions on OpenStreetMap <ExternalIcon />
              </a>
            </p>
          </section>

          <section className="card" aria-labelledby="provenance-title">
            <h2 id="provenance-title" className="card__title">
              Where this information comes from
            </h2>
            <ul className="provenance">
              {f.sources.map((s) => {
                const link = s.code === "osm" ? osmLink(s.recordId) : null;
                return (
                  <li key={`${s.code}-${s.recordId}`}>
                    <strong>{s.name}</strong>
                    <span className="small muted">
                      Record{" "}
                      {link ? (
                        <a href={link.url} target="_blank" rel="noopener noreferrer">
                          {link.label}
                        </a>
                      ) : (
                        s.recordId
                      )}
                      {s.recordUpdatedAt ? ` · last edited ${formatDate(s.recordUpdatedAt)}` : ""}
                    </span>
                    <span className="small muted">
                      {s.attribution} · {s.licence}
                    </span>
                  </li>
                );
              })}
            </ul>
            <dl className="facts">
              <dt>Loaded into CareRoute</dt>
              <dd>{formatDate(f.loadedAt)}</dd>
              <dt>Position accuracy</dt>
              <dd>{f.coordPrecisionM ? `about ${f.coordPrecisionM} m` : "unknown"}</dd>
              <dt>Record completeness</dt>
              <dd>
                {formatShare(f.completeness)}
                <span className="small muted">
                  {" "}
                  of 7 useful details recorded (address, PIN code, phone, website or email, opening hours, ownership,
                  a specific service)
                </span>
              </dd>
            </dl>
            {f.qualityFlags.length > 0 && (
              <ul className="quality-flags small">
                {f.qualityFlags.map((q) => (
                  <li key={q}>{QUALITY_FLAG_TEXT[q] ?? q.replace(/_/g, " ")}</li>
                ))}
              </ul>
            )}
          </section>

          <section className="card card--flat" aria-labelledby="fix-title">
            <h2 id="fix-title" className="card__title">
              Something wrong or missing?
            </h2>
            <p className="small">
              Facility details come from OpenStreetMap, which anyone can improve. Corrections made there reach CareRoute
              at the next data refresh.
            </p>
            {osm ? (
              <a className="btn btn--sm" href={osm.editUrl} target="_blank" rel="noopener noreferrer">
                Edit on OpenStreetMap <ExternalIcon />
              </a>
            ) : (
              <a
                className="btn btn--sm"
                href={`https://www.openstreetmap.org/note/new#map=18/${f.lat.toFixed(5)}/${f.lon.toFixed(5)}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                Leave a note on OpenStreetMap <ExternalIcon />
              </a>
            )}
          </section>
        </aside>
      </div>

      <div className="section">
        <MedicalDisclaimer />
      </div>
    </div>
  );
}

/** Locality, district and state, without repeating a name (a town often shares its district's name). */
function placeLine(...parts: (string | null | undefined)[]): string {
  const out: string[] = [];
  for (const p of parts) {
    if (p && !out.some((o) => o.toLowerCase() === p.toLowerCase())) out.push(p);
  }
  return out.join(", ");
}

export function FacilityPage() {
  const { id } = useParams();
  const facility = useFacility(id);
  const name = facility.data?.name;
  useEffect(() => {
    document.title = name ? `${name} · CareRoute` : "Facility · CareRoute";
  }, [name]);
  if (facility.isPending) return <Loading label="Loading facility…" />;
  if (facility.isError) {
    if (facility.error instanceof ApiError && facility.error.status === 404) {
      return (
        <div className="page page--narrow">
          <h1>Facility not found</h1>
          <p className="muted">
            This facility is not in the current data. It may have been merged with a duplicate record or removed at the
            last refresh.
          </p>
          <Link to="/explore">Search for facilities</Link>
        </div>
      );
    }
    return <ErrorState error={facility.error} onRetry={() => void facility.refetch()} />;
  }
  return <Detail f={facility.data} />;
}
