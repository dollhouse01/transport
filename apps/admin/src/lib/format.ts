// Nigeria has one time zone and no daylight saving, so every date is shown in it.
const zone = { timeZone: "Africa/Lagos" } as const;
const dateTime = new Intl.DateTimeFormat("en-GB", { ...zone, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const dateOnly = new Intl.DateTimeFormat("en-GB", { ...zone, day: "numeric", month: "short", year: "numeric" });
const shortDay = new Intl.DateTimeFormat("en-GB", { ...zone, day: "numeric", month: "short" });
const number = new Intl.NumberFormat("en-NG", { maximumFractionDigits: 2 });

export const formatNumber = (n: number) => number.format(n);
/** Money arrives as whole kobo and is shown in naira. */
export const formatNaira = (kobo: number) => `${kobo < 0 ? "-" : ""}₦${number.format(Math.abs(kobo) / 100)}`;

/** Reads a naira amount someone typed ("12,000", "₦500.50") as kobo. Null when it is not an amount. */
export function parseNaira(typed: string): number | null {
  const clean = typed.replace(/[₦,\s]/g, "");
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(clean)) return null;
  return Math.round(Number(clean) * 100);
}
export const formatDateTime = (iso: string) => dateTime.format(new Date(iso));
export const formatDate = (iso: string) => dateOnly.format(new Date(iso));
export const formatDay = (iso: string) => shortDay.format(new Date(iso));

export function formatAgo(iso: string, now = Date.now()) {
  const minutes = Math.round((now - Date.parse(iso)) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.round(hours / 24)} days ago`;
}

/** "3 trips", "1 trip". */
export const count = (n: number, one: string, many = `${one}s`) => `${formatNumber(n)} ${n === 1 ? one : many}`;

export const formatPercent = (value: number | null) => (value === null ? "–" : `${formatNumber(value)}%`);

const SPECIAL: Record<string, string> = { sos: "SOS", nin: "NIN", cac: "CAC registration", cac_certificate: "CAC certificate", customer_kyc: "Customer KYC", face_match: "Face match with the NIN", id_photo: "Selfie and ID photo", failed_liveness: "Failed liveness checks" };

export const providerName = (provider: string) => ({ test: "Test, not real", ride2geda: "Our own check" })[provider] ?? provider;

/** Turns a status such as "under_review" into "Under review". */
export function label(status: string) {
  const special = SPECIAL[status];
  if (special) return special;
  const text = status.replaceAll("_", " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Today and the day `days - 1` earlier, as dates in Nigerian time. */
export function lastDays(days: number, now = Date.now()) {
  const local = (ms: number) => new Date(ms + 60 * 60_000).toISOString().slice(0, 10);
  return { from: local(now - (days - 1) * 86_400_000), to: local(now) };
}

/** Today's date in Nigeria. */
export const today = (now = Date.now()) => lastDays(1, now).to;
export const isDate = (value: string | undefined): value is string => !!value && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
/** 330 → "5 h 30 min" */
export const formatDuration = (minutes: number) => [minutes >= 60 && `${Math.floor(minutes / 60)} h`, minutes % 60 > 0 && `${minutes % 60} min`].filter(Boolean).join(" ") || "0 min";
export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;
