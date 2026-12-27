import type {
  Admin, AdminBooking, AdminNegotiation, AdminPayment, AdminPerson, AdminSettlement, AdminTicketDetail, AdminTrip,
  AdminUserDetail, AuditEntry, BankAccount, BookingEvent, BookingStatus, City, LedgerEntry, NegotiationStatus, Offer,
  PaymentStatus, Refund, Settings, TripStatus, Vehicle, VerificationStatus,
} from "../interride-api";

// Invented people, plates and references in the shapes of the API contract.
// Everything comes from a fixed seed placed around "now", so it always looks
// like a pilot that is running today.

export interface DemoData {
  users: AdminUserDetail[];
  trips: AdminTrip[];
  negotiations: AdminNegotiation[];
  bookings: AdminBooking[];
  history: Map<string, BookingEvent[]>;
  payments: AdminPayment[];
  refunds: Refund[];
  settlements: AdminSettlement[];
  ledger: LedgerEntry[];
  tickets: AdminTicketDetail[];
  audit: AuditEntry[];
  admins: Admin[];
  settings: Settings;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const DEMO_SETTINGS: Settings = {
  feeType: "fixed", feeFixedKobo: 50_000, feePercent: 5, maxCounterOffers: 3, minOfferPercent: 50, offerExpiryMinutes: 120,
  paymentWindowMinutes: 15, maxNegotiationsPerTrip: 3, cancelFullRefundHoursBefore: 24, cancelLateRefundPercent: 50,
  cancelFeeRefundable: false, noShowGraceMinutes: 30, completionTimeoutHours: 24, customerKycRequired: false, autoNinCheck: false, livenessRequired: false, webLiveness: "passengers",
  localFeeType: "fixed", localFeeFixedKobo: 10_000, localFeePercent: 5, localMinOfferPercent: 50, localOfferExpiryMinutes: 30, localPaymentWindowMinutes: 10,
  localCancelFullRefundHoursBefore: 1, localCancelLateRefundPercent: 50, localCancelFeeRefundable: false, localNoShowGraceMinutes: 10,
  walletTopUpsEnabled: false, walletLimitKobo: 5_000_000, walletLimitVerifiedKobo: 30_000_000, refundApprovalAboveKobo: 3_000_000,
};

export const demoAdmins = (now = Date.now()): Admin[] => (
  [["demo-super", "Demo Super Admin", "super"], ["demo-verifier", "Demo Verifier", "verifier"], ["demo-finance", "Demo Finance", "finance"], ["demo-support", "Demo Support", "support"]] as const
).map(([id, name, short]) => ({
  id, name, email: `${short}@example.com`, role: short === "super" ? "super_admin" : short, active: true, twoStep: false,
  lastLoginAt: new Date(now - 3 * HOUR).toISOString(), createdAt: new Date(now - 95 * DAY).toISOString(),
}));

const FIRST = ["Amaka", "Musa", "Grace", "Ibrahim", "Tunde", "Ngozi", "Yakubu", "Funke", "Emeka", "Halima", "Terna", "Blessing", "Sani", "Chidi", "Zainab", "Femi", "Doose", "Uche", "Bello", "Ada"];
const LAST = ["Okafor", "Abdullahi", "Orjime", "Suleiman", "Adeyemi", "Eze", "Danjuma", "Balogun", "Nwosu", "Garba", "Iorfa", "Akande", "Lawal", "Obi"];
const CARS: [string, string, number][] = [["Toyota", "Camry", 4], ["Honda", "Accord", 4], ["Toyota", "Sienna", 6], ["Toyota", "Corolla", 4], ["Kia", "Sportage", 4], ["Lexus", "RX 350", 4], ["Peugeot", "508", 4]];
const COLOURS = ["Silver", "Black", "Grey", "Blue", "Wine", "White"];
const BANKS = [["058", "GTBank"], ["044", "Access Bank"], ["057", "Zenith Bank"], ["033", "UBA"]] as const;
const city = (name: string, state: string, lat: number, lng: number, metro: string | null = null): City => ({ id: name.toLowerCase().replace(" ", "-"), name, state, metro, lat, lng });
export const CITIES = [
  city("Abuja", "FCT", 9.06, 7.49), city("Lagos", "Lagos", 6.52, 3.38), city("Makurdi", "Benue", 7.73, 8.52), city("Kaduna", "Kaduna", 10.52, 7.44), city("Jos", "Plateau", 9.9, 8.86),
  city("Ibadan", "Oyo", 7.38, 3.93), city("Benin City", "Edo", 6.34, 5.62), city("Enugu", "Enugu", 6.45, 7.5), city("Kano", "Kano", 12.0, 8.52), city("Port Harcourt", "Rivers", 4.82, 7.03), city("Gboko", "Benue", 7.32, 9), city("Otukpo", "Benue", 7.19, 8.13),
  city("Wuse", "FCT", 9.07, 7.47, "abuja"), city("Kubwa", "FCT", 9.15, 7.32, "abuja"), city("Gwarinpa", "FCT", 9.11, 7.4, "abuja"), city("Nyanya", "FCT", 9.03, 7.58, "abuja"), city("Karu", "FCT", 9.02, 7.56, "abuja"),
  city("Lugbe", "FCT", 8.98, 7.37, "abuja"), city("Gwagwalada", "FCT", 8.94, 7.08, "abuja"), city("Mararaba", "Nasarawa", 9.03, 7.6, "abuja"), city("Suleja", "Niger", 9.18, 7.18, "abuja"),
];
export const cityAt = (id: string) => CITIES.find((c) => c.id === id)!;
const [ABUJA, LAGOS, MAKURDI] = CITIES as [City, City, City];
const ROUTES = [
  { from: ABUJA, to: MAKURDI, pickup: "Jabi Motor Park", dropoff: "Wurukum Roundabout", fare: 12000, hours: 5, weight: 6 },
  { from: MAKURDI, to: ABUJA, pickup: "Wurukum Roundabout", dropoff: "Jabi Motor Park", fare: 12000, hours: 5, weight: 5 },
  { from: ABUJA, to: cityAt("kaduna"), pickup: "NNPC Junction, Kubwa", dropoff: "Kawo Bridge", fare: 9000, hours: 3, weight: 5 },
  { from: LAGOS, to: cityAt("ibadan"), pickup: "Berger Bus Stop", dropoff: "Challenge", fare: 6500, hours: 2, weight: 4 },
  { from: ABUJA, to: cityAt("jos"), pickup: "Nyanya Bridge", dropoff: "Terminus", fare: 11000, hours: 4, weight: 3 },
  { from: LAGOS, to: cityAt("benin-city"), pickup: "Jibowu", dropoff: "Ring Road", fare: 17000, hours: 6, weight: 2 },
  { from: cityAt("enugu"), to: ABUJA, pickup: "Holy Ghost Park", dropoff: "Utako", fare: 18500, hours: 7, weight: 2 },
  { from: ABUJA, to: cityAt("gboko"), pickup: "Jabi Motor Park", dropoff: "Yandev Roundabout", fare: 14000, hours: 6, weight: 2 },
  { from: cityAt("otukpo"), to: ABUJA, pickup: "Otukpo Main Park", dropoff: "Nyanya Bridge", fare: 11000, hours: 5, weight: 2 },
  { from: cityAt("kubwa"), to: cityAt("wuse"), pickup: "NNPC Junction", dropoff: "Berger Roundabout", fare: 1500, hours: 1, weight: 4 },
  { from: cityAt("wuse"), to: cityAt("kubwa"), pickup: "Wuse Market", dropoff: "NNPC Junction", fare: 1500, hours: 1, weight: 3 },
  { from: cityAt("nyanya"), to: cityAt("wuse"), pickup: "Nyanya Bridge", dropoff: "Wuse Market", fare: 1200, hours: 1, weight: 2 },
  { from: cityAt("suleja"), to: cityAt("gwarinpa"), pickup: "Suleja Motor Park", dropoff: "Gwarinpa First Gate", fare: 1800, hours: 1, weight: 1 },
];

function random(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const person = (u: AdminPerson): AdminPerson => ({ id: u.id, legalName: u.legalName, phone: u.phone });

export function buildDemoData(now = Date.now()): DemoData {
  const rand = random(2026);
  const int = (min: number, max: number) => min + Math.floor(rand() * (max - min + 1));
  const pick = <V,>(list: readonly V[]): V => list[Math.floor(rand() * list.length)]!;
  const iso = (ms: number) => new Date(ms).toISOString();
  const day = (ms: number) => iso(ms).slice(0, 10);
  /** Kobo, rounded to ₦100. */
  const round = (kobo: number) => Math.round(kobo / 10_000) * 10_000;
  const settings = { ...DEMO_SETTINGS };
  const admins = demoAdmins(now);

  // People ---------------------------------------------------------------------
  const taken = new Set<string>();
  const newName = () => {
    let name: string;
    do name = `${pick(FIRST)} ${pick(LAST)}`; while (taken.has(name));
    taken.add(name);
    return name;
  };
  const REASONS: Partial<Record<VerificationStatus, string>> = {
    needs_update: "The licence photo is blurred. Please send a clearer picture of both sides.",
    rejected: "The name on the licence does not match the name on the account.",
    expired: "Driving licence has expired.",
    suspended: "Suspended while an incident report is investigated.",
  };
  const applicants: VerificationStatus[] = [
    ...Array<VerificationStatus>(17).fill("approved"), ...Array<VerificationStatus>(5).fill("pending"), "needs_update", "rejected", "expired", "suspended",
  ];
  const users: AdminUserDetail[] = [];
  for (let i = 0; i < 90; i++) {
    const status = applicants[i] ?? "not_submitted";
    const driver = status !== "not_submitted";
    const suspended = status === "suspended" || i === 49;
    const legalName = newName();
    const submitted = now - (status === "pending" ? int(3, 60) * HOUR : int(55, 90) * DAY);
    const id = `usr-${101 + i}`;
    const licenceExpires = status === "expired" ? now - 6 * DAY : i === 19 ? now - 20 * DAY : now + int(200, 1200) * DAY;
    const vehicles: Vehicle[] = [];
    if (driver) {
      const [make, model, capacity] = pick(CARS);
      const vehicleStatus: VerificationStatus = status === "expired" ? "approved" : status;
      vehicles.push({
        id: `veh-${101 + i}`, make, model, capacity, year: int(2009, 2020), colour: pick(COLOURS),
        plateNumber: `${pick(["ABJ", "MKD", "KRD", "LSR"])}-${int(100, 999)}${pick(["AA", "BX", "KD", "TR"])}`,
        status: vehicleStatus, reason: vehicleStatus === "approved" || vehicleStatus === "pending" ? null : "See the driver's verification.",
        documents: [
          { type: "registration", fileId: `file-${i}-reg`, expiresOn: null },
          { type: "insurance", fileId: `file-${i}-ins`, expiresOn: day(now + int(20, 330) * DAY) },
          { type: "roadworthiness", fileId: `file-${i}-rwc`, expiresOn: day(now + int(20, 170) * DAY) },
          { type: "photo", fileId: `file-${i}-car`, expiresOn: null },
        ],
        createdAt: iso(submitted),
      });
    }
    const bank = pick(BANKS);
    users.push({
      id, legalName, phone: `+23480${int(1, 9)}555${String(int(0, 9999)).padStart(4, "0")}`,
      email: rand() < 0.7 ? `${legalName.toLowerCase().replace(" ", ".")}@example.com` : null,
      status: suspended ? "suspended" : "active", driverStatus: status, rating: null,
      createdAt: iso(driver ? submitted - int(1, 72) * HOUR : now - int(2, 100) * DAY - int(0, 23) * HOUR),
      phoneVerified: true, photoFileId: null,
      emergencyContact: rand() < 0.8 ? { name: `${pick(FIRST)} ${legalName.split(" ")[1]}`, phone: `+23470${int(1, 9)}555${int(1000, 9999)}`, relationship: pick(["Sister", "Brother", "Spouse", "Parent"]) } : null,
      statusReason: suspended ? (REASONS[status] ?? "Repeated no-shows without notice.") : null,
      driver: {
        status, reason: REASONS[status] ?? null, identityCheckConsentAt: driver ? iso(submitted) : null, dateOfBirth: driver ? day(now - int(26, 55) * 365 * DAY) : null,
        identityType: driver ? "nin" : null, identityNumberMasked: driver ? `•••••••${int(1000, 9999)}` : null,
        licenceNumber: driver ? `${pick(["ABC", "BEN", "KAD", "LAG"])}${int(10000, 99999)}AA${int(1, 9)}` : null,
        licenceExpiresOn: driver ? day(licenceExpires) : null,
        identityFileId: driver ? `file-${i}-id` : null, licenceFileId: driver ? `file-${i}-lic` : null, selfieFileId: driver ? `file-${i}-selfie` : null,
        submittedAt: driver ? iso(submitted) : null, reviewedAt: driver && status !== "pending" ? iso(submitted + int(3, 30) * HOUR) : null,
      },
      vehicles,
      bankAccount: status === "approved" ? { bankCode: bank[0], bankName: bank[1], accountNumberMasked: `••••••${int(1000, 9999)}`, accountName: legalName.toUpperCase() } : null,
      counts: { bookings: 0, completedBookings: 0, trips: 0, completedTrips: 0, tickets: 0 },
      kyc: { status: "not_submitted", reason: null, dateOfBirth: null, identityType: null, identityNumberMasked: null, address: null, submittedAt: null, reviewedAt: null }, wallet: null,
    });
  }
  const publishers = users.filter((u) => u.driverStatus === "approved");
  const travellers = users.filter((u) => u.driverStatus === "not_submitted" && u.status === "active");

  // Trips, negotiations, bookings and money --------------------------------------
  const trips: AdminTrip[] = [];
  const negotiations: AdminNegotiation[] = [];
  const bookings: AdminBooking[] = [];
  const history = new Map<string, BookingEvent[]>();
  const payments: AdminPayment[] = [];
  const refunds: Refund[] = [];
  const settlements: AdminSettlement[] = [];
  const ledger: LedgerEntry[] = [];
  const weighted = ROUTES.flatMap((r) => Array<typeof r>(r.weight).fill(r));

  for (let i = 0; i < 230; i++) {
    const driver = pick(publishers);
    const vehicle = driver.vehicles[0]!;
    const r = pick(weighted);
    const local = r.from.metro !== null && r.from.metro === r.to.metro;
    const rules = local ? { minOffer: settings.localMinOfferPercent, expiry: settings.localOfferExpiryMinutes, window: settings.localPaymentWindowMinutes, fee: settings.localFeeFixedKobo }
      : { minOffer: settings.minOfferPercent, expiry: settings.offerExpiryMinutes, window: settings.paymentWindowMinutes, fee: settings.feeFixedKobo };
    const route = `${r.from.name} to ${r.to.name}`;
    // More trips lately than three months ago, a few on the road and some to come.
    const running = i >= 26 && i < 31;
    const ahead = i < 26;
    const offset = ahead ? int(1, 9) : -Math.floor(Math.pow(rand(), 1.4) * 58) - 1;
    const departure = running ? now - (local ? int(15, 40) : int(60, 110)) * MINUTE : Math.floor((now + offset * DAY) / DAY) * DAY + int(5, 15) * HOUR;
    const past = !running && !ahead;
    let status: TripStatus = running ? "in_progress" : ahead ? (i < 2 ? "draft" : "published") : rand() < 0.09 ? "cancelled" : "completed";
    const listed = round(r.fare * 100 * (0.9 + rand() * 0.25));
    const seatsTotal = Math.min(vehicle.capacity, int(2, 5));
    const arrival = departure + r.hours * HOUR;
    const cancelReason = status === "cancelled" ? pick(["Vehicle fault before departure", "Driver unwell", "Family emergency"]) : null;
    const trip: AdminTrip = {
      id: `trp-${1001 + i}`, status, scope: local ? "local" : "intercity", origin: r.from, destination: r.to, pickup: { name: r.pickup }, dropoff: { name: r.dropoff }, stops: [],
      departureAt: iso(departure), estimatedArrivalAt: iso(arrival), seatsTotal, seatsAvailable: seatsTotal, farePerSeatKobo: listed,
      minOfferKobo: Math.ceil((listed * rules.minOffer) / 100), luggageAllowance: pick(["One medium bag each", "Small bags only", "One large bag each"]),
      notes: rand() < 0.3 ? "Air conditioned. One short stop on the way." : null,
      driver: person(driver),
      vehicle: { id: vehicle.id, make: vehicle.make, model: vehicle.model, year: vehicle.year, colour: vehicle.colour, plateNumber: vehicle.plateNumber, status: vehicle.status },
      startedAt: running || status === "completed" ? iso(departure + 8 * MINUTE) : null,
      completedAt: status === "completed" ? iso(arrival) : null,
      cancelledAt: status === "cancelled" ? iso(departure - 3 * HOUR) : null, cancelReason,
      createdAt: iso(Math.min(departure - int(3, 6) * DAY, now - int(12, 40) * HOUR)),
    };
    trips.push(trip);
    driver.counts.trips++;
    if (status === "completed") driver.counts.completedTrips++;
    if (status === "draft") continue;

    for (let k = 0, tries = int(1, 4); k < tries; k++) {
      const seats = rand() < 0.75 ? 1 : 2;
      if (seats > trip.seatsAvailable) continue;
      // A small group of regulars travels often.
      const passenger = travellers[Math.floor(Math.pow(rand(), 1.6) * travellers.length)]!;
      const created = Math.min(departure - int(6, 70) * HOUR, now - int(180, 900) * MINUTE);

      let fare = listed;
      let agreedAt = created;
      let negotiation: AdminNegotiation | null = null;
      // One in five books at the listed fare without negotiating.
      if (rand() > 0.2) {
        const counters = int(0, 3);
        const offers: Offer[] = [];
        let low = round(listed * (0.6 + rand() * 0.2));
        let high = listed;
        let at = created;
        for (let c = 0; c <= counters; c++) {
          const by = c % 2 === 0 ? "passenger" : "driver";
          const amount = c === 0 ? low : by === "driver" ? (high = round(high - (high - low) * 0.35)) : (low = round(low + (high - low) * 0.4));
          offers.push({ id: `ofr-${i}-${k}-${c}`, by, amountPerSeatKobo: amount, round: c, createdAt: iso(at), status: "countered" });
          at += int(4, 35) * MINUTE;
        }
        const last = offers[offers.length - 1]!;
        const live = ahead && rand() < 0.35;
        const roll = rand();
        const ns: NegotiationStatus = live ? (counters === 0 ? "pending_response" : "counteroffered")
          : roll < 0.68 ? "accepted" : roll < 0.84 ? (counters === settings.maxCounterOffers ? "exhausted" : "declined") : "expired";
        if (live) {
          const shift = now - int(2, 50) * MINUTE - Date.parse(last.createdAt);
          for (const o of offers) o.createdAt = iso(Date.parse(o.createdAt) + shift);
        }
        last.status = live ? "open" : ns === "accepted" ? "accepted" : ns === "expired" ? "expired" : "declined";
        fare = last.amountPerSeatKobo;
        agreedAt = at;
        negotiation = {
          id: `neg-${3001 + negotiations.length}`, status: ns, tripId: trip.id, route, departureAt: trip.departureAt, passenger: person(passenger), driver: person(driver),
          seats, listedFarePerSeatKobo: listed, currentAmountPerSeatKobo: fare, countersUsed: counters,
          expiresAt: live ? iso(Date.parse(last.createdAt) + rules.expiry * MINUTE) : null, bookingId: null, offers, createdAt: offers[0]!.createdAt,
        };
        negotiations.push(negotiation);
        if (ns !== "accepted") continue;
      }

      const roll = rand();
      let bs: BookingStatus;
      let ps: PaymentStatus | null = "successful";
      if (roll < 0.1) { bs = "expired"; ps = roll < 0.05 ? "failed" : null; }
      else if (status === "cancelled" || roll < 0.14) { bs = "refunded"; ps = "refunded"; }
      else if (past) bs = roll < 0.17 ? "no_show" : roll < 0.185 && departure > now - 12 * DAY ? "disputed" : "completed";
      else if (running) bs = "in_progress";
      else if (roll < 0.22) { bs = "awaiting_payment"; ps = null; }
      else if (roll < 0.28) { bs = "payment_processing"; ps = "pending"; }
      else bs = "confirmed";

      const id = `bkg-${5001 + bookings.length}`;
      const reference = `R2G-${Array.from({ length: 8 }, () => pick([..."23456789ABCDEFGHJKMNPQRSTVWXYZ"])).join("")}`;
      const waiting = bs === "awaiting_payment" || bs === "payment_processing";
      const createdAt = waiting ? now - int(1, 12) * MINUTE : agreedAt;
      const paidAt = createdAt + int(2, 11) * MINUTE;
      const fareTotalKobo = fare * seats;
      const totalKobo = fareTotalKobo + rules.fee;
      const paid = ps === "successful" || ps === "refunded";
      const refundKobo = bs === "refunded" ? (status === "cancelled" ? totalKobo : fareTotalKobo) : 0;
      const refundedAt = Math.min(now - HOUR, status === "cancelled" ? departure - 3 * HOUR : paidAt + 2 * HOUR);
      const travelled = bs === "completed" || bs === "disputed" || bs === "in_progress";
      const reason = bs === "refunded" ? (cancelReason ?? "Passenger's plans changed") : null;
      const booking: AdminBooking = {
        id, reference, status: bs, tripId: trip.id, route, departureAt: trip.departureAt, passenger: person(passenger), driver: person(driver),
        negotiationId: negotiation?.id ?? null, seats, farePerSeatKobo: fare, fareTotalKobo, feeKobo: rules.fee, totalKobo, fromWalletKobo: 0, refundedKobo: refundKobo,
        payBefore: waiting ? iso(createdAt + rules.window * MINUTE) : null, confirmedAt: paid ? iso(paidAt) : null,
        checkedInAt: travelled ? iso(departure) : null, driverCompletedAt: travelled && past ? iso(arrival) : null,
        passengerConfirmedAt: bs === "completed" ? iso(arrival + 20 * MINUTE) : null, completedAt: bs === "completed" ? iso(arrival + 20 * MINUTE) : null,
        cancelledAt: bs === "refunded" ? iso(refundedAt) : null, cancelReason: reason, createdAt: iso(createdAt),
      };
      bookings.push(booking);
      if (negotiation) negotiation.bookingId = id;
      if (bs !== "expired" && bs !== "refunded") trip.seatsAvailable -= seats;
      passenger.counts.bookings++;
      if (bs === "completed") passenger.counts.completedBookings++;

      const events: BookingEvent[] = [{ status: "awaiting_payment", actor: "system", note: negotiation ? "Fare agreed" : "Booked at the listed fare", createdAt: iso(createdAt) }];
      const event = (s: BookingStatus, actor: BookingEvent["actor"], at: number, note: string | null = null) => events.push({ status: s, actor, note, createdAt: iso(at) });
      if (bs === "payment_processing") event(bs, "passenger", createdAt + MINUTE);
      if (paid) event("confirmed", "system", paidAt, "Payment verified");
      if (travelled) { event("checked_in", "driver", departure); event("in_progress", "driver", departure + 8 * MINUTE); }
      if (bs === "completed") event(bs, "passenger", arrival + 20 * MINUTE);
      if (bs === "disputed") event(bs, "passenger", arrival + 30 * MINUTE);
      if (bs === "no_show") event(bs, "driver", departure + 35 * MINUTE);
      if (bs === "expired") event(bs, "system", createdAt + rules.window * MINUTE, "Not paid in time");
      if (bs === "refunded") { event("refund_pending", status === "cancelled" ? "driver" : "passenger", refundedAt - 30 * MINUTE, reason); event(bs, "system", refundedAt); }
      history.set(id, events);

      if (!ps) continue;
      const payment: AdminPayment = {
        id: `pay-${7001 + payments.length}`, reference: `IRP-${int(10000000, 99999999)}`, bookingId: id, bookingReference: reference, passenger: person(passenger),
        gateway: "paystack", amountKobo: totalKobo, currency: "NGN", status: ps, refundedKobo: refundKobo, failureReason: ps === "failed" ? "Declined by the bank" : null,
        paidAt: paid ? iso(paidAt) : null, createdAt: iso(createdAt + MINUTE),
      };
      payments.push(payment);
      if (paid) ledger.push({ id: `led-${ledger.length}`, type: "payment", amountKobo: totalKobo, bookingId: id, bookingReference: reference, reference: payment.reference, createdAt: iso(paidAt) });
      if (refundKobo) {
        const refund: Refund = { id: `ref-${9001 + refunds.length}`, paymentId: payment.id, amountKobo: refundKobo, to: "original", status: "processed", reason: reason!, createdAt: iso(refundedAt - 30 * MINUTE), processedAt: iso(refundedAt) };
        refunds.push(refund);
        ledger.push({ id: `led-${ledger.length}`, type: "refund", amountKobo: -refundKobo, bookingId: id, bookingReference: reference, reference: refund.id, createdAt: iso(refundedAt) });
      }
      if (ps !== "successful") continue;
      const age = now - arrival;
      const done = bs === "completed";
      const st: AdminSettlement["status"] = bs === "disputed" || bs === "no_show" ? "on_hold" : !done ? "pending" : age < 2 * DAY ? "ready" : settlements.length % 47 === 5 ? "failed" : "paid";
      const settlement: AdminSettlement = {
        id: `stl-${8001 + settlements.length}`, bookingId: id, bookingReference: reference, amountKobo: fareTotalKobo, status: st,
        note: st === "on_hold" ? (bs === "disputed" ? "Held while the dispute is open" : "Held: passenger marked as a no-show") : null,
        createdAt: iso(paidAt), paidAt: st === "paid" ? iso(arrival + DAY) : null, driver: person(driver), bankAccount: driver.bankAccount as BankAccount,
        gatewayReference: st === "paid" ? `TRF_${int(1000000, 9999999)}` : null, failureReason: st === "failed" ? "The bank rejected the account number" : null,
      };
      settlements.push(settlement);
      if (st === "paid") ledger.push({ id: `led-${ledger.length}`, type: "payout", amountKobo: -fareTotalKobo, bookingId: id, bookingReference: reference, reference: settlement.gatewayReference!, createdAt: settlement.paidAt! });
    }
    if (trip.status === "published" && trip.seatsAvailable === 0) trip.status = status = "full";
  }
  for (const u of publishers) if (u.counts.completedTrips) u.rating = Math.round((4.2 + rand() * 0.8) * 10) / 10;

  for (const u of users) {
    const first = bookings.filter((b) => b.passenger.id === u.id).map((b) => Date.parse(b.createdAt)).sort((a, b) => a - b)[0];
    // Nobody books before they join.
    if (first && first < Date.parse(u.createdAt) + 2 * HOUR) u.createdAt = iso(first - int(2, 30) * HOUR);
  }

  // One refund whose gateway answer was lost, for the review queue.
  const stuck = refunds[refunds.length - 1];
  if (stuck) {
    stuck.status = "needs_review";
    stuck.processedAt = null;
    const payment = payments.find((p) => p.id === stuck.paymentId)!;
    const booking = bookings.find((b) => b.id === payment.bookingId)!;
    payment.status = booking.status = "refund_pending";
    payment.refundedKobo = booking.refundedKobo = 0;
    history.get(booking.id)!.pop();
    ledger.splice(ledger.findIndex((l) => l.reference === stuck.id), 1);
  }

  // Tickets -----------------------------------------------------------------------
  const tickets: AdminTicketDetail[] = [];
  const by = (s: BookingStatus) => bookings.filter((b) => b.status === s);
  const ticket = (hours: number, booking: AdminBooking | undefined, t: Pick<AdminTicketDetail, "category" | "priority" | "status" | "subject" | "description"> & { from?: "driver"; owner?: number; resolution?: string; note?: string; location?: { lat: number; lng: number } }) => {
    if (!booking) return;
    const { from, owner, note, resolution = null, location = null, ...rest } = t;
    const user = from === "driver" ? booking.driver : booking.passenger;
    users.find((u) => u.id === user.id)!.counts.tickets++;
    const at = now - hours * HOUR;
    const admin = owner === undefined ? null : admins[owner]!;
    tickets.push({
      id: `tkt-${1031 + tickets.length}`, reference: `T-${1031 + tickets.length}`, ...rest, bookingId: booking.id, tripId: booking.tripId, evidenceFileIds: [], resolution,
      createdAt: iso(at), updatedAt: iso(at), user, assignedTo: admin && { id: admin.id, name: admin.name }, location,
      notes: note ? [{ id: `nte-${tickets.length}`, adminName: admin?.name ?? "Demo Support", body: note, createdAt: iso(at + 40 * MINUTE) }] : [],
    });
  };
  ticket(0.3, by("in_progress")[0], { category: "sos", priority: "urgent", status: "open", subject: "SOS during journey", description: "The car has stopped and I do not feel safe.", location: { lat: 8.8486, lng: 7.8776 } });
  for (const b of by("disputed")) ticket((now - Date.parse(b.driverCompletedAt!)) / HOUR - 0.5, b, { category: "dispute", priority: "high", status: "in_review", subject: "Dropped off before the agreed point", description: "The driver ended the trip early and I paid for another ride to finish the journey.", owner: 3, note: "Called the passenger. Waiting for the driver's account of the trip." });
  ticket(9, by("completed").find((b) => b.negotiationId), { category: "complaint", priority: "normal", status: "open", subject: "Driver asked for more than the agreed fare", description: "We agreed a price in the app, then the driver asked for cash on top at the pickup point." });
  ticket(31, by("no_show")[0], { category: "complaint", priority: "normal", status: "open", from: "driver", subject: "Passenger did not arrive", description: "Waited 40 minutes at the pickup point and called twice." });
  ticket(52, by("refunded")[0], { category: "payment", priority: "normal", status: "in_review", subject: "Refund has not reached my account", description: "The app says refunded, but my bank shows nothing.", owner: 2, note: "Asked Paystack for the refund trace." });
  ticket(190, by("completed")[3], { category: "incident", priority: "high", status: "resolved", subject: "Tyre burst near Lafia", description: "Nobody was hurt. We waited an hour for a replacement.", owner: 3, resolution: "Everyone arrived safely. The driver will renew the roadworthiness certificate early." });
  ticket(260, by("completed")[9], { category: "other", priority: "normal", status: "closed", subject: "Left a bag in the car", description: "A small black bag on the back seat.", owner: 3, resolution: "The driver returned the bag at Jabi Motor Park." });

  const audit: AuditEntry[] = publishers.slice(0, 6).map((u, i) => ({
    id: `aud-${i}`, admin: { id: "demo-verifier", name: "Demo Verifier" }, action: "driver.approve", targetType: "user", targetId: u.id,
    detail: { name: u.legalName }, ip: "102.89.0.10", createdAt: u.driver.reviewedAt!,
  }));

  const newest = (a: { createdAt: string }, b: { createdAt: string }) => b.createdAt.localeCompare(a.createdAt);
  for (const list of [users, negotiations, bookings, payments, refunds, settlements, ledger, audit]) list.sort(newest);
  trips.sort((a, b) => b.departureAt.localeCompare(a.departureAt));
  return { users, trips, negotiations, bookings, history, payments, refunds, settlements, ledger, tickets, audit, admins, settings };
}
