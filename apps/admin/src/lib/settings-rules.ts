import type { Settings } from "@/lib/api/interride-api";

export type NumberSetting = { [K in keyof Settings]: Settings[K] extends number ? K : never }[keyof Settings];

export interface SettingRule {
  label: string;
  hint: string;
  min: number;
  max: number;
  unit: string;
}

/** Rules that long trips and short rides each have. A short ride keeps its own under `local…`. */
const TRIP_RULES = {
  feeFixedKobo: { label: "Fixed fee", hint: "Added once to each booking. Used when the fee type is fixed.", min: 0, max: 20_000, unit: "₦" },
  feePercent: { label: "Percentage fee", hint: "Share of the fare. Used when the fee type is a percentage.", min: 0, max: 50, unit: "%" },
  minOfferPercent: { label: "Lowest opening offer", hint: "Share of the listed fare a passenger must offer at least.", min: 1, max: 100, unit: "%" },
  offerExpiryMinutes: { label: "Offer expiry", hint: "How long an offer waits for an answer before it closes.", min: 5, max: 2880, unit: "minutes" },
  paymentWindowMinutes: { label: "Payment window", hint: "How long seats are held for payment after a fare is accepted.", min: 5, max: 240, unit: "minutes" },
  cancelFullRefundHoursBefore: { label: "Full refund until", hint: "Cancelling at least this long before departure returns the whole fare.", min: 0, max: 168, unit: "hours before" },
  cancelLateRefundPercent: { label: "Late refund", hint: "Share of the fare returned when a passenger cancels later than that.", min: 0, max: 100, unit: "%" },
  noShowGraceMinutes: { label: "No-show grace period", hint: "How long after departure a driver must wait before marking a no-show.", min: 0, max: 240, unit: "minutes" },
} satisfies Partial<Record<NumberSetting, SettingRule>>;

type LocalName<K extends string> = `local${Capitalize<K>}`;
export type TripRule = keyof typeof TRIP_RULES;
export const localName = <K extends string>(name: K) => `local${name.charAt(0).toUpperCase()}${name.slice(1)}` as LocalName<K>;
const LOCAL_RULES = Object.fromEntries(Object.entries(TRIP_RULES).map(([k, rule]) => [localName(k), { ...rule, label: `${rule.label} (short rides)` }])) as Record<LocalName<TripRule>, SettingRule>;

/** Limits are in the unit shown on screen: naira for the fee, not kobo. */
export const SETTING_RULES: Record<NumberSetting, SettingRule> = {
  ...TRIP_RULES,
  ...LOCAL_RULES,
  maxCounterOffers: { label: "Counteroffers", hint: "Allowed in total after the passenger's opening offer.", min: 1, max: 10, unit: "counters" },
  maxNegotiationsPerTrip: { label: "Negotiations per trip", hint: "How many times one passenger can start again on the same trip.", min: 1, max: 10, unit: "tries" },
  completionTimeoutHours: { label: "Arrival confirmation", hint: "If the passenger says nothing for this long, the journey counts as completed.", min: 1, max: 168, unit: "hours" },
  refundApprovalAboveKobo: { label: "Refunds needing approval", hint: "A refund an administrator sends above this amount waits for a second administrator.", min: 0, max: 5_000_000, unit: "₦" },
  walletLimitKobo: { label: "Wallet limit", hint: "The most money a customer may keep in their wallet.", min: 0, max: 5_000_000, unit: "₦" },
  walletLimitVerifiedKobo: { label: "Wallet limit after KYC", hint: "The same, once the customer's identity is approved.", min: 0, max: 10_000_000, unit: "₦" },
};

/** These are typed in naira and kept in kobo. */
export const inNaira = (name: string) => name.endsWith("Kobo");
export const SETTING_SWITCHES = {
  cancelFeeRefundable: "Also return the booking fee when a passenger cancels",
  localCancelFeeRefundable: "Also return the booking fee when a passenger cancels a short ride",
  customerKycRequired: "A customer needs approved KYC before making an offer or booking",
  autoNinCheck: "Check a NIN with the provider as soon as it is submitted, when the person agreed",
  livenessRequired: "A selfie must come from a liveness check in the app, for customers and drivers",
  walletTopUpsEnabled: "Customers can add money to their wallet",
} as const;

export const WEB_LIVENESS: Record<Settings["webLiveness"], string> = { nobody: "Nobody, only in the app", passengers: "Passengers only", everyone: "Passengers and drivers" };

/** Reads the settings form. Returns the problem instead when a value can't be used. */
export function readSettings(form: FormData): Settings | string {
  const numbers = {} as Record<NumberSetting, number>;
  for (const [key, rule] of Object.entries(SETTING_RULES) as [NumberSetting, SettingRule][]) {
    const typed = String(form.get(key) ?? "").trim();
    // An empty box is not zero.
    const value = typed === "" ? NaN : Number(typed);
    if (!Number.isInteger(value) || value < rule.min || value > rule.max) {
      return `${rule.label} must be a whole number from ${rule.min.toLocaleString("en-NG")} to ${rule.max.toLocaleString("en-NG")}.`;
    }
    numbers[key] = inNaira(key) ? value * 100 : value;
  }
  const [feeType, localFeeType] = [form.get("feeType"), form.get("localFeeType")];
  if ((feeType !== "fixed" && feeType !== "percent") || (localFeeType !== "fixed" && localFeeType !== "percent")) return "Choose a fee type.";
  const webLiveness = (Object.keys(WEB_LIVENESS) as Settings["webLiveness"][]).find((w) => w === form.get("webLiveness"));
  if (!webLiveness) return "Choose who may do the liveness check on the website.";
  const switches = Object.fromEntries(Object.keys(SETTING_SWITCHES).map((k) => [k, form.has(k)])) as Record<keyof typeof SETTING_SWITCHES, boolean>;
  return { ...numbers, feeType, localFeeType, webLiveness, ...switches };
}
