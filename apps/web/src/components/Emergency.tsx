import { EMERGENCY_NUMBERS } from "@careroute/shared";
import { PhoneIcon } from "./Icons";

/** Thin strip shown on every page, above everything else. */
export function EmergencyStrip() {
  return (
    <aside className="emergency-strip" aria-label="Emergency numbers">
      <div className="emergency-strip__inner">
        <strong>In an emergency, call now:</strong>
        {EMERGENCY_NUMBERS.map((n) => (
          <span key={n.number}>
            <a href={`tel:${n.number}`}>{n.number}</a> <span className="emergency-strip__long">{n.label}</span>
            <span className="emergency-strip__short" aria-hidden="true">
              {n.shortLabel}
            </span>
          </span>
        ))}
      </div>
    </aside>
  );
}

/** Prominent call-first card used before any emergency-related results. */
export function EmergencyCallCard() {
  return (
    <section className="card emergency-card" aria-labelledby="emergency-card-title">
      <h2 id="emergency-card-title" className="emergency-card__title">
        If this is an emergency, call before you travel
      </h2>
      <p>
        An ambulance can start care on the way, and the dispatcher can direct you to a facility that is open and able to
        help. Do not wait to compare options.
      </p>
      <div className="emergency-card__actions">
        {EMERGENCY_NUMBERS.map((n) => (
          <a key={n.number} className="btn btn--emergency btn--lg" href={`tel:${n.number}`}>
            <PhoneIcon /> Call {n.number}
            <span className="visually-hidden">: {n.label}</span>
          </a>
        ))}
      </div>
      <ul className="emergency-card__list small">
        {EMERGENCY_NUMBERS.map((n) => (
          <li key={n.number}>
            <strong>{n.number}</strong>: {n.label} ({n.scope.toLowerCase()})
          </li>
        ))}
      </ul>
    </section>
  );
}
