import { SERVICES, taxonomy, thresholdsFor, type NationalAccessRow, type StateAccessRow } from "@careroute/shared";
import type { Combo } from "../api/client";
import { Note } from "../components/Notes";
import { formatCount, formatMinutes, formatPeople, formatShare, lowerFirst, SCOPE_LABELS, serviceLabel } from "../lib/format";

const demandLabel = (code: string) =>
  lowerFirst(taxonomy.demandGroups.find((d) => d.code === code)?.label ?? "women");

interface Props {
  combo: Combo;
  national: NationalAccessRow | undefined;
  state: StateAccessRow | undefined;
  stateName: string | undefined;
  onIncludeExpected: () => void;
}

export function Headline({ combo, national, state, stateName, onIncludeExpected }: Props) {
  const t = thresholdsFor(combo.service);
  const service = lowerFirst(serviceLabel(combo.service));
  const demand = demandLabel(SERVICES[combo.service].demandGroup);
  const where = stateName ?? "India";

  if (national && !national.assessable) {
    return (
      <div className="headline headline--insufficient">
        <Note tone="caution" role="status">
          <p>
            <strong>Access to {service} cannot be assessed with confirmed information alone.</strong>{" "}
            {national.insufficientReason}
          </p>
          {combo.scope === "confirmed" && (
            <p>
              <button type="button" className="btn btn--sm" onClick={onIncludeExpected}>
                Include services expected under national norms
              </button>
            </p>
          )}
        </Note>
      </div>
    );
  }

  const share = state ? state.shareWithinLimited : national ? pick(national, t.limited) : null;
  const shareGood = state ? state.shareWithinGood : national ? pick(national, t.good) : null;
  const women = state ? state.womenPop : national?.women;
  const travel = combo.mode === "walking" ? "walking" : "motorised travel";

  return (
    <div className="headline">
      <div className="stat stat--hero">
        <p className="stat__label">
          {where} · {SCOPE_LABELS[combo.scope].toLowerCase()}
        </p>
        <p className="stat__value stat__value--hero">{formatShare(share)}</p>
        <p className="stat__text">
          of {demand} live within {t.limited} minutes&apos; modelled {travel} of {service}.
        </p>
      </div>
      <div className="stat-row">
        <div className="stat">
          <p className="stat__label">Within {t.good} minutes</p>
          <p className="stat__value">{formatShare(shareGood)}</p>
        </div>
        {!state && national && (
          <div className="stat">
            <p className="stat__label">Median travel time</p>
            <p className="stat__value">{formatMinutes(national.minutesMedian)}</p>
          </div>
        )}
        {state && (
          <div className="stat">
            <p className="stat__label">Districts with poor access</p>
            <p className="stat__value">
              {formatCount(state.districts.poor)}
              <span className="stat__of"> of {formatCount(Object.values(state.districts).reduce((a, b) => a + b, 0))}</span>
            </p>
          </div>
        )}
        <div className="stat">
          <p className="stat__label">{demand.charAt(0).toUpperCase() + demand.slice(1)}</p>
          <p className="stat__value">{formatPeople(women)}</p>
          <p className="stat__note">WorldPop 2020 estimate</p>
        </div>
        {national && (
          <div className="stat">
            <p className="stat__label">Facilities counted (India)</p>
            <p className="stat__value">{formatCount(national.supplyFacilities)}</p>
            <p className="stat__note">{combo.scope === "confirmed" ? "Service confirmed by a source" : "Confirmed or expected"}</p>
          </div>
        )}
      </div>
    </div>
  );
}

function pick(row: NationalAccessRow, minutes: number): number | null {
  if (minutes <= 30) return row.shareWithin30;
  if (minutes <= 60) return row.shareWithin60;
  return row.shareWithin120;
}
