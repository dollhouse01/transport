import { isDate, lastDays } from "@/lib/format";

export type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || undefined;

/** Reads the list controls from the address. An unknown status is ignored. */
export async function readList(params: SearchParams, statuses: readonly string[]) {
  const raw = await params;
  const status = one(raw.status);
  const page = Number(one(raw.page));
  return {
    q: one(raw.q)?.slice(0, 100),
    status: status && statuses.includes(status) ? status : undefined,
    page: Number.isInteger(page) && page > 0 ? page : 1,
  };
}

export async function readParam(params: SearchParams, name: string) {
  return one((await params)[name]);
}

/** Builds a list address, leaving out empty values and page 1. */
export function listHref(path: string, values: Record<string, string | number | undefined>) {
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(values)) if (v && !(k === "page" && v === 1)) search.set(k, String(v));
  const text = search.toString();
  return text ? `${path}?${text}` : path;
}

/** One of the listed values, or nothing. */
export async function readChoice<T extends string>(params: SearchParams, name: string, allowed: readonly T[]) {
  const value = await readParam(params, name);
  return allowed.find((a) => a === value);
}

/** From and to, in order, starting from the last `days` days. */
export async function readRange(params: SearchParams, days = 30) {
  const preset = lastDays(days);
  const [a, b] = [await readParam(params, "from"), await readParam(params, "to")];
  const from = isDate(a) ? a : preset.from;
  const to = isDate(b) ? b : preset.to;
  return from <= to ? { from, to } : { from: to, to: from };
}

/** From and to as typed, each only when it is a date. */
export async function readDates(params: SearchParams) {
  const [from, to] = [await readParam(params, "from"), await readParam(params, "to")];
  return { from: isDate(from) ? from : undefined, to: isDate(to) ? to : undefined };
}
