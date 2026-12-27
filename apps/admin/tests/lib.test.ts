import { expect, test } from "vitest";
import { axisSteps } from "@/components/chart";
import { bookingStages } from "@/lib/journey";
import type { AdminBookingDetail } from "@/lib/api/interride-api";
import { describeChange, describeDetail } from "@/lib/audit";
import { formatDateTime, formatNaira, lastDays, parseNaira } from "@/lib/format";
import { distanceKm, isShortRide, progressPercent, project, signalOf } from "@/lib/geo";
import { qrPath } from "@/lib/qr";
import { listHref, readList, readRange } from "@/lib/query";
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
  expect(readSettings(form)).toBe("Choose a fee type.");
  form.set("localFeeType", "percent");
  expect(readSettings(form)).toContain("liveness check on the website");
  form.set("webLiveness", "nobody");
  form.set("feeFixedKobo", "500");
  expect(readSettings(form)).toMatchObject({ feeFixedKobo: 50_000, cancelFeeRefundable: false, localFeeType: "percent", localFeeFixedKobo: 0 });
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

test("a booking's steps stop where the booking stopped", () => {
  const at = "2026-12-20T08:00:00.000Z";
  const booking = (b: object) => bookingStages({ createdAt: at, confirmedAt: null, checkedInAt: null, completedAt: null, cancelledAt: null, settlement: null, history: [], ...b } as unknown as AdminBookingDetail).map((s) => `${s.name}:${s.state}`);
  expect(booking({ status: "confirmed", confirmedAt: at })).toEqual(["Agreed:done", "Paid:done", "Checked in:next", "On the road:todo", "Arrived:todo", "Driver paid:todo"]);
  expect(booking({ status: "refunded", confirmedAt: at, cancelledAt: at })).toEqual(["Agreed:done", "Paid:done", "Refunded:stop"]);
  expect(booking({ status: "expired" })).toEqual(["Agreed:done", "Not paid in time:stop"]);
});

test("positions: distance, progress, age and place on the map", () => {
  const [lagos, abuja] = [{ lat: 6.5244, lng: 3.3792 }, { lat: 9.0765, lng: 7.3986 }];
  expect(distanceKm(lagos, abuja)).toBeGreaterThan(510);
  expect(distanceKm(lagos, abuja)).toBeLessThan(540);
  expect([progressPercent(lagos, abuja, lagos), progressPercent(lagos, abuja, abuja), progressPercent(lagos, lagos, lagos)]).toEqual([0, 100, 0]);
  expect([isShortRide({ origin: lagos, destination: abuja }), isShortRide({ origin: { lat: 9.18, lng: 7.18 }, destination: { lat: 9.03, lng: 7.6 } })]).toEqual([false, true]);
  const now = Date.parse("2026-12-20T08:00:00Z");
  expect([null, "2026-12-20T07:56:00Z", "2026-12-20T07:45:00Z", "2026-12-20T07:00:00Z"].map((t) => signalOf(t, now))).toEqual(["none", "live", "late", "lost"]);
  expect(project(lagos.lat, lagos.lng).y).toBeGreaterThan(project(abuja.lat, abuja.lng).y);
});

test("a changed field reads as words, with money in naira", () => {
  expect(describeChange({ field: "status", before: "in_progress", after: "completed" })).toBe("status: in progress → completed");
  expect(describeChange({ field: "feeFixedKobo", before: 50_000, after: null })).toBe("fee fixed: ₦500 → empty");
});

test("a range typed backwards is turned round, and a wrong date is ignored", async () => {
  expect(await readRange(Promise.resolve({ from: "2026-12-10", to: "2026-12-01" }))).toEqual({ from: "2026-12-01", to: "2026-12-10" });
  expect(await readRange(Promise.resolve({ from: "yesterday" }))).toEqual(lastDays(30));
});

test("the two-step QR code keeps its quiet zone", () => {
  const { size, path } = qrPath("otpauth://totp/Ride2Geda:a?secret=JBSWY3DPEHPK3PXP");
  expect((size - 8 - 17) % 4).toBe(0);
  expect(path.startsWith("M4 4h1v1h-1z")).toBe(true);
});
