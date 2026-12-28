import { useId, useState, type ReactNode } from "react";

interface Props {
  title: string;
  subtitle?: ReactNode;
  chart: ReactNode;
  table: ReactNode;
  footer?: ReactNode;
  initialView?: "chart" | "table";
}

export function ChartCard({ title, subtitle, chart, table, footer, initialView = "chart" }: Props) {
  const [view, setView] = useState(initialView);
  const id = useId();
  return (
    <section className="card chart-card" aria-labelledby={`${id}-title`}>
      <header>
        <div>
          <h3 id={`${id}-title`}>{title}</h3>
          {subtitle && <p className="subtitle">{subtitle}</p>}
        </div>
        <div className="segmented segmented--sm" role="group" aria-label={`${title}: view`}>
          <button type="button" aria-pressed={view === "chart"} onClick={() => setView("chart")}>
            Chart
          </button>
          <button type="button" aria-pressed={view === "table"} onClick={() => setView("table")}>
            Table
          </button>
        </div>
      </header>
      {view === "chart" ? chart : <div className="table-wrap chart-card__table">{table}</div>}
      {footer && <div className="card__footer">{footer}</div>}
    </section>
  );
}
