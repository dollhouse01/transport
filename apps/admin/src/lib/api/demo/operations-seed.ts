import type {
  AdminPerson, AdminReview, Announcement, Approval, Bus, ChangeEntry, Chargeback, CompanyDetail, IdentityCheck, KycCaseDetail, LivenessReview, Promotion, RecordNote, RiskFlag, RunnableCheckType, Schedule,
  Terminal, VerificationStatus, Wallet, WalletEntry,
} from "../interride-api";
import { ApiFailure } from "../contract";
import { CITIES, cityAt, person, type DemoData } from "./seed";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export interface OperationsData {
  kyc: KycCaseDetail[];
  companies: CompanyDetail[];
  buses: Bus[];
  terminals: Terminal[];
  schedules: Schedule[];
  wallets: Wallet[];
  entries: Map<string, WalletEntry[]>;
  approvals: Approval[];
  /** What each waiting approval does once a second administrator agrees. */
  pending: Map<string, () => void>;
  notes: Map<string, RecordNote[]>;
  chargebacks: Chargeback[];
  promotions: Promotion[];
  reviews: AdminReview[];
  risk: RiskFlag[];
  announcements: Announcement[];
  changes: ChangeEntry[];
}

/** Credit that Ride2Geda gives out; the rest of a wallet is the owner's own money. */
const CREDIT_TYPES = new Set(["goodwill_credit", "promo_credit", "credit_expired", "booking_payment"]);
export const CHECKS_FOR: Record<KycCaseDetail["subjectType"], RunnableCheckType[]> = { customer: ["nin", "face_match", "id_photo"], driver: ["nin", "driving_licence", "face_match", "id_photo", "bank_account"], company: ["cac"] };

export function buildOperations(base: DemoData, now = Date.now()): OperationsData {
  let seed = 7;
  const rand = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const int = (a: number, b: number) => a + Math.floor(rand() * (b - a + 1));
  const pick = <V,>(list: readonly V[]): V => list[Math.floor(rand() * list.length)]!;
  const iso = (ms: number) => new Date(ms).toISOString();
  const day = (ms: number) => iso(ms).slice(0, 10);
  const at = cityAt;

  // KYC ---------------------------------------------------------------------------
  const check = (id: string, type: IdentityCheck["type"], when: number, status: IdentityCheck["status"] = "passed"): IdentityCheck => ({
    id, type, status, provider: "test", providerReference: `TEST-${int(100000, 999999)}`, runBy: "Demo Verifier", createdAt: iso(when),
    comparisons: status === "not_found" || status === "unavailable" ? [] : [
      { field: "Name", result: status === "mismatch" ? "mismatch" : "match" }, { field: "Date of birth", result: "match" }, { field: "Phone", result: status === "mismatch" ? "partial" : "match" },
    ],
  });
  /** Of every four selfies, one was uploaded without a liveness check, one was checked on the website, and one left our check in doubt. */
  const livenessOf = (id: string, n: number, taken: number): LivenessReview | null => n % 4 === 0 ? null : {
    id: `live-${id}`, status: n % 4 === 3 ? "unavailable" : "passed", provider: "ride2geda", providerReference: null, source: n % 4 === 2 ? "web" : "app", doubts: n % 4 === 3 ? [(["movement_unclear", "maybe_different_people", "maybe_print_or_screen"] as const)[(n >> 2) % 3]!] : [], takenAt: iso(taken - 5 * 60_000), consentAt: iso(taken - 7 * 60_000),
    photos: (["look_straight", "turn_left", "blink"] as const).map((step) => ({ step, fileId: taken < now - 30 * DAY ? null : `live-${id}-${step.replace("_", "-")}` })), photosDeletedOn: day(taken + 30 * DAY), failedTries: n % 3,
  };
  const withLiveness = (live: LivenessReview | null, history: IdentityCheck[]) => live ? [...history, ...([["id_photo", live.status], ["liveness", live.status]] as const)
    .map(([type, status]) => ({ ...check(`chk-${type}-${live.id}`, type, Date.parse(live.takenAt), status), provider: "ride2geda", providerReference: null, runBy: "Automatic", comparisons: [] }))] : history;
  const kyc: KycCaseDetail[] = [];
  const addCase = (c: Pick<KycCaseDetail, "subjectType" | "subjectId" | "name" | "phone" | "status" | "reason" | "submittedAt" | "documents" | "checkHistory"> & Partial<KycCaseDetail>) =>
    kyc.push({
      dateOfBirth: null, identityType: null, identityNumberMasked: null, licenceNumber: null, address: null, rcNumber: null, consentAt: null, sameIdentity: [], liveness: null,
      ...c, id: `${c.subjectType}_${c.subjectId}`, assignedTo: null, availableChecks: CHECKS_FOR[c.subjectType], checks: c.checkHistory.filter((x, i, all) => all.findIndex((y) => y.type === x.type) === i),
    });
  for (const [n, u] of base.users.entries()) {
    const d = u.driver;
    if (u.driverStatus === "not_submitted") continue;
    const reviewed = Date.parse(d.reviewedAt ?? d.submittedAt!);
    const liveness = livenessOf(u.id, n, Date.parse(d.submittedAt!));
    addCase({
      liveness,
      subjectType: "driver", subjectId: u.id, name: u.legalName, phone: u.phone, status: d.status, reason: d.reason, submittedAt: d.submittedAt!, dateOfBirth: d.dateOfBirth,
      identityType: d.identityType, identityNumberMasked: d.identityNumberMasked, licenceNumber: d.licenceNumber, consentAt: d.identityCheckConsentAt,
      documents: [{ type: "identity", fileId: d.identityFileId!, expiresOn: null }, { type: "driving_licence", fileId: d.licenceFileId!, expiresOn: d.licenceExpiresOn }, { type: "selfie", fileId: d.selfieFileId!, expiresOn: null }],
      checkHistory: withLiveness(liveness, d.status === "pending" || d.status === "needs_update" ? [] : d.status === "rejected" ? [check(`chk-${u.id}-1`, "nin", reviewed, "mismatch")]
        : [check(`chk-${u.id}-1`, "nin", reviewed), check(`chk-${u.id}-2`, "driving_licence", reviewed), check(`chk-${u.id}-3`, "face_match", reviewed)]),
    });
  }
  base.users.filter((u) => u.driverStatus === "not_submitted").slice(0, 34).forEach((u, i) => {
    const status = i < 6 ? "pending" : i === 6 ? "needs_update" : i === 7 ? "rejected" : "approved";
    const submitted = Math.max(Date.parse(u.createdAt) + HOUR, now - (status === "pending" ? int(2, 40) * HOUR : int(3, 60) * DAY));
    const reason = status === "needs_update" ? "The selfie is too dark to compare." : status === "rejected" ? "The NIN belongs to someone else." : null;
    Object.assign(u.kyc, {
      status, reason, dateOfBirth: day(now - int(20, 60) * 365 * DAY), identityType: "nin", identityNumberMasked: `•••••••${int(1000, 9999)}`, address: `${int(2, 80)} ${pick(["Market", "Station", "Unity"])} Road, ${pick(CITIES).name}`,
      submittedAt: iso(submitted), reviewedAt: status === "pending" ? null : iso(submitted + 2 * HOUR),
    });
    const liveness = livenessOf(u.id, i, submitted);
    addCase({
      liveness,
      subjectType: "customer", subjectId: u.id, name: u.legalName, phone: u.phone, status, reason, submittedAt: iso(submitted), consentAt: i === 3 ? null : iso(submitted), sameIdentity: i === 2 ? [person(base.users[60]!)] : [],
      ...(({ dateOfBirth, identityType, identityNumberMasked, address }) => ({ dateOfBirth, identityType, identityNumberMasked, address }))(u.kyc),
      documents: [{ type: "identity", fileId: `file-c${i}-id`, expiresOn: null }, { type: "selfie", fileId: `file-c${i}-selfie`, expiresOn: null }],
      checkHistory: withLiveness(liveness, status === "approved" ? [check(`chk-${u.id}`, "nin", submitted + HOUR)] : status === "rejected" ? [check(`chk-${u.id}`, "nin", submitted + HOUR, "mismatch")] : i === 1 ? [check(`chk-${u.id}`, "nin", submitted + HOUR, "unavailable")] : []),
    });
  });

  // Companies, buses, terminals and schedules ----------------------------------------
  const TERMINALS: [string, string, string][] = [
    ["Utako Terminal", "abuja", "Utako Motor Park, Utako"], ["Jabi Terminal", "abuja", "Jabi Motor Park, Jabi"], ["Jibowu Terminal", "lagos", "Ikorodu Road, Jibowu"], ["Berger Terminal", "lagos", "Ojodu Berger"],
    ["Wurukum Terminal", "makurdi", "Wurukum Roundabout"], ["Kawo Terminal", "kaduna", "Kawo Motor Park"], ["Terminus Terminal", "jos", "Terminus, Jos North"], ["Ring Road Terminal", "benin-city", "Ring Road"],
    ["Holy Ghost Terminal", "enugu", "Holy Ghost, Ogui"], ["Challenge Terminal", "ibadan", "Challenge, Ibadan"], ["Waterlines Terminal", "port-harcourt", "Aba Road, Waterlines"],
  ];
  const terminals: Terminal[] = TERMINALS.map(([name, id, address], i) => ({
    id: `ter-${i + 1}`, name, city: at(id), address, lat: at(id).lat + (i % 2 ? 0.02 : -0.02), lng: at(id).lng + 0.01, phone: `+23480${int(1, 9)}555${int(1000, 9999)}`,
    opensAt: "05:30", closesAt: i % 3 ? "20:00" : "22:00", active: i !== 9, companies: [], createdAt: iso(now - int(70, 95) * DAY),
  }));
  const spare = base.users.filter((u) => u.driverStatus === "not_submitted").slice(40);
  const COMPANIES: [string, string, VerificationStatus][] = [
    ["Sample Savannah Lines", "abuja", "approved"], ["Example Coastal Express", "lagos", "approved"], ["Demo Middle Belt Transit", "makurdi", "approved"], ["Sample Eastern Shuttle", "enugu", "approved"],
    ["Example Plateau Movers", "jos", "pending"], ["Demo Delta Coaches", "benin-city", "pending"], ["Sample Northern Star", "kano", "needs_update"],
  ];
  const buses: Bus[] = [];
  const schedules: Schedule[] = [];
  const companies: CompanyDetail[] = COMPANIES.map(([name, home, status], i) => {
    const id = `com-${i + 1}`;
    const created = now - (status === "approved" ? int(40, 90) * DAY : int(10, 70) * HOUR);
    const company: CompanyDetail = {
      id, name, rcNumber: `RC${int(100000, 999999)}`, status, phone: `+23481${int(0, 9)}555${int(1000, 9999)}`, email: `office@company${i + 1}.example.com`, city: at(home), createdAt: iso(created),
      reason: status === "needs_update" ? "The insurance schedule does not list every bus." : null, address: `${int(3, 90)} Station Road, ${at(home).name}`, contactName: spare[i]!.legalName,
      directors: [{ name: spare[i]!.legalName, phone: spare[i]!.phone }, { name: spare[i + 8]!.legalName }],
      documents: [{ type: "cac_certificate", fileId: `file-${id}-cac`, expiresOn: null }, { type: "insurance", fileId: `file-${id}-ins`, expiresOn: day(now + int(20, 300) * DAY) }, { type: "tax_certificate", fileId: `file-${id}-tax`, expiresOn: day(now + int(20, 300) * DAY) }],
      kycCaseId: `company_${id}`, drivers: status === "approved" ? base.users.filter((u) => u.driverStatus === "approved").slice(i * 3, i * 3 + 3).map(person) : [],
      counts: { buses: 0, drivers: 0, terminals: 0, schedules: 0 },
    };
    const ref = { id, name };
    for (let b = 0; b < (status === "approved" ? int(4, 7) : 2); b++) {
      const [make, model, seats] = pick([["Toyota", "HiAce", 14], ["Toyota", "Coaster", 29], ["Mercedes-Benz", "Sprinter", 18], ["Marcopolo", "Paradiso", 49]] as const);
      buses.push({
        id: `bus-${buses.length + 1}`, company: ref, make, model, seats, year: int(2012, 2024), plateNumber: `${pick(["ABJ", "LSR", "MKD", "ENU"])}-${int(100, 999)}X${pick(["A", "B", "C"])}`, airConditioned: seats > 14 || rand() < 0.5,
        verification: status === "approved" ? (b === 0 && i < 2 ? "pending" : "approved") : "pending", reason: null, service: b === 2 ? "maintenance" : "in_service",
        insuranceExpiresOn: day(now + (b === 1 && i === 0 ? 9 : int(40, 330)) * DAY), roadworthinessExpiresOn: day(now + int(20, 170) * DAY), createdAt: iso(created),
      });
    }
    if (status === "approved") {
      const homes = terminals.filter((t) => t.city.id === home);
      const away = terminals.filter((t) => t.city.id !== home && t.active).sort(() => rand() - 0.5).slice(0, 3);
      for (const t of [...homes, ...away]) t.companies.push(ref);
      const fleet = buses.filter((b) => b.company.id === id && b.verification === "approved" && b.service === "in_service");
      for (const to of away) for (const [from, dest] of [[homes[0]!, to], [to, homes[0]!]] as const) {
        const minutes = int(16, 48) * 10;
        schedules.push({
          id: `sch-${schedules.length + 1}`, company: ref, from: { id: from.id, name: from.name, city: from.city }, to: { id: dest.id, name: dest.name, city: dest.city }, bus: fleet.length ? (({ id, plateNumber }) => ({ id, plateNumber }))(pick(fleet)) : null,
          days: rand() < 0.6 ? [1, 2, 3, 4, 5, 6, 7] : [1, 3, 5, 6], departsAt: `${String(int(6, 16)).padStart(2, "0")}:${pick(["00", "30"])}`, durationMinutes: minutes, farePerSeatKobo: Math.round(minutes / 10) * 45_000, active: rand() > 0.1, createdAt: iso(created + 2 * DAY),
        });
      }
    }
    addCase({
      subjectType: "company", subjectId: id, name, phone: company.phone, status, reason: company.reason, submittedAt: iso(created), rcNumber: company.rcNumber, address: company.address,
      documents: company.documents,
      checkHistory: status === "approved" ? [check(`chk-${id}`, "cac", created + DAY)] : [],
    });
    return company;
  });
  kyc.sort((a, b) => a.submittedAt.localeCompare(b.submittedAt));

  // Wallets ----------------------------------------------------------------------------
  const wallets: Wallet[] = [];
  const entries = new Map<string, WalletEntry[]>();
  type Move = Omit<WalletEntry, "id" | "balanceAfterKobo" | "bucket">;
  for (const u of base.users) {
    if (u.driverStatus !== "not_submitted") continue;
    const moves: Move[] = [];
    const give = (type: WalletEntry["type"], amountKobo: number, note: string, days: number, createdAt: string) => moves.push({ type, amountKobo, bookingId: null, note, expiresOn: day(now + days * DAY), createdAt });
    if (rand() < 0.45) give("promo_credit", 100_000, "Welcome credit", 40, u.createdAt);
    if (rand() < 0.15) give("goodwill_credit", 200_000, "Late departure", 60, iso(now - int(1, 12) * DAY));
    if (!moves.length) continue;
    // The first finished booking after the welcome credit was partly paid with it.
    const paidWith = base.bookings.filter((b) => b.passenger.id === u.id && b.status === "completed" && b.createdAt > moves[0]!.createdAt).at(-1);
    if (moves[0]!.type === "promo_credit" && paidWith) {
      const payment = base.payments.find((p) => p.bookingId === paidWith.id)!;
      const line = base.ledger.find((l) => l.reference === payment.reference)!;
      paidWith.fromWalletKobo = 100_000;
      payment.amountKobo -= 100_000;
      line.amountKobo -= 100_000;
      moves.push({ type: "booking_payment", amountKobo: -100_000, bookingId: paidWith.id, note: null, expiresOn: null, createdAt: paidWith.confirmedAt! });
    }
    const id = `wal-${u.id}`;
    const total = { balance: 0, credit: 0 };
    entries.set(id, moves.sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map((m, i): WalletEntry => {
      const bucket = CREDIT_TYPES.has(m.type) ? "credit" : "balance";
      total[bucket] += m.amountKobo;
      return { ...m, id: `${id}-${i}`, bucket, balanceAfterKobo: total[bucket] };
    }).reverse());
    wallets.push({ id, owner: person(u), balanceKobo: total.balance, creditKobo: total.credit, status: "active", statusReason: null, createdAt: moves[0]!.createdAt });
  }
  const frozen = wallets.find((w) => w.creditKobo > 0)!;
  frozen.status = "frozen";
  frozen.statusReason = "Possible misuse of welcome credit.";
  const pending = new Map<string, () => void>();
  const target = wallets.filter((w) => w.status === "active");
  const approvals: Approval[] = [
    { id: "apr-1", type: "wallet_change", summary: `Ride2Geda credit for ${target[4]!.owner.legalName}`, amountKobo: 250_000, targetType: "wallet", targetId: target[4]!.id, reason: "Driver arrived two hours late", status: "waiting", requestedBy: { id: "demo-support", name: "Demo Support" }, decidedBy: null, decisionNote: null, createdAt: iso(now - 3 * HOUR), decidedAt: null },
    { id: "apr-2", type: "wallet_change", summary: `Ride2Geda credit for ${target[9]!.owner.legalName}`, amountKobo: 5_000_000, targetType: "wallet", targetId: target[9]!.id, reason: "Compensation", status: "declined", requestedBy: { id: "demo-support", name: "Demo Support" }, decidedBy: { id: "demo-finance", name: "Demo Finance" }, decisionNote: "Far above the fare paid. Ask again with the booking reference.", createdAt: iso(now - 50 * HOUR), decidedAt: iso(now - 47 * HOUR) },
  ];
  pending.set("apr-1", () => enter({ wallets, entries }, target[4]!.id, { type: "goodwill_credit", bucket: "credit", amountKobo: 250_000, note: "Driver arrived two hours late", expiresOn: day(now + 90 * DAY) }));

  // Wider payments, growth and safety -----------------------------------------------------
  const completed = base.bookings.filter((b) => b.status === "completed");
  const chargebacks: Chargeback[] = [[2, "Passenger says the trip never happened", "needs_response", 40], [30, "Card holder does not recognise the payment", "submitted", -20], [80, "Charged twice", "won", -300]].map(([i, reason, status, due], n) => {
    const b = completed[i as number]!;
    const payment = base.payments.find((p) => p.bookingId === b.id)!;
    return { id: `cbk-${n + 1}`, paymentId: payment.id, bookingId: b.id, bookingReference: b.reference, passenger: b.passenger, note: null, amountKobo: payment.amountKobo, reason: reason as string, status: status as Chargeback["status"], respondBy: iso(now + (due as number) * HOUR), createdAt: iso(now + ((due as number) - 72) * HOUR) };
  });
  const promotion = (id: string, code: string, description: string, naira: number, from: number, to: number, usageLimit: number, used: number, newCustomersOnly: boolean): Promotion => ({
    id, code, description, creditKobo: naira * 100, creditValidDays: 90, startsAt: iso(now + from * DAY), endsAt: iso(now + to * DAY), usageLimit, used, newCustomersOnly, active: true, createdAt: iso(now + (from - 2) * DAY),
  });
  const promotions = [promotion("prm-1", "WELCOME1K", "₦1,000 towards a first trip", 1000, -100, 40, 2000, 143, true), promotion("prm-2", "NEWYEAR", "₦500 credit around the new year", 500, -2, 8, 500, 21, false), promotion("prm-3", "LAUNCH", "Launch week", 500, -90, -83, 300, 300, false)];
  const COMMENTS: [number, string | null][] = [[5, "Smooth trip and on time."], [5, null], [4, "Good driver, small delay in Lafia."], [5, "Very careful driver."], [3, "The air conditioning did not work."], [1, "He shouted at us. I will report his number: 0800 555 0100."], [4, null]];
  const reviews: AdminReview[] = completed.slice(0, 60).map((b, i) => {
    const [rating, comment] = COMMENTS[i % COMMENTS.length]!;
    return { id: `rev-${i + 1}`, bookingId: b.id, reviewer: b.passenger, reviewee: b.driver, rating, comment, hidden: i === 12, hiddenReason: i === 12 ? "Contains a phone number" : null, createdAt: b.completedAt! };
  });
  const riders = base.users.filter((u) => u.driverStatus === "not_submitted");
  const risk: RiskFlag[] = ([
    ["shared_identity", riders[2]!, "Another account gave the same identity number", "high", 5], ["identity_mismatch", riders[7]!, "NIN name does not match the account", "high", 26], ["many_cancellations", riders[11]!, "6 of the last 8 bookings cancelled", "normal", 60], ["failed_payments", riders[15]!, "9 failed card payments in one hour", "urgent", 2], ["failed_liveness", riders[5]!, "5 failed liveness checks in 24 hours", "high", 12],
  ] as const).map(([kind, u, detail, severity, hours], i) => ({ id: `rsk-${i + 1}`, kind, user: person(u), detail, severity, status: "open", decidedBy: null, decisionNote: null, createdAt: iso(now - hours * HOUR) }));
  const announcements: Announcement[] = [{ id: "ann-1", title: "Holiday travel", body: "Roads are busy this week. Please arrive at the pickup point 20 minutes early.", audience: "everyone", sentAt: iso(now - 3 * DAY), sentBy: "Demo Support", recipients: base.users.length }];
  const actor = { type: "admin" as const, id: "demo-super", name: "Demo Super Admin" };
  const changes = ([
    { id: "chg-1", actor, recordType: "settings", recordId: "settings", kind: "updated", changes: [{ field: "offerExpiryMinutes", before: 60, after: 120 }], createdAt: iso(now - 4 * DAY) },
    { id: "chg-2", actor, recordType: "company", recordId: "com-1", kind: "updated", changes: [{ field: "contactName", before: "Demo Contact", after: companies[0]!.contactName }], createdAt: iso(now - 9 * DAY) },
    ...base.bookings.filter((b) => b.status === "completed").slice(0, 12).map((b, i): ChangeEntry => ({
      id: `chg-b${i}`, actor: { type: "user", id: b.passenger.id, name: b.passenger.legalName }, recordType: "booking", recordId: b.id, kind: "updated", changes: [{ field: "status", before: "in_progress", after: "completed" }], createdAt: b.completedAt!,
    })),
  ] satisfies ChangeEntry[]).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const notes = new Map<string, RecordNote[]>([[riders[0]!.id, [{ id: "note-1", adminName: "Demo Support", body: "Prefers a phone call to a message.", createdAt: iso(now - 6 * DAY) }]]]);
  for (const c of companies) recount(c, { buses, terminals, schedules });
  return { kyc, companies, buses, terminals, schedules, wallets, entries, approvals, pending, notes, chargebacks, promotions, reviews, risk, announcements, changes };
}

export function recount(c: CompanyDetail, db: Pick<OperationsData, "buses" | "terminals" | "schedules">) {
  c.counts = {
    buses: db.buses.filter((b) => b.company.id === c.id).length, drivers: c.drivers.length,
    terminals: db.terminals.filter((t) => t.companies.some((x) => x.id === c.id)).length, schedules: db.schedules.filter((s) => s.company.id === c.id).length,
  };
}

/** Writes one wallet entry and moves the total with it. */
export function enter(db: Pick<OperationsData, "wallets" | "entries">, walletId: string, entry: Pick<WalletEntry, "type" | "bucket" | "amountKobo" | "note" | "expiresOn"> & { bookingId?: string }) {
  const wallet = db.wallets.find((w) => w.id === walletId)!;
  const key = entry.bucket === "credit" ? "creditKobo" : "balanceKobo";
  if (wallet[key] + entry.amountKobo < 0) throw new ApiFailure("The wallet does not hold that much.");
  wallet[key] += entry.amountKobo;
  db.entries.get(walletId)!.unshift({ bookingId: null, ...entry, id: crypto.randomUUID(), balanceAfterKobo: wallet[key], createdAt: new Date().toISOString() });
}

/** Everyone has one wallet, made empty at first use. */
export function walletOf(db: { ops: OperationsData }, owner: AdminPerson): Wallet {
  let wallet = db.ops.wallets.find((w) => w.owner.id === owner.id);
  if (!wallet) {
    wallet = { id: `wal-${owner.id}`, owner: person(owner), balanceKobo: 0, creditKobo: 0, status: "active", statusReason: null, createdAt: new Date().toISOString() };
    db.ops.wallets.push(wallet);
    db.ops.entries.set(wallet.id, []);
  }
  return wallet;
}
