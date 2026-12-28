import { EVIDENCE_LEVELS, taxonomy } from "@careroute/shared";
import { Link } from "react-router";
import { useMeta } from "../api/queries";
import { EvidenceBadge } from "../components/Badges";
import { ExternalIcon } from "../components/Icons";
import { ErrorState, Loading, MedicalDisclaimer } from "../components/Notes";
import { formatCount, formatDate } from "../lib/format";

const { thresholds, districtClass, e2sfca, clusters } = taxonomy.analysis;

function Sources() {
  const meta = useMeta();
  if (meta.isPending) return <Loading label="Loading sources…" />;
  if (meta.isError) return <ErrorState error={meta.error} onRetry={() => void meta.refetch()} />;
  return (
    <>
      <div className="table-wrap">
        <table className="data-table sources-table">
          <thead>
            <tr>
              <th scope="col">Source</th>
              <th scope="col">Licence</th>
              <th scope="col">Version / retrieved</th>
            </tr>
          </thead>
          <tbody>
            {meta.data.sources
              .filter((s) => s.code !== "careroute_derived")
              .map((s) => (
                <tr key={s.code}>
                  <th scope="row">
                    {s.url ? (
                      <a href={s.url} target="_blank" rel="noopener noreferrer">
                        {s.name} <ExternalIcon />
                      </a>
                    ) : (
                      s.name
                    )}
                    <div className="small muted">{s.publisher}</div>
                    {s.notes && <div className="small muted sources-table__notes">{s.notes}</div>}
                  </th>
                  <td className="small">{s.licence}</td>
                  <td className="small">
                    {s.version ? `${formatDate(s.version)}` : "–"}
                    {s.retrievedAt ? (
                      <div className="muted">retrieved {formatDate(s.retrievedAt)}</div>
                    ) : (
                      <div className="muted">not loaded yet</div>
                    )}
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
      <p className="small muted">
        {formatCount(meta.data.data.facilityCount)} facilities loaded on {formatDate(meta.data.data.facilitiesLoadedAt)}.
        {meta.data.analysis && ` Accessibility analysis run ${meta.data.analysis.runId}, ${formatDate(meta.data.analysis.createdAt)}.`}
      </p>
    </>
  );
}

function ConfidenceNote() {
  const meta = useMeta();
  if (!meta.data) return null;
  const officialCounts = meta.data.analysis?.officialCounts;
  if (!officialCounts) {
    return (
      <p>
        Confidence is never &ldquo;high&rdquo; until the facility map has been checked against official facility counts
        (Health Dynamics of India, Ministry of Health and Family Welfare), which has not been done for this analysis.
      </p>
    );
  }
  return (
    <p>
      Facility mapping is checked state by state against official counts of functioning public facilities (
      {officialCounts.replace(/(\d{4})-(\d{2})\b/, "$1–$2")}). Where fewer than{" "}
      {Math.round(clusters.mappingGapCoverage * 100)}% of the relevant public facilities are mapped, an area is labelled
      a likely data gap. Confidence is &ldquo;high&rdquo; only where at least{" "}
      {Math.round(clusters.highConfidenceCoverage * 100)}% of them are mapped and the area stays poorly served when
      norm-expected services are included.
    </p>
  );
}

export function AboutPage() {
  return (
    <div className="page page--narrow about">
      <header className="page-header">
        <p className="eyebrow">About CareRoute</p>
        <h1>How CareRoute works, and what it cannot tell you</h1>
        <p>
          CareRoute brings together open data on health facilities, certifications, population and travel to help women
          in India find care and to show where access is missing. This page explains every step, so you can judge how
          far to trust each figure.
        </p>
      </header>

      <nav className="toc card card--flat" aria-label="On this page">
        <ul>
          <li><a href="#methodology">Methodology</a></li>
          <li><a href="#evidence">Evidence levels</a></li>
          <li><a href="#recommendations">How options are chosen</a></li>
          <li><a href="#travel">Travel times</a></li>
          <li><a href="#accessibility">Accessibility analysis</a></li>
          <li><a href="#clusters">Underserved areas</a></li>
          <li><a href="#sources">Data sources</a></li>
          <li><a href="#privacy">Privacy</a></li>
          <li><a href="#limitations">Limitations</a></li>
        </ul>
      </nav>

      <section className="section" id="methodology">
        <h2>Methodology</h2>
        <p>
          Facilities come from OpenStreetMap. CareRoute standardises their type and ownership, removes duplicates (records
          that are close together with similar names are merged, and uncertain pairs are kept separate), and places each
          facility in a state and district using Survey of India boundaries. National LaQshya certification lists are
          matched to facilities by name and district; only confident matches are used, and ambiguous ones are left
          unlinked rather than guessed.
        </p>
      </section>

      <section className="section" id="evidence">
        <h2>Evidence levels</h2>
        <p>Every service at every facility carries one of four labels, from strongest to weakest:</p>
        <ul className="evidence-list">
          {EVIDENCE_LEVELS.map((level) => (
            <li key={level}>
              <EvidenceBadge level={level} />
              <span>{taxonomy.evidenceLevels.find((e) => e.code === level)?.description}</span>
            </li>
          ))}
        </ul>
        <p>
          If a source says a service is <em>not</em> available, that outweighs weaker positive information, unless a
          current certification confirms it. &ldquo;Expected&rdquo; is only applied to public facilities, using the Indian
          Public Health Standards 2022 for each facility level, and it is never presented as confirmed.
        </p>
      </section>

      <section className="section" id="recommendations">
        <h2>How options are chosen</h2>
        <p>
          CareRoute does not produce a single score. For your starting point it finds nearby facilities at each level of
          evidence (within 150 km), calculates travel times, and shows the options that are not beaten on both counts:
          a facility is listed as an option only if no other facility is both quicker to reach and at least as well
          evidenced. This makes the trade-off visible: a nearby clinic that only reports a service, against a certified
          hospital further away.
        </p>
        <p>
          Facilities open only to some patients (for example ESIC hospitals for insured workers, or military hospitals)
          are shown separately and never as a main option. AYUSH facilities are not included in recommendations. For
          emergency care, CareRoute tells you to call an ambulance first.
        </p>
      </section>

      <section className="section" id="travel">
        <h2>Travel times</h2>
        <p>
          Road travel times come from OSRM, an open-source routing engine running on OpenStreetMap roads. They do not
          include traffic, road conditions, waiting time or opening hours. When routing is unavailable, CareRoute says
          so and shows a clearly labelled estimate instead: the straight-line distance multiplied by 1.4 for road
          detours, at 30 km/h by vehicle or 4.5 km/h on foot.
        </p>
      </section>

      <section className="section" id="accessibility">
        <h2>Accessibility analysis</h2>
        <p>
          India is divided into 1 km squares. For each square, travel time to the nearest facility offering a service is
          modelled with the Malaria Atlas Project&apos;s 2020 friction surfaces (motorised and walking), and combined with
          WorldPop 2020 estimates of the number of women in the relevant age group. Results are summarised for
          districts and for hexagons of about 36 km².
        </p>
        <ul>
          <li>
            <strong>Thresholds.</strong> {thresholds.default.good} and {thresholds.default.limited} minutes for most
            services ({thresholds.default.basis}); {thresholds.emergency.good} and {thresholds.emergency.limited} minutes
            for emergency and specialist obstetric care ({thresholds.emergency.basis}).
          </li>
          <li>
            <strong>District levels.</strong> {districtClass.basis}
          </li>
          <li>
            <strong>Facilities per 10,000 women.</strong> {e2sfca.basis} Catchment {e2sfca.catchmentMinutes} minutes.
            Each facility counts as one unit, because bed and staff numbers are not available; it is not a measure of
            capacity.
          </li>
          <li>
            <strong>Too little data.</strong> Where fewer than 100 facilities nationally have confirmed information for a
            service, access is reported as &ldquo;not assessed&rdquo; instead of &ldquo;poor&rdquo;: missing information
            is not the same as missing care.
          </li>
        </ul>
      </section>

      <section className="section" id="clusters">
        <h2>Underserved areas</h2>
        <p>
          Squares beyond the threshold are grouped with population-weighted DBSCAN (a group needs at least{" "}
          {formatCount(clusters.minWomen)} women within {clusters.epsKm} km). {clusters.basis} A low number of
          facilities alone never marks an area as underserved. Each group is labelled:
        </p>
        <ul>
          <li>
            <strong>Likely data gap</strong> when at least half of its women would be within reach if facilities that
            national norms expect to offer the service actually do, or when the facility map is known to be very
            incomplete there;
          </li>
          <li>
            <strong>Underserved</strong> otherwise.
          </li>
        </ul>
        <ConfidenceNote />
      </section>

      <section className="section" id="sources">
        <h2>Data sources and licences</h2>
        <Sources />
      </section>

      <section className="section" id="privacy">
        <h2>Privacy</h2>
        <ul>
          <li>There are no accounts, cookies for tracking, or analytics.</li>
          <li>
            Your location is used only if you choose &ldquo;Use my current location&rdquo; and agree. It is kept in your
            browser&apos;s memory, sent to CareRoute only with the request you make, and never stored or written to logs.
            Server logs record the page path only, not your location, search terms or IP address.
          </li>
          <li>
            The online site is hosted by Render, which, like any web host, handles your IP address to deliver the pages.
          </li>
          <li>
            When road routing uses the public OpenStreetMap routing service (FOSSGIS), CareRoute&apos;s server sends it a
            rounded version of your location (to about 100 m) to calculate the route.
          </li>
          <li>
            Map background tiles are loaded from OpenFreeMap, which, like any website, sees the area of the map you are
            viewing and your IP address.
          </li>
        </ul>
      </section>

      <section className="section" id="limitations">
        <h2>Limitations</h2>
        <ul>
          <li>
            OpenStreetMap is incomplete and uneven across India. Many facilities, especially small public ones in rural
            areas, are missing, and few records list specific services.
          </li>
          <li>Opening hours, phone numbers and staffing can be out of date or missing.</li>
          <li>
            Certification data covers LaQshya (labour rooms and maternity theatres) only. Other services cannot currently
            reach the &ldquo;verified&rdquo; level.
          </li>
          <li>
            Modelled travel times describe typical conditions around 2019–2020. They ignore cost, safety, transport
            availability, social barriers and seasonal disruption, all of which shape whether women can reach care.
          </li>
          <li>Population figures are modelled estimates for 2020, not census counts.</li>
          <li>
            The map uses Survey of India boundaries. Some areas cannot be assigned to a state or district reliably, and
            are flagged.
          </li>
        </ul>
        <p>
          Found a mistake? Facility details can be corrected on OpenStreetMap; each{" "}
          <Link to="/explore">facility page</Link> links to its record.
        </p>
      </section>

      <section className="section">
        <MedicalDisclaimer />
      </section>
    </div>
  );
}
