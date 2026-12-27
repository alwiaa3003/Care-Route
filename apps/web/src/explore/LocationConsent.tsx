import { LocateIcon } from "../components/Icons";

interface Props {
  busy: boolean;
  error: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}

/** Explains exactly what happens to the user's location before the browser prompt is shown. */
export function LocationConsent({ busy, error, onConfirm, onCancel }: Props) {
  return (
    <div className="consent card" role="dialog" aria-modal="false" aria-labelledby="consent-title">
      <h2 id="consent-title" className="consent__title">
        Use your current location?
      </h2>
      <ul className="consent__points small">
        <li>Your browser will ask for permission first. You can say no and search for a place instead.</li>
        <li>
          Your location is sent to CareRoute only to calculate travel times for this search. It is not stored, logged or
          shared with anyone else.
        </li>
        <li>
          If road routing uses the public OpenStreetMap routing service, a rounded version of your location (to about
          100 m) is sent to it to calculate routes.
        </li>
      </ul>
      {error && (
        <p className="state--error small" role="alert">
          {error}
        </p>
      )}
      <div className="consent__actions">
        <button type="button" className="btn btn--primary" onClick={onConfirm} disabled={busy}>
          {busy ? <span className="spinner" aria-hidden="true" /> : <LocateIcon />} Share my location
        </button>
        <button type="button" className="btn" onClick={onCancel} disabled={busy}>
          Not now
        </button>
      </div>
    </div>
  );
}
