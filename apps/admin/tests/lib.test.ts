import { expect, test } from "vitest";
import { axisSteps } from "@/components/chart";
import { describeDetail } from "@/lib/audit";
import { formatDateTime, formatNaira, lastDays, parseNaira } from "@/lib/format";
import { listHref, readList } from "@/lib/query";
import { readSettings, SETTING_RULES } from "@/lib/settings-rules";

test("naira is read and written as kobo without losing any", () => {
  expect(parseNaira("₦12,000")).toBe(1_200_000);
  expect(parseNaira("1234.56")).toBe(123_456);
  expect(parseNaira("0.29")).toBe(29);
  for (const bad of ["", "abc", "-5", "1.234", "1e5"]) expect(parseNaira(bad)).toBeNull();
  expect(formatNaira(1_200_000)).toBe("₦12,000");
  expect(formatNaira(-50)).toBe("-₦0.5");
});

test("times are Nigerian, whatever the server's zone", () => {
  expect(formatDateTime("2026-12-27T23:30:00Z")).toContain("28 Dec");
  // 23:30 UTC is already the next day in Lagos.
  expect(lastDays(7, Date.parse("2026-12-27T23:30:00Z"))).toEqual({ from: "2026-12-22", to: "2026-12-28" });
});

test("list controls survive nonsense in the address", async () => {
  expect(await readList(Promise.resolve({ status: "hacked", page: "-2", q: ["a", "b"] }), ["open"])).toEqual({ q: "a", status: undefined, page: 1 });
  expect(listHref("/x", { q: "a b", status: undefined, page: 1 })).toBe("/x?q=a+b");
});

test("settings: naira becomes kobo, and an empty box is refused rather than zero", () => {
  const form = new FormData();
  for (const [key, rule] of Object.entries(SETTING_RULES)) form.set(key, String(rule.min));
  form.set("feeType", "fixed");
  form.set("feeFixedKobo", "500");
  expect(readSettings(form)).toMatchObject({ feeFixedKobo: 50_000, cancelFeeRefundable: false });
  form.set("maxCounterOffers", "");
  expect(readSettings(form)).toContain("Counteroffers");
});

test("chart axis reaches the largest value in round steps", () => {
  for (const max of [0, 1, 7, 23, 480_000]) {
    const steps = axisSteps(max);
    expect(steps.at(-1)).toBeGreaterThanOrEqual(max);
    expect(steps.length).toBeLessThanOrEqual(6);
  }
});

test("the audit log shows what changed, not both whole records", () => {
  expect(describeDetail({ from: { feeFixedKobo: 50_000, maxCounterOffers: 3 }, to: { feeFixedKobo: 70_000, maxCounterOffers: 3 } })).toBe("fee fixed: ₦500 → ₦700");
  expect(describeDetail({ name: "Musa", reason: "Blurred" })).toBe("reason: Blurred");
});
