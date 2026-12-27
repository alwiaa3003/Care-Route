import { EVIDENCE_LEVELS, SERVICE_CODES, thresholdsFor, type NationalAccessRow } from "@careroute/shared";
import { Link } from "react-router";
import { useMeta, useNational } from "../api/queries";
import { EvidenceBadge } from "../components/Badges";
import { MedicalDisclaimer } from "../components/Notes";
import { formatCount, formatShare, serviceLabel } from "../lib/format";

function HeadlineFigure({ rows }: { rows: NationalAccessRow[] }) {
  const confirmed = rows.find((r) => r.scope === "confirmed");
  const expected = rows.find((r) => r.scope === "including_expected");
  if (!confirmed?.assessable || confirmed.shareWithin60 === null) return null;
  return (
    <div className="home-figure">
      <p className="eyebrow">From the current data</p>
      <p className="home-figure__value">{formatShare(confirmed.shareWithin60)}</p>
      <p className="home-figure__text">
        of women aged 15–49 live within an hour&apos;s modelled motorised travel of a facility where maternity care is{" "}
        <strong>confirmed</strong> by a source.
        {expected?.shareWithin60 != null && (
          <>
            {" "}
            Counting public facilities that national norms <em>expect</em> to offer it, the figure rises to{" "}
            <strong>{formatShare(expected.shareWithin60)}</strong>. Part of the difference may be missing information
            rather than missing care.
          </>
        )}
      </p>
      <p className="small muted">
        Travel time modelled from the Malaria Atlas Project friction surface; population from WorldPop 2020.{" "}
        <Link to="/about#methodology">How this is calculated</Link>
      </p>
    </div>
  );
}

export function HomePage() {
  const meta = useMeta();
  const national = useNational({ service: "maternity", mode: "motorised" });

  return (
    <div className="home">
      <section className="home-hero">
        <div className="home-hero__inner">
          <div>
            <p className="eyebrow">Women&apos;s healthcare in India</p>
            <h1 className="home-hero__title">Find care near you, and see where it is missing.</h1>
            <p className="home-hero__lede">
              CareRoute maps maternity, gynaecology, screening, diagnostic and emergency services, and tells you how
              strong the evidence is for each one. No guesswork presented as fact.
            </p>
            <div className="home-hero__actions">
              <Link className="btn btn--primary btn--lg" to="/explore">
                Find healthcare
              </Link>
              <Link className="btn btn--lg" to="/insights">
                Explore access gaps
              </Link>
            </div>
          </div>
          <div className="home-hero__aside">
            {national.data ? (
              <HeadlineFigure rows={national.data} />
            ) : (
              <div className="home-figure home-figure--loading" aria-hidden="true" />
            )}
          </div>
        </div>
      </section>

      <div className="page">
        <section aria-labelledby="services-title">
          <h2 id="services-title">What do you need?</h2>
          <p className="section__lede">Choose a service to see facilities near you, with the evidence for each.</p>
          <div className="chip-row">
            {SERVICE_CODES.map((code) => (
              <Link key={code} className="chip" to={`/explore?service=${code}`}>
                {serviceLabel(code)}
              </Link>
            ))}
          </div>
        </section>

        <section className="section grid-3" aria-label="What CareRoute does">
          <article className="card card--flat">
            <h3>Evidence, not assumptions</h3>
            <p>
              Every service is labelled by where the information comes from: a current certification, the data source
              itself, or national norms for that type of facility. Anything we cannot confirm is marked as not verified.
            </p>
          </article>
          <article className="card card--flat">
            <h3>Trade-offs, not a single &ldquo;best&rdquo;</h3>
            <p>
              The nearest facility is not always the right one. CareRoute shows the quickest option at each level of
              evidence, so you can weigh a short trip against a stronger confirmation that the service exists.
            </p>
          </article>
          <article className="card card--flat">
            <h3>Where access is missing</h3>
            <p>
              Accessibility Insights estimates how many women live far from each service, district by district, and
              separates real gaps from places where the data is simply thin.
            </p>
          </article>
        </section>

        <section className="section" aria-labelledby="evidence-title">
          <h2 id="evidence-title">How to read the evidence labels</h2>
          <ul className="evidence-list">
            {EVIDENCE_LEVELS.map((level) => (
              <li key={level}>
                <EvidenceBadge level={level} />
                <span>{meta.data?.evidenceLevels.find((e) => e.code === level)?.description}</span>
              </li>
            ))}
          </ul>
        </section>

        {meta.data && (
          <section className="section home-data" aria-labelledby="data-title">
            <h2 id="data-title">The data behind it</h2>
            <p className="section__lede">
              {formatCount(meta.data.data.facilityCount)} health facilities from OpenStreetMap, linked to national
              LaQshya maternity certifications and checked against national norms for public facilities. Travel times
              use a {thresholdsFor("maternity").limited}-minute benchmark for most services and a{" "}
              {thresholdsFor("emergency").limited / 60}-hour benchmark for emergency and specialist obstetric care.
            </p>
            <p>
              <Link to="/about#sources">See every source, its licence and when it was retrieved</Link>
            </p>
          </section>
        )}

        <section className="section">
          <MedicalDisclaimer />
        </section>
      </div>
    </div>
  );
}
