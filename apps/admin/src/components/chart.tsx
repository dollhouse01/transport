"use client";

import { useState } from "react";
import { formatDay, formatNaira, formatNumber } from "@/lib/format";

const W = 1000;
const H = 240;
const PAD = { top: 12, right: 4, bottom: 26, left: 60 };

/** A clean axis: three or four round steps that reach the largest value. */
export function axisSteps(max: number) {
  const rough = Math.max(max, 1) / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = Math.max(1, [1, 2, 5, 10].map((m) => m * power).find((s) => s >= rough)!);
  return Array.from({ length: Math.ceil(Math.max(max, 1) / step) + 1 }, (_, i) => i * step);
}

export function DailyColumns({ title, unit, data }: {
  title: string;
  unit: "count" | "naira";
  data: { date: string; value: number }[];
}) {
  const [active, setActive] = useState<number | null>(null);
  const show = unit === "naira" ? formatNaira : formatNumber;
  const steps = axisSteps(Math.max(...data.map((d) => d.value)));
  const top = steps[steps.length - 1]!;
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const slot = plotW / data.length;
  const bar = Math.min(24, Math.max(2, slot - 2));
  const y = (v: number) => PAD.top + plotH * (1 - v / top);
  const every = Math.ceil(data.length / 6);
  const hovered = active === null ? null : data[active];
  return (
    <figure className="chart">
      <figcaption>{title}</figcaption>
      <div className="chart-plot" onPointerLeave={() => setActive(null)}>
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${title}. The table below the chart has every value.`}>
          {steps.map((s) => (
            <g key={s}>
              <line x1={PAD.left} x2={W - PAD.right} y1={y(s)} y2={y(s)} className={s ? "grid" : "base"} />
              <text x={PAD.left - 8} y={y(s) + 4} textAnchor="end">{show(s)}</text>
            </g>
          ))}
          {data.map((d, i) => {
            const x = PAD.left + slot * i + (slot - bar) / 2;
            const h = plotH * (d.value / top);
            const r = Math.min(4, h, bar / 2);
            return (
              <g key={d.date} onPointerEnter={() => setActive(i)}>
                {d.value > 0 && (
                  <path
                    className={active === null || active === i ? "column" : "column faded"}
                    d={`M${x} ${y(0)}v${-(h - r)}q0 ${-r} ${r} ${-r}h${bar - 2 * r}q${r} 0 ${r} ${r}v${h - r}z`}
                  />
                )}
                <rect x={PAD.left + slot * i} y={PAD.top} width={slot} height={plotH} fill="transparent" />
                {i % every === 0 && <text x={x + bar / 2} y={H - 8} textAnchor={i === 0 ? "start" : "middle"}>{formatDay(d.date)}</text>}
              </g>
            );
          })}
        </svg>
        {hovered && (
          <div className="tooltip" style={{ left: `${((PAD.left + slot * (active! + 0.5)) / W) * 100}%`, top: `${(y(hovered.value) / H) * 100}%` }}>
            <strong>{show(hovered.value)}</strong> {formatDay(hovered.date)}
          </div>
        )}
      </div>
      <details>
        <summary>Show as table</summary>
        <div className="table-wrap short">
          <table>
            <thead><tr><th>Day</th><th className="num">{title}</th></tr></thead>
            <tbody>{data.map((d) => <tr key={d.date}><td>{formatDay(d.date)}</td><td className="num">{show(d.value)}</td></tr>)}</tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
