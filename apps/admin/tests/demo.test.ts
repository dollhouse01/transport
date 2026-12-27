import { beforeEach, expect, test } from "vitest";
import type { AdminApi } from "@/lib/api/contract";
import { buildDemoStore, demoApi, type DemoStore } from "@/lib/api/demo/api";
import { demoAdmins } from "@/lib/api/demo/seed";

let db: DemoStore;
let api: AdminApi;
const as = (role: string) => demoApi(demoAdmins().find((a) => a.role === role)!, db);
beforeEach(() => { db = buildDemoStore(); api = as("super_admin"); });

/** Every booking's money must agree with the ledger, before and after any change. */
function checkMoney() {
  for (const b of db.bookings) {
    const moves = db.ledger.filter((l) => l.bookingId === b.id);
    const refunds = moves.filter((l) => l.type === "refund").reduce((s, l) => s - l.amountKobo, 0);
    expect(refunds, b.reference).toBe(b.refundedKobo);
    // What the wallet paid never went through the gateway, so Ride2Geda adds it.
    expect(moves.reduce((s, l) => s + l.amountKobo, b.fromWalletKobo), b.reference).toBeGreaterThanOrEqual(0);
  }
}

test("sample data keeps the platform's own rules", () => {
  checkMoney();
  for (const t of db.trips) expect(t.seatsAvailable).toBeGreaterThanOrEqual(0);
  for (const n of db.negotiations) {
    expect(n.countersUsed).toBeLessThanOrEqual(3);
    expect(n.offers).toHaveLength(n.countersUsed + 1);
    n.offers.forEach((o, i) => expect(o.by).toBe(i % 2 ? "driver" : "passenger"));
    expect(n.offers[0]!.amountPerSeatKobo).toBeGreaterThanOrEqual(n.listedFarePerSeatKobo / 2);
  }
  for (const s of ["pending_response", "counteroffered", "exhausted"]) expect(db.negotiations.some((n) => n.status === s), s).toBe(true);
  for (const s of ["disputed", "no_show", "confirmed", "refund_pending"]) expect(db.bookings.some((b) => b.status === s), s).toBe(true);
});

test("a short ride is one between two areas of the same city, with its own fee", () => {
  const local = db.trips.filter((t) => t.scope === "local");
  expect(local.length).toBeGreaterThan(0);
  for (const t of db.trips) expect(t.scope === "local", t.id).toBe(t.origin.metro !== null && t.origin.metro === t.destination.metro);
  for (const b of db.bookings) expect(b.feeKobo).toBe(local.some((t) => t.id === b.tripId) ? db.settings.localFeeFixedKobo : db.settings.feeFixedKobo);
});

test("cancelling a trip refunds paid passengers in full and closes its negotiations", async () => {
  const booking = db.bookings.find((b) => b.status === "confirmed")!;
  await api.cancelTrip(booking.tripId, "Vehicle fault");
  expect(await api.booking(booking.id)).toMatchObject({ status: "refunded", refundedKobo: booking.totalKobo, settlement: { status: "cancelled" } });
  expect(db.negotiations.some((n) => n.tripId === booking.tripId && n.expiresAt)).toBe(false);
  checkMoney();
  await expect(api.cancelTrip(booking.tripId, "Again")).rejects.toThrow();
});

test("a partial dispute refund leaves the driver the rest of the fare", async () => {
  const b = db.bookings.find((x) => x.status === "disputed")!;
  await api.resolveDispute(b.id, { outcome: "refund", refundKobo: 100_000, note: "Dropped off early" });
  expect(await api.booking(b.id)).toMatchObject({ status: "completed", settlement: { status: "ready", amountKobo: b.fareTotalKobo - 100_000 } });
  checkMoney();
});

test("nobody is refunded twice or after the driver was paid", async () => {
  const paidOut = db.settlements.find((s) => s.status === "paid")!;
  const payment = db.payments.find((p) => p.bookingId === paidOut.bookingId)!;
  await expect(api.refundPayment(payment.id, { reason: "x" })).rejects.toThrow(/already been paid/);
  const open = db.payments.find((p) => db.settlements.some((s) => s.bookingId === p.bookingId && s.status === "pending"))!;
  await expect(api.refundPayment(open.id, { reason: "x", amountKobo: open.amountKobo + 1 })).rejects.toThrow();
  await api.refundPayment(open.id, { reason: "x" });
  await expect(api.refundPayment(open.id, { reason: "x" })).rejects.toThrow();
  checkMoney();
});

test("a refund under review is settled once", async () => {
  const refund = db.refunds.find((r) => r.status === "needs_review")!;
  await api.resolveRefund(refund.id, { outcome: "refunded" });
  checkMoney();
  await expect(api.resolveRefund(refund.id, { outcome: "retry" })).rejects.toThrow();
});

test("an expired licence can't be approved, and a rejection needs a reason", async () => {
  const expired = db.users.find((u) => u.driverStatus === "pending" && u.driver.licenceExpiresOn! < new Date().toISOString().slice(0, 10))!;
  await expect(api.decideDriver(expired.id, { decision: "approve" })).rejects.toThrow(/expired/);
  await expect(api.decideDriver(expired.id, { decision: "reject", reason: " " })).rejects.toThrow(/reason/);
  expect(expired.driverStatus).toBe("pending");
});

test("roles can only do their own work, and changes are logged", async () => {
  const driver = db.users.find((u) => u.driverStatus === "pending" && u.driver.licenceExpiresOn! > "2027")!;
  await expect(as("finance").decideDriver(driver.id, { decision: "approve" })).rejects.toMatchObject({ status: 403 });
  await expect(as("finance").vehicles({})).rejects.toMatchObject({ status: 403 });
  await expect(as("verifier").payments({})).rejects.toMatchObject({ status: 403 });
  await expect(as("support").saveSettings({ feePercent: 9 })).rejects.toMatchObject({ status: 403 });
  await as("verifier").decideDriver(driver.id, { decision: "approve" });
  expect((await api.audit({})).items[0]).toMatchObject({ action: "driver.approve", targetId: driver.id, admin: { name: "Demo Verifier" } });
});
