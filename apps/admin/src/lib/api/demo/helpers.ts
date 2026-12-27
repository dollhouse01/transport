import type { Page } from "../interride-api";
import type { ListQuery } from "../contract";

export function paginate<T>(items: T[], { page = 1, pageSize = 20 }: ListQuery): Page<T> {
  return { items: items.slice((page - 1) * pageSize, page * pageSize), total: items.length, page, pageSize };
}

export function matches(query: ListQuery, status: string, ...fields: (string | null | undefined)[]) {
  if (query.status && query.status !== status) return false;
  const q = query.q?.trim().toLowerCase();
  return !q || fields.some((f) => f?.toLowerCase().includes(q));
}

/** Whether a time falls between two dates, both included. */
export const within = (from = "0000", to = "9999") => (at: string) => at.slice(0, 10) >= from && at.slice(0, 10) <= to;
