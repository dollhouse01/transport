import type { AdvancedAnalytics } from "@/lib/api/interride-api";
import { formatNaira, formatNumber, WEEKDAYS } from "@/lib/format";

/** "up 12% from 40", in words and not by colour, since more is not always better. */
export function changeText(value: number, previous: number, show: (n: number) => string) {
  if (!previous) return value ? "none in the period before" : "none before either";
  const percent = Math.round(((value - previous) / previous) * 100);
  return percent === 0 ? `about the same as before (${show(previous)})` : `${percent > 0 ? "up" : "down"} ${formatNumber(Math.abs(percent))}% from ${show(previous)}`;
}

/** Each step as a bar against the first, with its share of the step before. */
export function Funnel({ steps }: { steps: { name: string; value: number }[] }) {
  const first = steps[0]?.value || 1;
  return (
    <table className="funnel">
      <thead><tr><th>Step</th><th aria-hidden="true" /><th className="num">Number</th><th className="num">Of the step before</th></tr></thead>
      <tbody>
        {steps.map((s, i) => {
          const before = i ? steps[i - 1]!.value : 0;
          return (
            <tr key={s.name}>
              <td>{s.name}</td>
              <td className="wide" aria-hidden="true"><span className="hbar" style={{ width: `${(s.value / first) * 100}%` }} /></td>
              <td className="num">{formatNumber(s.value)}</td>
              <td className="num">{i && before ? `${Math.round((s.value / before) * 100)}%` : "–"}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

const hour = (h: number) => `${String(h).padStart(2, "0")}:00`;

/** One hue, light to dark. Every cell names its value, and the table below has them all. */
export function Heatmap({ title, data }: { title: string; data: AdvancedAnalytics["heatmap"] }) {
  const value = new Map(data.map((d) => [`${d.weekday}-${d.hour}`, d.bookings]));
  const top = Math.max(1, ...data.map((d) => d.bookings));
  const at = (day: number, h: number) => value.get(`${day}-${h}`) ?? 0;
  const hours = Array.from({ length: 24 }, (_, h) => h);
  return (
    <figure className="chart">
      <figcaption>{title}</figcaption>
      <svg className="heat" viewBox="0 0 1000 268" role="img" aria-label={`${title}. The table below has every value.`}>
        {WEEKDAYS.map((name, d) => (
          <g key={name}>
            <text x={76} y={28 + d * 32} textAnchor="end">{name}</text>
            {hours.map((h) => {
              const n = at(d + 1, h);
              return <rect key={h} x={86 + h * 38} y={8 + d * 32} width={36} height={30} rx={4} className={n ? "cell" : "cell none"} style={n ? { fillOpacity: 0.16 + 0.84 * (n / top) } : undefined}><title>{`${name} ${hour(h)}: ${formatNumber(n)}`}</title></rect>;
            })}
          </g>
        ))}
        {hours.filter((h) => h % 3 === 0).map((h) => <text key={h} x={86 + h * 38} y={252}>{hour(h)}</text>)}
      </svg>
      <p className="legend"><small>Darker means more. The darkest hour has {formatNumber(Math.max(0, ...data.map((d) => d.bookings)))}.</small></p>
      <details>
        <summary>Show as table</summary>
        <div className="table-wrap short">
          <table>
            <thead><tr><th>Hour</th>{WEEKDAYS.map((d) => <th key={d} className="num">{d.slice(0, 3)}</th>)}</tr></thead>
            <tbody>{hours.map((h) => <tr key={h}><td>{hour(h)}</td>{WEEKDAYS.map((d, i) => <td key={d} className="num">{at(i + 1, h) || "–"}</td>)}</tr>)}</tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}

const month = new Intl.DateTimeFormat("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });

export function Retention({ rows }: { rows: AdvancedAnalytics["retention"] }) {
  if (!rows.length) return <p className="muted">Nobody has paid for a booking yet.</p>;
  const width = Math.max(...rows.map((r) => r.returned.length));
  return (
    <div className="table-wrap">
      <table>
        <thead><tr><th>First paid in</th><th className="num">Customers</th>{Array.from({ length: width }, (_, i) => <th key={i} className="num">{i + 1} {i ? "months" : "month"} later</th>)}</tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.month}>
              <td>{month.format(new Date(`${r.month}-01`))}</td><td className="num">{formatNumber(r.customers)}</td>
              {Array.from({ length: width }, (_, i) => <td key={i} className="num">{r.returned[i] === undefined ? "" : `${Math.round((r.returned[i]! / r.customers) * 100)}%`}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const HEADLINES: Record<AdvancedAnalytics["headline"][number]["name"], string> = {
  new_customers: "New accounts", active_customers: "Customers who paid", active_drivers: "Drivers who drove", paid_bookings: "Paid bookings", collected: "Collected, after refunds", fees: "Booking fees",
};
export const headlineRows = (list: AdvancedAnalytics["headline"]) =>
  list.map(({ name, value, previous }): [string, string, string] => {
    const show = name === "collected" || name === "fees" ? formatNaira : formatNumber;
    return [HEADLINES[name], show(value), changeText(value, previous, show)];
  });
