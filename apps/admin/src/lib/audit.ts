import { formatDateTime, formatNaira } from "@/lib/format";

// Shown in the record column instead.
const NAMES = new Set(["name", "reference", "plate", "booking"]);
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** "feeFixedKobo" → "fee fixed" */
const words = (key: string) => key.replace(/Kobo$/, "").replace(/([A-Z])/g, (c) => ` ${c.toLowerCase()}`);

function show(key: string, value: unknown) {
  if (key.endsWith("Kobo") && typeof value === "number") return formatNaira(value);
  if (typeof value === "boolean") return value ? "yes" : "no";
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

/** An audit entry's detail as a sentence. A before-and-after pair is reduced to what changed. */
export function describeDetail(detail: Record<string, unknown>): string {
  const { from, to, ...rest } = detail;
  if (isObject(from) && isObject(to)) {
    const changes = Object.keys(to).filter((k) => JSON.stringify(from[k]) !== JSON.stringify(to[k]))
      .map((k) => `${words(k)}: ${show(k, from[k])} → ${show(k, to[k])}`);
    return [...changes, describeDetail(rest)].filter(Boolean).join(", ") || "Nothing changed";
  }
  return Object.entries(detail).filter(([k]) => !NAMES.has(k)).map(([k, v]) => `${words(k)}: ${show(k, v)}`).join(", ");
}

/** One changed field: "status: in progress → completed". */
export const describeChange = ({ field, before, after }: { field: string; before: unknown; after: unknown }) => `${words(field)}: ${plain(field, before)} → ${plain(field, after)}`;

function plain(field: string, value: unknown): string {
  if (value === null || value === undefined || value === "") return "empty";
  if (Array.isArray(value)) return value.length ? value.map((v) => plain(field, v)).join(", ") : "none";
  if (isObject(value)) return String(value.name ?? value.legalName ?? value.plateNumber ?? value.type ?? JSON.stringify(value));
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}T/.test(value)) return formatDateTime(value);
  return typeof value === "string" && /^[a-z]+(_[a-z]+)*$/.test(value) ? value.replaceAll("_", " ") : show(field, value);
}

const PATHS: Record<string, string> = {
  user: "/users", driver: "/users", customer_kyc: "/users", trip: "/trips", booking: "/bookings", ticket: "/support", vehicle: "/vehicles", company: "/companies", bus: "/buses", terminal: "/terminals", kyc: "/kyc", wallet: "/wallets",
  payment: "/payments",
};
const LISTS: Record<string, string> = { settings: "/settings", schedule: "/schedules", promotion: "/promotions", admin: "/admins", approval: "/approvals" };

/** Where to read about a record named by the audit log or the change log. */
export const targetHref = (type: string, id: string | null) => (PATHS[type] && id ? `${PATHS[type]}/${encodeURIComponent(id)}` : LISTS[type]);
