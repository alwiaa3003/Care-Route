import type { CountItem, InsightsSummary, StateAccessRow } from "@careroute/shared";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  Rectangle,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type RectangleProps,
  type TooltipContentProps,
} from "recharts";
import { ChartCard } from "../components/ChartCard";
import { CHART_1, CHART_AXIS, CHART_GRID, EVIDENCE_COLORS, INK_2 } from "../lib/colors";
import { formatCount, formatPeople, formatShare, shortStateName } from "../lib/format";

const ROW_HEIGHT = 26;
const BAR_SIZE = 16;
/** The "context" colour for bars that are not the focus of an emphasis view. */
const MUTED_BAR = "#c9dcd9";

const tick = { fill: INK_2, fontSize: 12 };

// ---- States ranked by share within the benchmark --------------------------------------------------

interface StateDatum {
  stateId: number;
  state: string;
  label: string;
  share: number;
  women: number;
  poor: number;
  districts: number;
}

function StateTooltip({ active, payload }: TooltipContentProps<number, string>) {
  const d = payload?.[0]?.payload as StateDatum | undefined;
  if (!active || !d) return null;
  return (
    <div className="chart-tooltip">
      <strong>{d.state}</strong>
      <dl>
        <dt>Within benchmark</dt>
        <dd>{formatShare(d.share, 1)}</dd>
        <dt>Women in group</dt>
        <dd>{formatPeople(d.women)}</dd>
        <dt>Districts with poor access</dt>
        <dd>
          {d.poor} of {d.districts}
        </dd>
      </dl>
    </div>
  );
}

/**
 * recharts drops a zero-width bar, and its value label with it, unless the bar has a custom shape. A share
 * of 0% is a finding, so keep the entry: Rectangle itself draws nothing for zero width.
 */
function ZeroSafeBar(props: RectangleProps) {
  return <Rectangle {...props} radius={[0, 4, 4, 0]} />;
}

/** Value label at the end of a bar, drawn even for a zero-width bar (which recharts would otherwise skip). */
function ShareLabel(props: { x?: number | string; y?: number | string; width?: number | string; height?: number | string; value?: unknown }) {
  const x = Number(props.x ?? 0) + Number(props.width ?? 0) + 4;
  const y = Number(props.y ?? 0) + Number(props.height ?? 0) / 2;
  return (
    <text x={x} y={y} dy="0.35em" fill={INK_2} fontSize={11}>
      {formatShare(Number(props.value ?? 0))}
    </text>
  );
}

export function StateRankChart({
  rows,
  limitedMinutes,
  selectedStateId,
  onSelectState,
}: {
  rows: StateAccessRow[];
  limitedMinutes: number;
  selectedStateId?: number;
  onSelectState: (id: number) => void;
}) {
  const data: StateDatum[] = rows
    .filter((r) => r.shareWithinLimited !== null)
    .map((r) => ({
      stateId: r.stateId,
      state: r.state,
      label: shortStateName(r.state),
      share: r.shareWithinLimited!,
      women: r.womenPop,
      poor: r.districts.poor,
      districts: Object.values(r.districts).reduce((a, b) => a + b, 0),
    }))
    .sort((a, b) => b.share - a.share);
  const height = data.length * ROW_HEIGHT + 32;

  return (
    <ChartCard
      title="States ranked by access"
      subtitle={`Share of women within ${limitedMinutes} minutes of the service. Select a bar to focus on a state.`}
      chart={
        data.length === 0 ? (
          <p className="muted small">No state figures for this combination.</p>
        ) : (
          <div style={{ height }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data} layout="vertical" margin={{ top: 4, right: 48, bottom: 4, left: 4 }} barCategoryGap={4}>
                <CartesianGrid horizontal={false} stroke={CHART_GRID} />
                <XAxis
                  type="number"
                  domain={[0, 1]}
                  ticks={[0, 0.25, 0.5, 0.75, 1]}
                  tickFormatter={(v: number) => formatShare(v)}
                  tick={tick}
                  axisLine={{ stroke: CHART_AXIS }}
                  tickLine={false}
                  orientation="top"
                />
                <YAxis type="category" dataKey="label" width={150} tick={tick} axisLine={false} tickLine={false} interval={0} />
                <Tooltip content={(p) => <StateTooltip {...(p as TooltipContentProps<number, string>)} />} cursor={{ fill: "rgba(29,27,24,0.04)" }} />
                <Bar
                  dataKey="share"
                  barSize={BAR_SIZE}
                  radius={[0, 4, 4, 0]}
                  isAnimationActive={false}
                  onClick={(d: { payload?: StateDatum }) => d.payload && onSelectState(d.payload.stateId)}
                  style={{ cursor: "pointer" }}
                  shape={ZeroSafeBar}
                >
                  {data.map((d) => (
                    <Cell
                      key={d.stateId}
                      fill={selectedStateId === undefined || selectedStateId === d.stateId ? CHART_1 : MUTED_BAR}
                    />
                  ))}
                  <LabelList dataKey="share" content={ShareLabel} />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        )
      }
      table={
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">State</th>
              <th scope="col" className="num">
                Within {limitedMinutes} min
              </th>
              <th scope="col" className="num">
                Women
              </th>
              <th scope="col" className="num">
                Poor districts
              </th>
            </tr>
          </thead>
          <tbody>
            {data.map((d) => (
              <tr key={d.stateId}>
                <th scope="row">{d.state}</th>
                <td className="num">{formatShare(d.share, 1)}</td>
                <td className="num">{formatPeople(d.women)}</td>
                <td className="num">
                  {d.poor} / {d.districts}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      }
    />
  );
}

// ---- Facilities by type ---------------------------------------------------------------------------

function CountTooltip({ active, payload }: TooltipContentProps<number, string>) {
  const d = payload?.[0]?.payload as CountItem | undefined;
  if (!active || !d) return null;
  return (
    <div className="chart-tooltip">
      <strong>{d.label}</strong>
      <dl>
        <dt>Facilities</dt>
        <dd>{formatCount(d.count)}</dd>
      </dl>
    </div>
  );
}

export function CategoryChart({ items, where }: { items: CountItem[]; where: string }) {
  const data = [...items].sort((a, b) => b.count - a.count);
  const height = data.length * ROW_HEIGHT + 32;
  return (
    <ChartCard
      title="Mapped facilities by type"
      subtitle={`${where}. Types come from the source data; many private hospitals do not state their level.`}
      chart={
        <div style={{ height }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} layout="vertical" margin={{ top: 4, right: 64, bottom: 4, left: 4 }} barCategoryGap={4}>
              <CartesianGrid horizontal={false} stroke={CHART_GRID} />
              <XAxis
                type="number"
                tickFormatter={(v: number) => (v >= 10_000 ? `${Math.round(v / 1000)}K` : formatCount(v))}
                tick={tick}
                axisLine={{ stroke: CHART_AXIS }}
                tickLine={false}
                orientation="top"
              />
              <YAxis type="category" dataKey="label" width={210} tick={tick} axisLine={false} tickLine={false} interval={0} />
              <Tooltip content={(p) => <CountTooltip {...(p as TooltipContentProps<number, string>)} />} cursor={{ fill: "rgba(29,27,24,0.04)" }} />
              <Bar dataKey="count" fill={CHART_1} barSize={BAR_SIZE} radius={[0, 4, 4, 0]} isAnimationActive={false}>
                <LabelList
                  dataKey="count"
                  position="right"
                  formatter={(v: unknown) => formatCount(Number(v))}
                  style={{ fill: INK_2, fontSize: 11 }}
                />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      }
      table={
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">Type</th>
              <th scope="col" className="num">
                Facilities
              </th>
            </tr>
          </thead>
          <tbody>
            {data.map((d) => (
              <tr key={d.key}>
                <th scope="row">{d.label}</th>
                <td className="num">{formatCount(d.count)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      }
    />
  );
}

// ---- Evidence by service: thin segmented bars beside their figures --------------------------------

const EV_KEYS = ["verified", "reported", "expected"] as const;
const EV_NAMES = { verified: "Verified", reported: "Reported by source", expected: "Expected under norms" } as const;

export function EvidenceBreakdown({ rows, totalFacilities }: { rows: InsightsSummary["serviceEvidence"]; totalFacilities: number }) {
  return (
    <section className="card chart-card" aria-labelledby="evidence-breakdown-title">
      <header>
        <div>
          <h3 id="evidence-breakdown-title">How much we know about each service</h3>
          <p className="subtitle">
            Number of facilities with each kind of evidence, out of {formatCount(totalFacilities)} mapped. A facility
            counts once per service, at its strongest level.
          </p>
        </div>
      </header>
      <ul className="chart-legend" aria-label="Legend">
        {EV_KEYS.map((k) => (
          <li key={k}>
            <span className="swatch" style={{ background: EVIDENCE_COLORS[k] }} />
            {EV_NAMES[k]}
          </li>
        ))}
      </ul>
      <div className="table-wrap">
        <table className="data-table evidence-table">
          <thead>
            <tr>
              <th scope="col">Service</th>
              <th scope="col" className="evidence-table__bar">
                <span className="visually-hidden">Split</span>
              </th>
              {EV_KEYS.map((k) => (
                <th key={k} scope="col" className="num">
                  {EV_NAMES[k]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const total = r.verified + r.reported + r.expected;
              return (
                <tr key={r.service}>
                  <th scope="row">{r.label}</th>
                  <td className="evidence-table__bar">
                    <span
                      className="segbar"
                      role="img"
                      aria-label={`${r.label}: ${EV_KEYS.map((k) => `${formatCount(r[k])} ${EV_NAMES[k].toLowerCase()}`).join(", ")}`}
                    >
                      {total > 0 &&
                        EV_KEYS.filter((k) => r[k] > 0).map((k) => (
                          <span
                            key={k}
                            className="segbar__part"
                            style={{ flexGrow: r[k], background: EVIDENCE_COLORS[k] }}
                            title={`${EV_NAMES[k]}: ${formatCount(r[k])}`}
                          />
                        ))}
                    </span>
                  </td>
                  {EV_KEYS.map((k) => (
                    <td key={k} className="num">
                      {formatCount(r[k])}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
