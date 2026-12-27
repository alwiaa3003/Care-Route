import type { FacilitySummary, Place } from "@careroute/shared";
import { useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useFacilities, usePlaces } from "../api/queries";
import { SearchIcon } from "../components/Icons";
import { categoryLabel } from "../lib/format";
import { useDebounced } from "../lib/useDebounced";

type Option = { kind: "place"; place: Place } | { kind: "facility"; facility: FacilitySummary };

function placeContext(p: Place): string {
  return [p.type.replace(/_/g, " "), p.district, p.state].filter(Boolean).join(" · ");
}

export interface PlaceSearchProps {
  onSelectPlace: (place: Place) => void;
  onSelectFacility: (facility: FacilitySummary) => void;
}

/** Combobox searching places (to set a starting point) and facilities by name. */
export function PlaceSearch({ onSelectPlace, onSelectFacility }: PlaceSearchProps) {
  const id = useId();
  const listId = `${id}-list`;
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const q = useDebounced(text.trim(), 250);
  const enabled = q.length >= 2;
  const places = usePlaces(enabled ? q : "");
  const facilities = useFacilities({ q, limit: 5 }, enabled);

  const options = useMemo<Option[]>(() => {
    if (!enabled) return [];
    return [
      ...(places.data ?? []).map((place) => ({ kind: "place" as const, place })),
      ...(facilities.data?.items ?? []).map((facility) => ({ kind: "facility" as const, facility })),
    ];
  }, [enabled, places.data, facilities.data]);

  const loading = enabled && (places.isFetching || facilities.isFetching);
  const failed = enabled && (places.isError || facilities.isError);
  const showList = open && enabled;

  const choose = (opt: Option) => {
    setOpen(false);
    if (opt.kind === "place") {
      setText(opt.place.name);
      onSelectPlace(opt.place);
    } else {
      setText("");
      onSelectFacility(opt.facility);
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      setActive((a) => Math.min(a + 1, Math.max(options.length - 1, 0)));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "Enter") {
      const opt = options[active];
      if (showList && opt) {
        e.preventDefault();
        choose(opt);
      }
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  };

  const optionId = (i: number) => `${id}-opt-${i}`;
  const firstFacility = options.findIndex((o) => o.kind === "facility");

  return (
    <div className="search">
      <label htmlFor={`${id}-input`} className="field__label">
        Search for a town, locality or facility
      </label>
      <div className="search__box">
        <SearchIcon className="search__icon" />
        <input
          ref={inputRef}
          id={`${id}-input`}
          className="input search__input"
          type="search"
          role="combobox"
          aria-expanded={showList}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={showList && options[active] ? optionId(active) : undefined}
          autoComplete="off"
          placeholder="e.g. Jaipur, Kalyan, or a hospital name"
          value={text}
          maxLength={80}
          onChange={(e) => {
            setText(e.target.value);
            setActive(0);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={onKeyDown}
        />
      </div>
      <div className="search__results" hidden={!showList}>
        <ul id={listId} role="listbox" aria-label="Search results">
          {options.map((opt, i) => (
            <li
              key={opt.kind === "place" ? `p${opt.place.id}` : `f${opt.facility.id}`}
              id={optionId(i)}
              role="option"
              aria-selected={i === active}
              className={`search__option${i === active ? " is-active" : ""}${i === firstFacility && i > 0 ? " search__option--first-facility" : ""}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(opt)}
              onMouseEnter={() => setActive(i)}
            >
              {opt.kind === "place" ? (
                <>
                  <span className="search__name">{opt.place.name}</span>
                  <span className="search__meta">{placeContext(opt.place)}</span>
                </>
              ) : (
                <>
                  <span className="search__name">{opt.facility.name}</span>
                  <span className="search__meta">
                    Facility · {categoryLabel(opt.facility.category)}
                    {opt.facility.district ? ` · ${opt.facility.district}` : ""}
                  </span>
                </>
              )}
            </li>
          ))}
        </ul>
        <p className="search__status" role="status">
          {loading
            ? "Searching…"
            : failed
              ? "Search is unavailable right now. Please try again."
              : enabled && options.length === 0
                ? "No matching places or facilities."
                : ""}
        </p>
      </div>
    </div>
  );
}
