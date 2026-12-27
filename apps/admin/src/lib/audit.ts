import { formatNaira } from "@/lib/format";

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
