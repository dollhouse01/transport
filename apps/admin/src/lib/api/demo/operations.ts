import type { Admin, AdminRole, ChangedRecord, ChangeEntry, ExpiringDocument, IdentityCheckStatus, KycCase, TripAlert, VerificationDecisionRequest, VerificationStatus } from "../interride-api";
import { ApiFailure, type AdminApi } from "../contract";
import { progressPercent } from "@/lib/geo";
import { can, type Permission } from "@/lib/permissions";
import type { DemoStore } from "./api";
import { matches, paginate, within } from "./helpers";
import { enter, recount, walletOf } from "./operations-seed";
import { CITIES, cityAt, person } from "./seed";

const DAY = 86_400_000;

export interface Tools {
  admin: Admin;
  db: DemoStore;
  need: (permission: Permission) => void;
  reasonNeeded: (reason: string | undefined) => string;
  find: <T extends { id: string }>(list: T[], id: string) => T;
  stamp: () => string;
  log: (action: string, targetType: string, targetId: string | null, detail?: Record<string, unknown>) => void;
  track: (kind: ChangeEntry["kind"], recordType: ChangedRecord, recordId: string, before: object, after: object) => void;
  decide: (record: { status: VerificationStatus; reason: string | null }, request: VerificationDecisionRequest, expiries: (string | null)[]) => void;
}

/** KYC, bus companies, tracking, wallets, promotions, safety and administrators, on sample data. */
export function operationsApi({ admin, db, core, need, reasonNeeded, find, stamp, log, track, decide }: Tools & { core: Pick<AdminApi, "decideDriver"> }) {
  const { ops } = db;
  const me = { id: admin.id, name: admin.name };
  const ref = <T extends { id: string; name: string }>({ id, name }: T) => ({ id, name });
  const cityOf = (id: string) => CITIES.find((c) => c.id === id) ?? (() => { throw new ApiFailure("Choose a city from the list.", 400); })();
  const brief = (c: (typeof ops.kyc)[number]): KycCase => {
    const { id, subjectType, subjectId, name, phone, status, submittedAt, assignedTo, checks } = c;
    return { id, subjectType, subjectId, name, phone, status, submittedAt, assignedTo, checks };
  };
  const recountAll = () => ops.companies.forEach((c) => recount(c, ops));
  /** Moves along the straight line between two cities, as the clock says. */
  const positionAt = (from: string, to: string, share: number) => {
    const [a, b] = [cityAt(from), cityAt(to)];
    const bend = Math.sin(share * Math.PI) * 0.06 * Math.hypot(b.lat - a.lat, b.lng - a.lng);
    return { lat: a.lat + (b.lat - a.lat) * share + bend, lng: a.lng + (b.lng - a.lng) * share - bend };
  };
  const running = () => db.trips.filter((t) => t.status === "in_progress");
  const silence = (index: number) => [1, 2, 9, 3, 48][index % 5]! * 60_000;
  const shareAt = (t: (typeof db.trips)[number], ms: number) => {
    const [start, end] = [Date.parse(t.startedAt ?? t.departureAt), Date.parse(t.estimatedArrivalAt)];
    return Math.min(0.97, Math.max(0, (ms - start) / (end - start)));
  };

  const api = {
    // KYC -------------------------------------------------------------------------------
    async kycCases(query) {
      need("verification.read");
      return paginate(ops.kyc.filter((k) => (!query.assignedTo || (query.assignedTo === "none" ? !k.assignedTo : k.assignedTo?.id === query.assignedTo)) && (!query.subjectType || k.subjectType === query.subjectType) && matches(query, k.status, k.name, k.phone)).map(brief), query);
    },
    async kycCase(id) {
      need("verification.read");
      return ops.kyc.find((k) => k.id === id) ?? null;
    },
    async runCheck(id, type) {
      need("verification.write");
      const kyc = find(ops.kyc, id);
      if (kyc.subjectType !== "company" && !kyc.consentAt) throw new ApiFailure("This person has not agreed to identity checks. Ask them to agree in the app first.");
      if (!kyc.availableChecks.includes(type)) throw new ApiFailure("This check can't be run on this case.", 400);
      const digits = type === "nin" ? kyc.identityNumberMasked?.slice(-4) : undefined;
      const status: IdentityCheckStatus = digits === "0000" ? "not_found" : digits === "1111" ? "mismatch" : digits === "9999" ? "unavailable" : "passed";
      const fields = { nin: ["Name", "Date of birth", "Phone"], driving_licence: ["Name", "Licence number", "Expiry date"], face_match: ["Selfie and NIN photo"], id_photo: ["Selfie and ID photo"], cac: ["Company name", "RC number", "Directors"], bank_account: ["Account name"] }[type];
      const check = {
        id: crypto.randomUUID(), type, status, provider: type === "id_photo" ? "ride2geda" : "test", providerReference: status === "unavailable" || type === "id_photo" ? null : `TEST-${Date.now().toString().slice(-6)}`,
        comparisons: status === "passed" || status === "mismatch" ? fields.map((field, i) => ({ field, result: status === "mismatch" && i === 0 ? ("mismatch" as const) : ("match" as const) })) : [],
        runBy: admin.name, createdAt: stamp(),
      };
      kyc.checkHistory.unshift(check);
      kyc.checks = [check, ...kyc.checks.filter((c) => c.type !== type)];
      log("kyc.check", "kyc", id, { name: kyc.name, check: type, result: status });
    },
    async assignKyc(id, adminId) {
      need("verification.write");
      const kyc = find(ops.kyc, id);
      kyc.assignedTo = adminId ? ref(find(db.admins, adminId)) : null;
      log("kyc.assign", "kyc", id, { name: kyc.name, to: kyc.assignedTo?.name ?? "nobody" });
    },
    async decideKyc(id, request) {
      need("verification.write");
      const kyc = find(ops.kyc, id);
      if (kyc.subjectType === "driver") return core.decideDriver(kyc.subjectId, request);
      const before = { ...kyc };
      decide(kyc, request, kyc.documents.map((d) => d.expiresOn));
      const { status, reason } = kyc;
      if (kyc.subjectType === "company") Object.assign(find(ops.companies, kyc.subjectId), { status, reason });
      else Object.assign(find(db.users, kyc.subjectId).kyc, { status, reason, reviewedAt: stamp() });
      track("updated", kyc.subjectType === "company" ? "company" : "customer_kyc", kyc.subjectId, before, { status, reason });
      log(`kyc.${request.decision}`, "kyc", id, { name: kyc.name, ...(kyc.reason && { reason: kyc.reason }) });
    },

    async expiring(query) {
      need("verification.read");
      const limit = new Date(Date.now() + (query.days ?? 30) * DAY).toISOString().slice(0, 10);
      const rows: ExpiringDocument[] = [];
      const add = (kind: ExpiringDocument["kind"], expiresOn: string | null | undefined, targetType: ExpiringDocument["targetType"], targetId: string, name: string) => {
        if (expiresOn && expiresOn <= limit && (!query.kind || query.kind === kind)) rows.push({ kind, expiresOn, targetType, targetId, name });
      };
      for (const u of db.users) {
        add("driving_licence", u.driver.licenceExpiresOn, "user", u.id, u.legalName);
        for (const v of u.vehicles) for (const type of ["insurance", "roadworthiness"] as const) add(`vehicle_${type}`, v.documents.find((d) => d.type === type)?.expiresOn, "vehicle", v.id, `${v.plateNumber}, ${v.make} ${v.model}`);
      }
      for (const b of ops.buses) {
        add("bus_insurance", b.insuranceExpiresOn, "bus", b.id, `${b.plateNumber}, ${b.company.name}`);
        add("bus_roadworthiness", b.roadworthinessExpiresOn, "bus", b.id, `${b.plateNumber}, ${b.company.name}`);
      }
      for (const c of ops.companies) for (const d of c.documents) add("company_document", d.expiresOn, "company", c.id, c.name);
      return paginate(rows.sort((a, b) => a.expiresOn.localeCompare(b.expiresOn)), query);
    },

    // Companies ----------------------------------------------------------------------------
    async companies(query) {
      need("verification.read");
      return paginate(ops.companies.filter((c) => (!query.cityId || c.city.id === query.cityId) && matches(query, c.status, c.name, c.rcNumber, c.phone, c.city.name)), query);
    },
    async company(id) {
      need("verification.read");
      return ops.companies.find((c) => c.id === id) ?? null;
    },
    async createCompany(request) {
      need("verification.write");
      if (ops.companies.some((c) => c.rcNumber === request.rcNumber)) throw new ApiFailure("A company with this RC number is already registered.");
      const { cityId, directors = [], documents = [], ...rest } = request;
      const id = `com-${ops.companies.length + 1}`;
      const papers = documents.map((d) => ({ ...d, expiresOn: d.expiresOn ?? null }));
      const caseId = `company_${id}`;
      ops.companies.unshift({ ...rest, id, city: cityOf(cityId), status: "pending", reason: null, directors, documents: papers, kycCaseId: caseId, drivers: [], counts: { buses: 0, drivers: 0, terminals: 0, schedules: 0 }, createdAt: stamp() });
      ops.kyc.push({
        id: caseId, subjectType: "company", subjectId: id, name: request.name, phone: request.phone, status: "pending", submittedAt: stamp(), assignedTo: null, checks: [], reason: null, dateOfBirth: null, identityType: null, identityNumberMasked: null,
        licenceNumber: null, address: request.address, rcNumber: request.rcNumber, consentAt: null, documents: papers, sameIdentity: [], liveness: null, availableChecks: ["cac"], checkHistory: [],
      });
      log("company.create", "company", id, { name: request.name });
      track("created", "company", id, {}, {});
      return id;
    },
    async updateCompany(id, request) {
      need("verification.write");
      const company = find(ops.companies, id);
      const { cityId, documents, ...rest } = request;
      const review = documents || (rest.name && rest.name !== company.name) || (rest.rcNumber && rest.rcNumber !== company.rcNumber);
      const papers = documents?.map((d) => ({ ...d, expiresOn: d.expiresOn ?? null }));
      const next = { ...rest, ...(cityId && { city: cityOf(cityId) }), ...(papers && { documents: papers }), ...(review && { status: "pending" as const, reason: null }) };
      track("updated", "company", id, company, next);
      Object.assign(company, next);
      const { status, reason, name, phone, address, rcNumber } = company;
      Object.assign(find(ops.kyc, company.kycCaseId), { status, reason, name, phone, address, rcNumber, documents: company.documents });
      log("company.update", "company", id, { name });
    },
    async addCompanyDriver(id, userId) {
      need("verification.write");
      const company = find(ops.companies, id);
      const user = find(db.users, userId);
      if (user.driverStatus === "not_submitted") throw new ApiFailure("This person has not applied to drive.");
      const now = ops.companies.find((c) => c.drivers.some((d) => d.id === userId));
      if (now) throw new ApiFailure(`This driver already belongs to ${now.name}.`);
      company.drivers.push(person(user));
      recountAll();
      log("company.add_driver", "company", id, { name: company.name, driver: user.legalName });
    },
    async removeCompanyDriver(id, userId) {
      need("verification.write");
      const company = find(ops.companies, id);
      company.drivers = company.drivers.filter((d) => d.id !== userId);
      recountAll();
      log("company.remove_driver", "company", id, { name: company.name });
    },
    async buses(query) {
      need("verification.read");
      return paginate(ops.buses.filter((b) => (!query.companyId || b.company.id === query.companyId) && (!query.service || b.service === query.service) && matches(query, b.verification, b.plateNumber, b.make, b.model, b.company.name)), query);
    },
    async bus(id) {
      need("verification.read");
      return ops.buses.find((b) => b.id === id) ?? null;
    },
    async createBus({ companyId, ...request }) {
      need("verification.write");
      if (ops.buses.some((b) => b.plateNumber === request.plateNumber)) throw new ApiFailure("A bus with this plate number is already registered.");
      const id = `bus-${ops.buses.length + 1}`;
      ops.buses.unshift({ ...request, id, company: ref(find(ops.companies, companyId)), verification: "pending", reason: null, service: "in_service", createdAt: stamp() });
      recountAll();
      log("bus.create", "bus", id, { plate: request.plateNumber });
      track("created", "bus", id, {}, {});
      return id;
    },
    async updateBus(id, request) {
      need("verification.write");
      const bus = find(ops.buses, id);
      track("updated", "bus", id, bus, request);
      Object.assign(bus, request);
      if (bus.service !== "in_service") for (const s of ops.schedules) if (s.bus?.id === id) s.bus = null;
      recountAll();
      log("bus.update", "bus", id, { plate: bus.plateNumber });
    },
    async decideBus(id, request) {
      need("verification.write");
      const bus = find(ops.buses, id);
      const record = { status: bus.verification, reason: bus.reason };
      decide(record, request, [bus.insuranceExpiresOn, bus.roadworthinessExpiresOn]);
      track("updated", "bus", id, bus, { verification: record.status, reason: record.reason });
      Object.assign(bus, { verification: record.status, reason: record.reason });
      log(`bus.${request.decision}`, "bus", id, { plate: bus.plateNumber, ...(record.reason && { reason: record.reason }) });
    },
    async terminals(query) {
      need("verification.read");
      return paginate(ops.terminals.filter((t) => (!query.companyId || t.companies.some((c) => c.id === query.companyId)) && (!query.cityId || t.city.id === query.cityId) && matches(query, t.active ? "active" : "closed", t.name, t.city.name, t.address)), query);
    },
    async terminal(id) {
      need("verification.read");
      return ops.terminals.find((t) => t.id === id) ?? null;
    },
    async createTerminal({ cityId, lat, lng, companyIds, phone, active = true, ...request }) {
      need("verification.write");
      const id = `ter-${ops.terminals.length + 1}`;
      ops.terminals.unshift({ ...request, id, active, phone: phone ?? null, lat: lat ?? null, lng: lng ?? null, city: cityOf(cityId), companies: companyIds.map((c) => ref(find(ops.companies, c))), createdAt: stamp() });
      recountAll();
      log("terminal.create", "terminal", id, { name: request.name });
      track("created", "terminal", id, {}, {});
      return id;
    },
    async updateTerminal(id, { cityId, companyIds, ...request }) {
      need("verification.write");
      const terminal = find(ops.terminals, id);
      const next = { ...request, ...(cityId && { city: cityOf(cityId) }), ...(companyIds && { companies: companyIds.map((c) => ref(find(ops.companies, c))) }) };
      track("updated", "terminal", id, terminal, next);
      Object.assign(terminal, next);
      recountAll();
      log("terminal.update", "terminal", id, { name: terminal.name });
    },
    async schedules(query) {
      need("verification.read");
      return paginate(ops.schedules.filter((s) => (!query.companyId || s.company.id === query.companyId) && (!query.terminalId || s.from.id === query.terminalId || s.to.id === query.terminalId) && (!query.day || s.days.includes(query.day)) &&
        matches(query, s.active ? "active" : "paused", s.company.name, `${s.from.city.name} to ${s.to.city.name}`, s.bus?.plateNumber)).sort((a, b) => a.departsAt.localeCompare(b.departsAt)), query);
    },
    async createSchedule({ companyId, fromTerminalId, toTerminalId, busId, active = true, ...request }) {
      need("verification.write");
      const [company, from, to] = [find(ops.companies, companyId), find(ops.terminals, fromTerminalId), find(ops.terminals, toTerminalId)];
      if (company.status !== "approved") throw new ApiFailure("Approve the company before adding departures.");
      if (from.city.id === to.city.id) throw new ApiFailure("Choose terminals in two different cities.", 400);
      const bus = busId ? find(ops.buses, busId) : null;
      if (bus && bus.company.id !== companyId) throw new ApiFailure("That bus belongs to another company.", 400);
      const id = `sch-${ops.schedules.length + 1}`;
      const end = (t: typeof from) => ({ id: t.id, name: t.name, city: t.city });
      ops.schedules.push({ ...request, id, active, company: ref(company), from: end(from), to: end(to), bus: bus && { id: bus.id, plateNumber: bus.plateNumber }, createdAt: stamp() });
      recountAll();
      log("schedule.create", "schedule", id, { name: `${from.city.name} to ${to.city.name}` });
      track("created", "schedule", id, {}, {});
    },
    async updateSchedule(id, { active, farePerSeatKobo, departsAt, days, busId }) {
      need("verification.write");
      const s = find(ops.schedules, id);
      const bus = busId ? find(ops.buses, busId) : null;
      const next = {
        ...(active !== undefined && { active }), ...(farePerSeatKobo !== undefined && { farePerSeatKobo }), ...(departsAt && { departsAt }), ...(days && { days }),
        ...(busId !== undefined && { bus: bus && { id: bus.id, plateNumber: bus.plateNumber } }),
      };
      track("updated", "schedule", id, s, next);
      Object.assign(s, next);
      log("schedule.update", "schedule", id, { name: `${s.from.city.name} to ${s.to.city.name}` });
    },
    async deleteSchedule(id) {
      need("verification.write");
      const s = find(ops.schedules, id);
      ops.schedules.splice(ops.schedules.indexOf(s), 1);
      recountAll();
      track("deleted", "schedule", id, {}, {});
      log("schedule.delete", "schedule", id, { name: `${s.from.city.name} to ${s.to.city.name}` });
    },
    async cities() {
      return CITIES;
    },

    // Tracking --------------------------------------------------------------------------------
    async tracker() {
      const soon = db.trips.filter((t) => (t.status === "published" || t.status === "full") && Date.parse(t.departureAt) < Date.now() + 2 * 3_600_000);
      return [...running(), ...soon].map((t, i) => {
        const moving = t.status === "in_progress";
        const at = Date.now() - silence(i);
        const lastLocation = moving ? { ...positionAt(t.origin.id, t.destination.id, shareAt(t, at)), recordedAt: new Date(at).toISOString() } : null;
        const [origin, destination] = [t.origin, t.destination].map(({ name, lat, lng }) => ({ name, lat, lng })) as [{ name: string; lat: number; lng: number }, { name: string; lat: number; lng: number }];
        const sos = db.tickets.find((x) => x.tripId === t.id && x.category === "sos" && x.status !== "resolved" && x.status !== "closed");
        const alerts: TripAlert[] = [
          ...(sos ? ["sos" as const] : []), ...(moving && silence(i) >= 15 * 60_000 ? ["signal_lost" as const] : []),
          ...(moving && Date.parse(t.estimatedArrivalAt) < Date.now() ? ["overdue" as const] : []), ...(!moving && Date.parse(t.departureAt) < Date.now() ? ["late_start" as const] : []),
        ];
        const seats = (statuses: string[]) => db.bookings.filter((b) => b.tripId === t.id && statuses.includes(b.status)).reduce((n, b) => n + b.seats, 0);
        return {
          tripId: t.id, route: `${t.origin.name} to ${t.destination.name}`, status: t.status, driver: t.driver, plateNumber: t.vehicle.plateNumber, vehicle: `${t.vehicle.make} ${t.vehicle.model}`, departureAt: t.departureAt,
          estimatedArrivalAt: t.estimatedArrivalAt, startedAt: t.startedAt, origin, destination, passengersAboard: seats(["checked_in", "in_progress"]), passengersExpected: seats(["confirmed", "checked_in", "in_progress"]),
          lastLocation, progressPercent: lastLocation && progressPercent(origin, destination, lastLocation), alerts, openSosTicketId: sos?.id ?? null,
        };
      });
    },
    async trail(tripId) {
      const index = running().findIndex((t) => t.id === tripId);
      const trip = running()[index];
      if (!trip) return [];
      const start = Date.parse(trip.startedAt ?? trip.departureAt);
      const points = [];
      for (let ms = start; ms <= Date.now() - silence(index); ms += 5 * 60_000) points.push({ ...positionAt(trip.origin.id, trip.destination.id, shareAt(trip, ms)), recordedAt: new Date(ms).toISOString() });
      return points;
    },

    // Wallets -----------------------------------------------------------------------------------
    async wallets(query) {
      need("payments.read");
      return paginate(ops.wallets.filter((w) => matches(query, w.status, w.owner.legalName, w.owner.phone)).sort((a, b) => b.balanceKobo + b.creditKobo - a.balanceKobo - a.creditKobo), query);
    },
    async walletsSummary() {
      need("payments.read");
      const total = (key: "balanceKobo" | "creditKobo") => ops.wallets.reduce((n, w) => n + w[key], 0);
      return { wallets: ops.wallets.length, frozen: ops.wallets.filter((w) => w.status === "frozen").length, balanceKobo: total("balanceKobo"), creditKobo: total("creditKobo") };
    },
    async wallet(id) {
      need("payments.read");
      // Everyone's wallet is made at first use, so a person without one has it from here on.
      const owner = db.users.find((u) => `wal-${u.id}` === id);
      return owner ? walletOf(db, owner) : null;
    },
    async walletEntries(id, query) {
      need("payments.read");
      return paginate(ops.entries.get(id) ?? [], query);
    },
    async requestWalletChange(walletId, { bucket, amountKobo, note, expiresOn }) {
      need("wallets.ask");
      const wallet = find(ops.wallets, walletId);
      const reason = reasonNeeded(note);
      if (!Number.isInteger(amountKobo) || amountKobo === 0) throw new ApiFailure("Enter an amount.", 400);
      const id = crypto.randomUUID();
      const credit = bucket === "credit";
      ops.approvals.unshift({ id, type: "wallet_change", summary: `${credit ? "Ride2Geda credit" : "Balance correction"} for ${wallet.owner.legalName}`, amountKobo, targetType: "wallet", targetId: walletId, reason, status: "waiting", requestedBy: me, decidedBy: null, decisionNote: null, createdAt: stamp(), decidedAt: null });
      ops.pending.set(id, () => enter(ops, walletId, { type: credit && amountKobo > 0 ? "goodwill_credit" : "adjustment", bucket, amountKobo, note: reason, expiresOn: expiresOn ?? null }));
      log("wallet.change_request", "wallet", walletId, { name: wallet.owner.legalName, amountKobo, reason });
    },
    async freezeWallet(id, reason) {
      need("payments.write");
      const wallet = find(ops.wallets, id);
      Object.assign(wallet, { statusReason: reasonNeeded(reason), status: "frozen" });
      log("wallet.freeze", "wallet", id, { name: wallet.owner.legalName, reason });
    },
    async unfreezeWallet(id) {
      need("payments.write");
      const wallet = find(ops.wallets, id);
      Object.assign(wallet, { statusReason: null, status: "active" });
      log("wallet.unfreeze", "wallet", id, { name: wallet.owner.legalName });
    },
    async approvals(query) {
      need("payments.read");
      return paginate(ops.approvals.filter((a) => (!query.type || a.type === query.type) && matches(query, a.status, a.summary, a.requestedBy.name)), query);
    },
    async approve(id, note) {
      need("payments.write");
      const a = find(ops.approvals, id);
      if (a.status !== "waiting") throw new ApiFailure("Someone has already decided this.");
      if (a.requestedBy.id === admin.id) throw new ApiFailure("You asked for this, so another administrator has to approve it.", 403, "OWN_REQUEST");
      ops.pending.get(id)!();
      Object.assign(a, { status: "approved", decidedBy: me, decidedAt: stamp(), decisionNote: note || null });
      log("approval.approve", "approval", id, { name: a.summary, amountKobo: a.amountKobo });
    },
    async decline(id, note) {
      need("payments.write");
      const a = find(ops.approvals, id);
      if (a.status !== "waiting") throw new ApiFailure("Someone has already decided this.");
      Object.assign(a, { decisionNote: reasonNeeded(note), status: "declined", decidedBy: me, decidedAt: stamp() });
      log("approval.decline", "approval", id, { name: a.summary, reason: note });
    },

    // Payments and growth ---------------------------------------------------------------------------
    async chargebacks(query) {
      need("payments.read");
      return paginate(ops.chargebacks.filter((c) => matches(query, c.status, c.bookingReference, c.reason)), query);
    },
    async updateChargeback(id, { status, note }) {
      need("payments.write");
      const c = find(ops.chargebacks, id);
      if (c.status === "won" || c.status === "lost") throw new ApiFailure("This chargeback is already closed.");
      Object.assign(c, { status, note: note || c.note });
      if (status === "lost") db.ledger.unshift({ id: crypto.randomUUID(), type: "chargeback", amountKobo: -c.amountKobo, bookingId: c.bookingId, bookingReference: c.bookingReference, reference: id, createdAt: stamp() });
      log("chargeback.update", "chargeback", id, { booking: c.bookingReference, status, ...(note && { note }) });
    },
    async promotions(query) {
      need("payments.read");
      const now = stamp();
      return paginate(ops.promotions.filter((p) => matches(query, p.active && p.endsAt > now ? "active" : "ended", p.code, p.description)), query);
    },
    async createPromotion(request) {
      need("payments.write");
      if (ops.promotions.some((p) => p.code === request.code)) throw new ApiFailure("This code already exists.");
      const id = crypto.randomUUID();
      ops.promotions.unshift({ ...request, id, used: 0, active: true, createdAt: stamp() });
      log("promotion.create", "promotion", id, { name: request.code });
      track("created", "promotion", id, {}, {});
    },
    async updatePromotion(id, request) {
      need("payments.write");
      const p = find(ops.promotions, id);
      track("updated", "promotion", id, p, request);
      Object.assign(p, request);
      log("promotion.update", "promotion", id, { name: p.code, ...request });
    },
    async reviews(query) {
      need("reviews.read");
      return paginate(ops.reviews.filter((r) => (!query.userId || r.reviewee.id === query.userId || r.reviewer.id === query.userId) && (!query.maxRating || r.rating <= query.maxRating) && matches(query, r.hidden ? "hidden" : "visible", r.comment, r.reviewer.legalName, r.reviewee.legalName)), query);
    },
    async hideReview(id, reason) {
      need("support.write");
      const r = find(ops.reviews, id);
      Object.assign(r, { hiddenReason: reasonNeeded(reason), hidden: true });
      log("review.hide", "review", id, { name: r.reviewee.legalName, reason });
    },
    async showReview(id) {
      need("support.write");
      const r = find(ops.reviews, id);
      Object.assign(r, { hiddenReason: null, hidden: false });
      log("review.show", "review", id, { name: r.reviewee.legalName });
    },
    async riskFlags(query) {
      need("verification.read");
      return paginate(ops.risk.filter((r) => (!query.userId || r.user.id === query.userId) && (!query.kind || r.kind === query.kind) && matches(query, r.status, r.user.legalName, r.detail)), query);
    },
    async decideRiskFlag(id, status, note) {
      need("verification.write");
      const r = find(ops.risk, id);
      if (r.status !== "open") throw new ApiFailure("Someone has already closed this flag.");
      Object.assign(r, { decisionNote: reasonNeeded(note), status, decidedBy: me });
      log("risk.decide", "risk", id, { name: r.user.legalName, outcome: status, reason: r.decisionNote });
    },
    async announcements(query) {
      need("support.write");
      return paginate(ops.announcements, query);
    },
    async sendAnnouncement(request) {
      need("support.write");
      const recipients = db.users.filter((u) => u.status === "active" && (request.audience === "everyone" || (u.driverStatus === "approved") === (request.audience === "drivers"))).length;
      const id = crypto.randomUUID();
      ops.announcements.unshift({ ...request, id, sentAt: stamp(), sentBy: admin.name, recipients });
      log("announcement.send", "announcement", id, { name: request.title, audience: request.audience });
    },
    // Administrators --------------------------------------------------------------------------------
    async adminSessions(id) {
      need("admins");
      const row = find(db.admins, id);
      return row.active && row.lastLoginAt ? [{ id: `ses-${id}`, ip: "102.89.0.10", userAgent: "Chrome on Windows", createdAt: row.lastLoginAt, lastSeenAt: id === admin.id ? stamp() : row.lastLoginAt, current: id === admin.id }] : [];
    },
    async signOutAdmin(id) {
      need("admins");
      log("admin.sign_out", "admin", id, { name: find(db.admins, id).name });
    },
    async changes(query) {
      need("audit");
      const inside = within(query.from, query.to);
      return paginate(ops.changes.filter((c) => (!query.recordType || c.recordType === query.recordType) && (!query.recordId || c.recordId === query.recordId) && (!query.actorId || c.actor.id === query.actorId) && inside(c.createdAt)), query);
    },
    async roles() {
      const own = (role: AdminRole, area: string, read: Permission | null, write: Permission | null) => ({ area, read: !read || can(role, read), write: write ? can(role, write) : false });
      return (["super_admin", "verifier", "support", "finance"] as const).map((role) => ({
        role,
        areas: [
          own(role, "Overview, analytics, trips, tracker, bookings", null, null), own(role, "Customer and driver lists, notes", null, "users.write"), own(role, "KYC, companies, buses, terminals, risk", "verification.read", "verification.write"),
          own(role, "Support tickets, disputes", "tickets.read", "support.write"), own(role, "Payments, wallets, approvals, promotions", "payments.read", "payments.write"), own(role, "Settings", null, "settings.write"),
          own(role, "Administrators, audit log, change log", "admins", "admins"),
        ],
      }));
    },
    async logout() {},
    async startTwoStep() {
      return { secret: "JBSWY3DPEHPK3PXP", otpauthUrl: `otpauth://totp/Ride2Geda:${encodeURIComponent(admin.email)}?secret=JBSWY3DPEHPK3PXP&issuer=Ride2Geda` };
    },
    async confirmTwoStep(code) {
      if (code !== "123456") throw new ApiFailure("That code is not right. On sample data, use 123456.", 403, "TWO_STEP_INVALID");
      find(db.admins, admin.id).twoStep = true;
    },
    async stopTwoStep(code) {
      if (code !== "123456") throw new ApiFailure("That code is not right. On sample data, use 123456.", 403, "TWO_STEP_INVALID");
      find(db.admins, admin.id).twoStep = false;
    },
  } satisfies Partial<AdminApi>;
  return api;
}
