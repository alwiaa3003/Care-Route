import type { ReactNode } from "react";
import { ApiError } from "../api/client";
import { AlertIcon, InfoIcon } from "./Icons";

type Tone = "info" | "caution" | "emergency" | "neutral";

export function Note({ tone = "neutral", children, role }: { tone?: Tone; children: ReactNode; role?: "status" | "alert" }) {
  const Icon = tone === "caution" || tone === "emergency" ? AlertIcon : InfoIcon;
  return (
    <div className={`note${tone === "neutral" ? "" : ` note--${tone}`}`} role={role}>
      <Icon className="note__icon" />
      <div>{children}</div>
    </div>
  );
}

export function Loading({ label = "Loading…" }: { label?: string }) {
  return (
    <div className="state" role="status">
      <span className="spinner" aria-hidden="true" /> {label}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const message =
    error instanceof ApiError ? error.message : "Something went wrong while loading this information. Please try again.";
  return (
    <div className="state state--error" role="alert">
      <p>{message}</p>
      {onRetry && (
        <button type="button" className="btn" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}

export function MedicalDisclaimer() {
  return (
    <Note tone="neutral">
      <p>
        <strong>CareRoute is an information tool, not medical advice.</strong> Service information comes from public
        sources that can be incomplete or out of date. Call the facility before you travel where you can, and in an
        emergency call <a href="tel:112">112</a> or <a href="tel:108">108</a> immediately.
      </p>
    </Note>
  );
}
