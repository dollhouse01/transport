import type { AdvancedAnalytics, PaymentsSummary, SearchHit, TimelineEntry } from "../interride-api";
import { ApiFailure, EXPORT_LISTS, type AdminApi, type ListQuery } from "../contract";
import { formatNaira } from "@/lib/format";
import type { Permission } from "@/lib/permissions";
import { can } from "@/lib/permissions";
import { PAID } from "./api";
import { matches, paginate, within } from "./helpers";
import type { Tools } from "./operations";
import { person } from "./seed";

const DAY = 86_400_000;
const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
const percent = (part: number, whole: number) => (whole ? Math.round((part / whole) * 1000) / 10 : null);
const dateOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const newest = (a: string | null, b: string | null) => (b ?? "").localeCompare(a ?? "");

/** Lists, stories, search and figures worked out from the sample records. */
export function insightApi({ admin, db, need, reasonNeeded, find, stamp, log }: Tools) {
  const { ops } = db;

  const customers = (query: ListQuery & { kycStatus?: string; sort?: string }) => {
    const wallets = new Map(ops.wallets.map((w) => [w.owner.id, w.balanceKobo + w.creditKobo]));
    const paid = Map.groupBy(db.bookings.filter((b) => PAID.has(b.status)), (b) => b.passenger.id);
    return db.users.filter((u) => u.driverStatus === "not_submitted" || paid.has(u.id)).map((u) => {
      const mine = paid.get(u.id) ?? [];
      return {
        id: u.id, legalName: u.legalName, phone: u.phone, email: u.email, status: u.status, kycStatus: u.kyc.status, isDriver: u.driverStatus !== "not_submitted", bookings: mine.length,
        spentKobo: sum(mine.map((b) => b.totalKobo - b.refundedKobo)), walletKobo: wallets.get(u.id) ?? 0, lastBookingAt: mine.map((b) => b.createdAt).sort().at(-1) ?? null, createdAt: u.createdAt,
      };
    }).filter((c) => (!query.kycStatus || c.kycStatus === query.kycStatus) && matches(query, c.status, c.legalName, c.phone, c.email))
      .sort((a, b) => query.sort === "spent" ? b.spentKobo - a.spentKobo : query.sort === "bookings" ? b.bookings - a.bookings : query.sort === "last_booking" ? newest(a.lastBookingAt, b.lastBookingAt) : newest(a.createdAt, b.createdAt));
  };

  const drivers = (query: ListQuery & { driverStatus?: string; companyId?: string; sort?: string }) =>
    db.users.filter((u) => u.driverStatus !== "not_submitted").map((u) => {
      const trips = db.trips.filter((t) => t.driver.id === u.id);
      const company = ops.companies.find((c) => c.drivers.some((d) => d.id === u.id));
      return {
        id: u.id, legalName: u.legalName, phone: u.phone, status: u.status, driverStatus: u.driverStatus, rating: u.rating, reviewCount: ops.reviews.filter((r) => r.reviewee.id === u.id && !r.hidden).length, vehicles: u.vehicles.length,
        company: company ? { id: company.id, name: company.name } : null, completedTrips: trips.filter((t) => t.status === "completed").length, cancelledTrips: trips.filter((t) => t.status === "cancelled").length,
        earnedKobo: sum(db.settlements.filter((s) => s.driver.id === u.id && s.status === "paid").map((s) => s.amountKobo)), licenceExpiresOn: u.driver.licenceExpiresOn!,
        lastTripAt: trips.filter((t) => t.startedAt).map((t) => t.departureAt).sort().at(-1) ?? null, submittedAt: u.driver.submittedAt!,
      };
    }).filter((d) => (!query.driverStatus || d.driverStatus === query.driverStatus) && (!query.companyId || d.company?.id === query.companyId) && matches(query, d.status, d.legalName, d.phone))
      .sort((a, b) => query.sort === "trips" ? b.completedTrips - a.completedTrips : query.sort === "rating" ? (b.rating ?? 0) - (a.rating ?? 0) : query.sort === "earned" ? b.earnedKobo - a.earnedKobo : newest(a.submittedAt, b.submittedAt));

  const api = {
    async customers(query) {
      return paginate(customers(query), query);
    },
    async drivers(query) {
      return paginate(drivers(query), query);
    },
    async notes(userId) {
      return ops.notes.get(userId) ?? [];
    },
    async addNote(userId, body) {
      need("users.write");
      if (!body.trim()) throw new ApiFailure("Write the note first.", 400);
      const user = find(db.users, userId);
      ops.notes.set(userId, [{ id: crypto.randomUUID(), adminName: admin.name, body: body.trim(), createdAt: stamp() }, ...(ops.notes.get(userId) ?? [])]);
      log("user.note", "user", userId, { name: user.legalName });
    },
    async uploadFile(file) {
      need("verification.write");
      return { id: `file-${crypto.randomUUID()}`, purpose: "evidence" as const, mimeType: file.type, sizeBytes: file.size, createdAt: stamp() };
    },

    async tripTimeline(id) {
      const trip = db.trips.find((t) => t.id === id);
      if (!trip) return [];
      const list: TimelineEntry[] = [{ at: trip.createdAt, kind: "trip", title: "Trip published", detail: `${trip.seatsTotal} seats at ${formatNaira(trip.farePerSeatKobo)}` }];
      for (const b of db.bookings.filter((x) => x.tripId === id)) {
        if (b.confirmedAt) list.push({ at: b.confirmedAt, kind: "booking", title: "Booking confirmed", detail: `${b.reference}, ${b.passenger.legalName}` });
        if (b.cancelledAt) list.push({ at: b.cancelledAt, kind: "booking", title: "Booking cancelled", detail: `${b.reference}, ${b.passenger.legalName}` });
      }
      if (trip.startedAt) list.push({ at: trip.startedAt, kind: "trip", title: "Journey started", detail: null });
      if (trip.completedAt) list.push({ at: trip.completedAt, kind: "trip", title: "Journey completed", detail: null });
      if (trip.cancelledAt) list.push({ at: trip.cancelledAt, kind: "trip", title: "Trip cancelled", detail: trip.cancelReason });
      for (const t of db.tickets.filter((x) => x.tripId === id)) list.push({ at: t.createdAt, kind: "ticket", title: t.subject, detail: t.reference });
      return list.sort((a, b) => a.at.localeCompare(b.at));
    },
    async bookingTimeline(id) {
      const booking = db.bookings.find((b) => b.id === id);
      if (!booking) return [];
      const list: TimelineEntry[] = [];
      const negotiation = db.negotiations.find((n) => n.id === booking.negotiationId);
      for (const o of negotiation?.offers ?? []) list.push({ at: o.createdAt, kind: "offer", title: `${o.by === "passenger" ? "Passenger" : "Driver"} offered ${formatNaira(o.amountPerSeatKobo)} a seat`, detail: null });
      const NAMES: Partial<Record<string, string>> = { awaiting_payment: "Seats held, waiting for payment", confirmed: "Booking confirmed", checked_in: "Passenger checked in", in_progress: "Journey started", completed: "Arrival confirmed", disputed: "Passenger opened a dispute", no_show: "Marked as a no-show" };
      for (const h of db.history.get(id) ?? []) list.push({ at: h.createdAt, kind: h.status === "checked_in" || h.status === "in_progress" ? "trip" : "booking", title: NAMES[h.status] ?? h.status.replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase()), detail: h.note });
      const payments = db.payments.filter((p) => p.bookingId === id);
      for (const p of payments) list.push({ at: p.paidAt ?? p.createdAt, kind: "payment", title: p.paidAt ? `Paid ${formatNaira(p.amountKobo)}` : `Payment ${p.status}`, detail: p.failureReason ?? p.reference });
      for (const r of db.refunds.filter((r) => payments.some((p) => p.id === r.paymentId))) list.push({ at: r.createdAt, kind: "refund", title: `Refund of ${formatNaira(r.amountKobo)} asked for`, detail: r.reason });
      const payout = db.settlements.find((s) => s.bookingId === id);
      if (payout?.paidAt) list.push({ at: payout.paidAt, kind: "payout", title: `Driver paid ${formatNaira(payout.amountKobo)}`, detail: payout.gatewayReference });
      for (const t of db.tickets.filter((x) => x.bookingId === id)) list.push({ at: t.createdAt, kind: "ticket", title: t.subject, detail: t.reference });
      for (const r of ops.reviews.filter((x) => x.bookingId === id)) list.push({ at: r.createdAt, kind: "review", title: `Passenger gave ${r.rating} of 5`, detail: r.comment });
      return list.sort((a, b) => a.at.localeCompare(b.at));
    },

    async releaseSettlements(ids) {
      need("payments.write");
      if (!ids.length || ids.length > 50) throw new ApiFailure("Choose from 1 to 50 payouts.", 400);
      return {
        results: ids.map((id) => {
          const s = db.settlements.find((x) => x.id === id);
          if (!s || (s.status !== "ready" && s.status !== "failed")) return { id, settlement: null, error: "Only a ready or failed settlement can be released." };
          Object.assign(s, { status: "processing", failureReason: null });
          log("settlement.release", "settlement", id, { booking: s.bookingReference, amountKobo: s.amountKobo });
          return { id, settlement: s, error: null };
        }),
      };
    },
    async paymentsSummary(from, to): Promise<PaymentsSummary> {
      need("payments.read");
      const inside = within(from, to);
      const rows = db.payments.filter((p) => inside(p.createdAt));
      const failed = rows.filter((p) => p.status === "failed");
      const moved = (type: string, on: (at: string) => boolean) => Math.abs(sum(db.ledger.filter((l) => l.type === type && on(l.createdAt)).map((l) => l.amountKobo)));
      const byDay = [];
      for (let d = Date.parse(from); d <= Date.parse(to); d += DAY) {
        const date = dateOf(d);
        const on = (at: string) => at.startsWith(date);
        byDay.push({ date, collectedKobo: moved("payment", on), refundedKobo: moved("refund", on), paidOutKobo: moved("payout", on) });
      }
      const reasons = Map.groupBy(failed, (p) => p.failureReason ?? "Not given");
      const successful = rows.filter((p) => p.paidAt).length;
      const spent = (bucket: string) => -sum([...ops.entries.values()].flat().filter((e) => e.bucket === bucket && (e.type === "booking_payment" || e.type === "booking_released") && inside(e.createdAt)).map((e) => e.amountKobo));
      return {
        from, to, attempts: rows.length, successful, failed: failed.length, successPercent: percent(successful, successful + failed.length), collectedKobo: moved("payment", inside), refundedKobo: moved("refund", inside),
        paidOutKobo: moved("payout", inside), topUpsKobo: moved("top_up", inside), walletBalanceSpentKobo: spent("balance") || 0, walletCreditSpentKobo: spent("credit") || 0,
        feesKobo: sum(db.bookings.filter((b) => PAID.has(b.status) && inside(b.createdAt)).map((b) => b.feeKobo - Math.max(0, b.refundedKobo - b.fareTotalKobo))),
        byDay, failureReasons: [...reasons].map(([reason, list]) => ({ reason, count: list.length })),
      };
    },

    async advancedAnalytics(from, to): Promise<AdvancedAnalytics> {
      const length = Date.parse(to) - Date.parse(from) + DAY;
      const previous = { from: dateOf(Date.parse(from) - length), to: dateOf(Date.parse(from) - DAY) };
      const figures = (inside: (at: string) => boolean) => {
        const paid = db.bookings.filter((b) => b.confirmedAt && inside(b.confirmedAt));
        return {
          new_customers: db.users.filter((u) => inside(u.createdAt)).length, active_customers: new Set(paid.map((b) => b.passenger.id)).size,
          active_drivers: new Set(db.trips.filter((t) => t.startedAt && inside(t.startedAt)).map((t) => t.driver.id)).size, paid_bookings: paid.length,
          collected: sum(paid.map((b) => b.totalKobo - b.refundedKobo)), fees: sum(paid.map((b) => b.feeKobo - Math.max(0, b.refundedKobo - b.fareTotalKobo))),
        };
      };
      const inside = within(from, to);
      const [now, before] = [figures(inside), figures(within(previous.from, previous.to))];
      const paid = db.bookings.filter((b) => b.confirmedAt && inside(b.confirmedAt));
      const opened = db.negotiations.filter((n) => inside(n.createdAt));
      const agreed = opened.filter((n) => n.status === "accepted");
      const bookingOf = new Map(db.bookings.map((b) => [b.id, b]));
      const became = agreed.map((n) => (n.bookingId ? bookingOf.get(n.bookingId) : undefined)).filter((b) => b && PAID.has(b.status));
      const departed = db.trips.filter((t) => t.startedAt && inside(t.departureAt));
      const heat = new Map<string, number>();
      for (const b of paid) {
        const local = new Date(Date.parse(b.confirmedAt!) + 3_600_000);
        const key = `${local.getUTCDay() || 7}-${local.getUTCHours()}`;
        heat.set(key, (heat.get(key) ?? 0) + 1);
      }
      const byCustomer = Map.groupBy(paid, (b) => b.passenger.id);
      const byDriver = Map.groupBy(paid.filter((b) => b.status === "completed"), (b) => b.driver.id);
      // Customers by the month they first paid.
      const months = Map.groupBy(db.bookings.filter((b) => b.confirmedAt), (b) => b.passenger.id);
      const monthNumber = (at: string) => Number(at.slice(0, 4)) * 12 + Number(at.slice(5, 7)) - 1;
      const cohorts = new Map<number, number[][]>();
      for (const list of months.values()) {
        const paidIn = [...new Set(list.map((b) => monthNumber(b.confirmedAt!)))].sort((a, b) => a - b);
        cohorts.set(paidIn[0]!, [...(cohorts.get(paidIn[0]!) ?? []), paidIn]);
      }
      const thisMonth = monthNumber(stamp());
      const cancelled = db.bookings.filter((b) => b.cancelledAt && inside(b.cancelledAt)).map((b) => (db.trips.find((t) => t.id === b.tripId)?.cancelledAt ? ("driver" as const) : ("passenger" as const)));
      return {
        from, to, previous, headline: (Object.keys(now) as (keyof typeof now)[]).map((name) => ({ name, value: now[name], previous: before[name] })),
        funnel: { negotiations: opened.length, accepted: agreed.length, paid: became.length, completed: became.filter((b) => b!.status === "completed").length },
        seatFillPercent: percent(sum(departed.map((t) => t.seatsTotal - t.seatsAvailable)), sum(departed.map((t) => t.seatsTotal))),
        averageDiscountPercent: agreed.length ? Math.round((sum(agreed.map((n) => 100 - (n.currentAmountPerSeatKobo / n.listedFarePerSeatKobo) * 100)) / agreed.length) * 10) / 10 : null,
        heatmap: [...heat].map(([key, bookings]) => ({ weekday: Number(key.split("-")[0]), hour: Number(key.split("-")[1]), bookings })),
        topCustomers: [...byCustomer.values()].map((l) => ({ customer: person(l[0]!.passenger), bookings: l.length, spentKobo: sum(l.map((b) => b.totalKobo - b.refundedKobo)) })).sort((a, b) => b.spentKobo - a.spentKobo).slice(0, 10),
        topDrivers: [...byDriver.values()].map((l) => ({
          driver: person(l[0]!.driver), completedTrips: new Set(l.map((b) => b.tripId)).size, seatsSold: sum(l.map((b) => b.seats)), faresKobo: sum(l.map((b) => b.fareTotalKobo)), rating: db.users.find((u) => u.id === l[0]!.driver.id)?.rating ?? null,
        })).sort((a, b) => b.faresKobo - a.faresKobo).slice(0, 10),
        retention: [...cohorts].sort(([a], [b]) => a - b).map(([month, people]) => ({
          month: `${Math.floor(month / 12)}-${String((month % 12) + 1).padStart(2, "0")}`, customers: people.length,
          returned: Array.from({ length: thisMonth - month }, (_, i) => people.filter((p) => p.includes(month + i + 1)).length),
        })),
        cancellations: [...Map.groupBy(cancelled, (by) => by)].map(([by, list]) => ({ by, count: list.length })),
      };
    },

    async search(q) {
      if (q.trim().length < 2) throw new ApiFailure("Type at least two characters.", 400);
      const has = (...fields: (string | null | undefined)[]) => matches({ q }, "", ...fields);
      const allowed = (permission: Permission, hits: () => SearchHit[]) => (can(admin.role, permission) ? hits() : []);
      return [
        ...db.bookings.filter((b) => has(b.reference)).map((b): SearchHit => ({ type: "booking", id: b.id, title: b.reference, detail: `${b.route}, ${b.passenger.legalName}` })),
        ...db.users.filter((u) => has(u.legalName, u.phone, u.email)).map((u): SearchHit => ({ type: "user", id: u.id, title: u.legalName, detail: u.phone })),
        ...allowed("verification.read", () => [
          ...db.users.flatMap((u) => u.vehicles.filter((v) => has(v.plateNumber)).map((v): SearchHit => ({ type: "vehicle", id: v.id, title: v.plateNumber, detail: `${v.make} ${v.model}, ${u.legalName}` }))),
          ...ops.companies.filter((c) => has(c.name, c.rcNumber)).map((c): SearchHit => ({ type: "company", id: c.id, title: c.name, detail: c.rcNumber })),
          ...ops.buses.filter((b) => has(b.plateNumber)).map((b): SearchHit => ({ type: "bus", id: b.id, title: b.plateNumber, detail: `${b.make} ${b.model}, ${b.company.name}` })),
          ...ops.terminals.filter((t) => has(t.name)).map((t): SearchHit => ({ type: "terminal", id: t.id, title: t.name, detail: t.city.name })),
        ]),
        ...allowed("tickets.read", () => db.tickets.filter((t) => has(t.reference, t.subject)).map((t): SearchHit => ({ type: "ticket", id: t.id, title: t.subject, detail: t.reference }))),
        ...allowed("payments.read", () => db.payments.filter((p) => has(p.reference)).map((p): SearchHit => ({ type: "payment", id: p.id, title: p.reference, detail: `Booking ${p.bookingReference}` }))),
      ].slice(0, 20);
    },

    async exportList(list, query) {
      if (!EXPORT_LISTS.includes(list)) throw new ApiFailure("This list can't be downloaded.", 404);
      if (["payments", "settlements", "ledger", "wallet-entries"].includes(list)) need("payments.read");
      const keep = (status: string, ...fields: (string | null)[]) => matches(query, status, ...fields);
      const rows: object[] = {
        customers: () => customers(query), drivers: () => drivers(query), bookings: () => db.bookings.filter((b) => keep(b.status, b.reference, b.route, b.passenger.legalName, b.driver.legalName)),
        trips: () => db.trips.filter((t) => keep(t.status, t.driver.legalName, t.vehicle.plateNumber)), payments: () => db.payments.filter((p) => keep(p.status, p.reference, p.bookingReference, p.passenger.legalName)),
        settlements: () => db.settlements.filter((s) => keep(s.status, s.bookingReference, s.driver.legalName)), ledger: () => db.ledger.filter((l) => within(query.from, query.to)(l.createdAt)),
        "wallet-entries": () => [...ops.entries].flatMap(([walletId, list]) => list.map((e) => ({ walletId, ...e }))),
      }[list]().slice(0, 10_000);
      const cell = (value: unknown) => {
        const v = value as { legalName?: string; name?: string } | null;
        const text = String(typeof v === "object" ? (v?.legalName ?? v?.name ?? "") : v);
        // A leading = + - or @ would run as a formula in a spreadsheet.
        return `"${(typeof value === "string" && /^[=+\-@]/.test(text) ? `'${text}` : text).replaceAll('"', '""')}"`;
      };
      const keys = Object.keys(rows[0] ?? {}).filter((k) => !Array.isArray((rows[0] as Record<string, unknown>)[k]));
      log("export", list, null, { rows: rows.length });
      const text = [keys.join(","), ...rows.map((r) => keys.map((k) => cell((r as Record<string, unknown>)[k])).join(","))].join("\r\n");
      return new Response(text, { headers: { "content-type": "text/csv; charset=utf-8" } });
    },
  } satisfies Partial<AdminApi>;
  return api;
}
