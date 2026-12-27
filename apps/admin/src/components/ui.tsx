import Link from "next/link";
import type { ReactNode } from "react";
import { count, formatDate, formatDateTime, formatNumber, label, today, WEEKDAYS } from "@/lib/format";
import { listHref } from "@/lib/query";
import type { ExportList } from "@/lib/api/contract";
import type { AdminPerson, Page, TimelineEntry } from "@/lib/api/interride-api";

type Tone = "good" | "wait" | "bad" | "off";
const TONES: Record<string, Tone> = {
  approved: "good", active: "good", published: "good", full: "good", confirmed: "good", checked_in: "good", completed: "good", accepted: "good",
  successful: "good", paid: "good", processed: "good", resolved: "good", ready: "good",
  pending: "wait", needs_update: "wait", pending_response: "wait", counteroffered: "wait", awaiting_payment: "wait", payment_processing: "wait",
  processing: "wait", refund_pending: "wait", in_progress: "wait", open: "wait", in_review: "wait", on_hold: "wait", high: "wait",
  running: "good", in_service: "good", passed: "good", match: "good", live: "good", won: "good", cleared: "good", visible: "good",
  submitted: "wait", maintenance: "wait", waiting: "wait", needs_response: "bad", partial: "wait", unavailable: "wait", late: "wait",
  mismatch: "bad", not_found: "bad", lost: "bad", frozen: "bad", declined: "off",
  signal_lost: "bad", overdue: "wait", late_start: "wait",
  rejected: "bad", suspended: "bad", failed: "bad", disputed: "bad", no_show: "bad", reversed: "bad", needs_review: "bad", urgent: "bad", sos: "bad",
};

export const Status = ({ value, text }: { value: string; text?: string }) => <span className={`status ${TONES[value] ?? "off"}`}>{text ?? label(value)}</span>;

export function PageHead({ title, intro, back, actions }: { title: string; intro?: ReactNode; back?: { href: string; label: string }; actions?: ReactNode }) {
  return (
    <header className="page-head">
      <div>
        {back && <Link className="back" href={back.href}>‹ {back.label}</Link>}
        <h1>{title}</h1>
        {intro && <p className="intro">{intro}</p>}
      </div>
      {actions && <div className="actions">{actions}</div>}
    </header>
  );
}

export function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="card">
      <div className="card-head"><h2>{title}</h2>{aside}</div>
      {children}
    </section>
  );
}

export function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return <dl className="facts">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v ?? "–"}</dd></div>)}</dl>;
}

interface Choice { name: string; all: string; value?: string; options: readonly (readonly [value: string, label: string])[] }

/** Search and status controls. Plain GET form, so a filtered list can be bookmarked and shared. */
export function Filters({ path, q, status, statuses, placeholder, extra = [], keep = {}, dates }: {
  path: string; q?: string; status?: string; statuses?: readonly string[];
  /** Leave out for a list that can't be searched by text. */
  placeholder?: string;
  extra?: Choice | Choice[];
  keep?: Record<string, string | undefined>;
  /** Shows a from and a to box. */
  dates?: { from?: string; to?: string };
}) {
  const choices = [extra].flat();
  return (
    <form className="filters" action={path} role="search">
      {Object.entries(keep).map(([k, v]) => v && <input key={k} type="hidden" name={k} value={v} />)}
      {placeholder && <input type="search" name="q" defaultValue={q} placeholder={placeholder} aria-label={placeholder} />}
      {statuses && (
        <select name="status" defaultValue={status ?? ""} aria-label="Status">
          <option value="">Any status</option>
          {statuses.map((s) => <option key={s} value={s}>{label(s)}</option>)}
        </select>
      )}
      {choices.map((c) => (
        <select key={c.name} name={c.name} defaultValue={c.value ?? ""} aria-label={c.all}>
          <option value="">{c.all}</option>
          {c.options.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
        </select>
      ))}
      {dates && <><label>From <input type="date" name="from" defaultValue={dates.from} /></label><label>To <input type="date" name="to" defaultValue={dates.to} /></label></>}
      <button className="button plain">Apply</button>
      {(q || status || dates?.from || dates?.to || choices.some((c) => c.value)) && <Link href={listHref(path, keep)}>Clear</Link>}
    </form>
  );
}

export interface Column<T> {
  head: string;
  cell: (row: T) => ReactNode;
  num?: boolean;
}

export function Table<T extends { id: string }>({ rows, columns, empty }: { rows: T[]; columns: Column<T>[]; empty: string }) {
  if (!rows.length) return <p className="empty">{empty}</p>;
  return (
    <div className="table-wrap">
      <table>
        <thead><tr>{columns.map((c) => <th key={c.head} className={c.num ? "num" : undefined}>{c.head}</th>)}</tr></thead>
        <tbody>{rows.map((r) => <tr key={r.id}>{columns.map((c) => <td key={c.head} className={c.num ? "num" : undefined}>{c.cell(r)}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

export function Pager({ page, path, noun, plural, values }: { page: Page<unknown>; path: string; noun: string; plural?: string; values: Record<string, string | number | undefined> }) {
  if (page.total <= page.pageSize) return page.total ? <p className="pager">{count(page.total, noun, plural)}</p> : null;
  const last = Math.ceil(page.total / page.pageSize);
  const first = (page.page - 1) * page.pageSize + 1;
  const link = (to: number, text: string) =>
    to >= 1 && to <= last ? <Link className="button plain" href={listHref(path, { ...values, page: to })}>{text}</Link> : null;
  return (
    <nav className="pager" aria-label="Pages">
      <span>{formatNumber(first)}–{formatNumber(Math.min(page.page * page.pageSize, page.total))} of {count(page.total, noun, plural)}</span>
      {link(page.page - 1, "Previous")}
      {link(page.page + 1, "Next")}
    </nav>
  );
}

export const Two = ({ title, sub }: { title: ReactNode; sub: ReactNode }) => <span className="two"><span>{title}</span><small>{sub}</small></span>;

export function Figures({ rows }: { rows: [name: string, value: string, note?: string][] }) {
  return <dl className="figures">{rows.map(([name, value, note]) => <div key={name}><dt>{name}</dt><dd>{value}{note && <small>{note}</small>}</dd></div>)}</dl>;
}

/** The first tab is the page itself; the others add ?tab= to its address. */
export function Tabs({ path, tabs, current }: { path: string; tabs: readonly { id: string; label: string }[]; current: string }) {
  return (
    <nav className="tabs" aria-label="Views">
      {tabs.map((t, i) => <Link key={t.id} href={listHref(path, { tab: i ? t.id : undefined })} scroll={false} aria-current={t.id === current ? "page" : undefined}>{t.label}</Link>)}
    </nav>
  );
}

export function NoAccess({ title }: { title: string }) {
  return <><PageHead title={title} /><section className="card"><p>Your role does not include this area. Ask a super admin if you need it.</p></section></>;
}

/** A date with a warning once it has passed, or soon will. */
export function Expiry({ date }: { date: string | null }) {
  if (!date) return "No expiry";
  const now = today();
  if (date < now) return <Status value="failed" text={`Expired ${formatDate(date)}`} />;
  const days = Math.round((Date.parse(date) - Date.parse(now)) / 86_400_000);
  return days <= 30 ? <Status value="pending" text={`${formatDate(date)}, in ${count(days, "day")}`} /> : `Until ${formatDate(date)}`;
}

export const PersonLink = ({ person }: { person: AdminPerson }) => <Two title={<Link href={`/users/${person.id}`}>{person.legalName}</Link>} sub={person.phone} />;

/** Downloads the list as it is filtered now, not only the page on screen. */
export const ExportLink = ({ list, values = {} }: { list: ExportList; values?: Record<string, string | number | undefined> }) => (
  <a className="button plain" href={listHref(`/exports/${list}`, { ...values, page: undefined })} download>Download CSV</a>
);

export const Meter = ({ percent, name }: { percent: number; name: string }) => (
  <span className="meter" role="img" aria-label={`${name}: ${percent}%`}><span style={{ width: `${Math.min(100, Math.max(0, percent))}%` }} /></span>
);

export const Days = ({ days }: { days: number[] }) => (
  <span className="days" role="img" aria-label={days.length === 7 ? "Every day" : days.map((d) => WEEKDAYS[d - 1]).join(", ")}>
    {WEEKDAYS.map((name, i) => <span key={name} className={days.includes(i + 1) ? "on" : undefined}>{name[0]}</span>)}
  </span>
);

export function Timeline({ entries, empty = "Nothing has happened yet." }: { entries: TimelineEntry[]; empty?: string }) {
  if (!entries.length) return <p className="muted">{empty}</p>;
  return (
    <ol className="timeline">
      {entries.map((e, i) => <li key={i} className={e.kind}>{e.title}<small>{formatDateTime(e.at)}{e.detail && `. ${e.detail}`}</small></li>)}
    </ol>
  );
}
