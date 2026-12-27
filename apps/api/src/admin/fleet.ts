import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Injectable,
  Param,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { aliasedTable, and, asc, count, desc, eq, inArray, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import type {
  Bus,
  BusRequest,
  Company,
  CompanyDetail,
  CompanyRequest,
  ExpiringDocument,
  Page,
  Schedule,
  ScheduleRequest,
  ServiceStatus,
  Terminal,
  TerminalRequest,
  UpdateBusRequest,
  VerificationDecisionRequest,
} from '../../contract/interride-api.js';
import { plateNumber } from '../accounts/drivers.controller.js';
import { FilesService } from '../accounts/files.service.js';
import { type Actor, CurrentAdmin, ForAdmin } from '../common/auth.js';
import { city, knownCity } from '../common/cities.js';
import { conflict, invalid, isDuplicate, notFound, wrongState } from '../common/errors.js';
import { DAY, inFuture, iso, lagosDate } from '../common/time.js';
import { email, isoDate, limitOf, nairaAmount, pageQuery, type Paging, phone, shape, text, uuid, uuidParam, valid } from '../common/validation.js';
import { byKey, fetchIn } from '../common/views.js';
import { Db, type Tx } from '../db/db.js';
import {
  buses,
  companies,
  companyDocuments,
  driverProfiles,
  schedules,
  terminalCompanies,
  terminals,
  users,
  vehicles,
} from '../db/schema.js';
import { audit } from './audit.js';
import { listQuery, type ListQuery, matches, pagingOf, person } from './lists.js';
import { decision, OUTCOME } from './people.js';

type CompanyRow = typeof companies.$inferSelect;
type TerminalRow = typeof terminals.$inferSelect;
type FleetQuery = ListQuery & { companyId?: string; cityId?: string; service?: ServiceStatus; terminalId?: string; day?: number };
type ExpiringQuery = Paging & { days: number; kind?: ExpiringDocument['kind'] };

const total = sql<number>`count(*) over ()`.mapWith(Number);
const fromTerminals = aliasedTable(terminals, 'from_terminals');
const toTerminals = aliasedTable(terminals, 'to_terminals');

/** Transport companies and what they run. Records only: no seat is sold from here yet. */
@Injectable()
export class FleetService {
  constructor(
    private readonly db: Db,
    private readonly files: FilesService,
  ) {}

  // ── Companies ──

  private async countBy(table: typeof buses | typeof driverProfiles | typeof terminalCompanies | typeof schedules, ids: string[]) {
    const rows = await fetchIn(ids, (list) =>
      this.db.orm.select({ id: table.companyId, n: count() }).from(table).where(inArray(table.companyId, list)).groupBy(table.companyId),
    );
    return new Map(rows.map((r) => [r.id, r.n]));
  }

  private async companyRows(rows: CompanyRow[]): Promise<Company[]> {
    const ids = rows.map((c) => c.id);
    const [bus, driver, terminal, schedule] = [
      await this.countBy(buses, ids),
      await this.countBy(driverProfiles, ids),
      await this.countBy(terminalCompanies, ids),
      await this.countBy(schedules, ids),
    ];
    return rows.map((c) => ({
      id: c.id,
      name: c.name,
      rcNumber: c.rcNumber,
      status: c.status,
      phone: c.phone,
      email: c.email,
      city: city(c.cityId),
      counts: {
        buses: bus.get(c.id) ?? 0,
        drivers: driver.get(c.id) ?? 0,
        terminals: terminal.get(c.id) ?? 0,
        schedules: schedule.get(c.id) ?? 0,
      },
      createdAt: iso(c.createdAt),
    }));
  }

  async companies(query: FleetQuery): Promise<Page<Company>> {
    const { limit, offset } = limitOf(query);
    const rows = await this.db.orm
      .select({ company: companies, total })
      .from(companies)
      .where(
        and(
          matches(query.q, companies.name, companies.rcNumber, companies.phone, companies.contactName),
          query.status ? eq(sql`${companies.status}`, query.status) : undefined,
          query.cityId ? eq(companies.cityId, query.cityId) : undefined,
        ),
      )
      .orderBy(asc(companies.name), companies.id)
      .limit(limit)
      .offset(offset);
    return { items: await this.companyRows(rows.map((r) => r.company)), total: rows[0]?.total ?? 0, ...pagingOf(query) };
  }

  async company(id: string): Promise<CompanyDetail> {
    const q = this.db.orm;
    const [row] = await q.select().from(companies).where(eq(companies.id, id));
    if (!row) throw notFound('Company');
    const papers = await q.select().from(companyDocuments).where(eq(companyDocuments.companyId, id));
    const drivers = await q
      .select({ user: users })
      .from(driverProfiles)
      .innerJoin(users, eq(users.id, driverProfiles.userId))
      .where(eq(driverProfiles.companyId, id))
      .orderBy(asc(users.legalName));
    return {
      ...(await this.companyRows([row]))[0]!,
      reason: row.reason,
      address: row.address,
      contactName: row.contactName,
      directors: row.directors,
      documents: papers.map((d) => ({ type: d.type, fileId: d.fileId, expiresOn: d.expiresOn })),
      kycCaseId: `company_${id}`,
      drivers: drivers.map((d) => person(d.user)),
    };
  }

  /** Creates without an id, changes with one. */
  async saveCompany(actor: Actor, id: string | null, { documents, ...input }: Partial<CompanyRequest>): Promise<CompanyDetail> {
    if (input.cityId) knownCity(input.cityId, 'cityId');
    if (documents) await this.files.requireCompanyPapers(Object.fromEntries(documents.map((d, i) => [`documents.${i}.fileId`, d.fileId])));
    const saved = await guard('rcNumber', 'A company with this RC number is already here', () =>
      this.db.tx(async (tx) => {
        const [before] = id ? await tx.select().from(companies).where(eq(companies.id, id)).for('update') : [];
        if (id && !before) throw notFound('Company');
        // What was approved is no longer what is written here.
        const again =
          !before ||
          documents !== undefined ||
          (input.name !== undefined && input.name !== before.name) ||
          (input.rcNumber !== undefined && input.rcNumber !== before.rcNumber);
        if (again && before?.status === 'suspended') throw wrongState('This company is suspended. Decide that first.');
        const values = { ...input, ...(again && { status: 'pending' as const, reason: null, submittedAt: new Date(), reviewedAt: null, reviewedBy: null }) };
        const [row] = before
          ? Object.keys(values).length
            ? await tx.update(companies).set(values).where(eq(companies.id, before.id)).returning()
            : [before]
          : await tx.insert(companies).values(values as typeof companies.$inferInsert).returning();
        if (documents) {
          await tx.delete(companyDocuments).where(eq(companyDocuments.companyId, row!.id));
          if (documents.length) await tx.insert(companyDocuments).values(documents.map((d) => ({ ...d, companyId: row!.id })));
        }
        await audit(tx, actor, before ? 'company.update' : 'company.create', { type: 'company', id: row!.id }, { fields: Object.keys({ ...input, ...(documents && { documents }) }) });
        return row!;
      }),
    );
    return this.company(saved.id);
  }

  async setDriver(actor: Actor, companyId: string, userId: string, works: boolean): Promise<CompanyDetail> {
    if (!(await this.db.orm.$count(companies, eq(companies.id, companyId)))) throw notFound('Company');
    await this.db.tx(async (tx) => {
      const rows = await tx
        .update(driverProfiles)
        .set({ companyId: works ? companyId : null })
        .where(and(eq(driverProfiles.userId, userId), works ? undefined : eq(driverProfiles.companyId, companyId)))
        .returning();
      if (!rows.length) throw invalid('userId', works ? 'This person has not applied to drive' : 'This driver is not with the company');
      await audit(tx, actor, works ? 'company.add_driver' : 'company.remove_driver', { type: 'company', id: companyId }, { userId });
    });
    return this.company(companyId);
  }

  // ── Buses ──

  private selectBuses() {
    return this.db.orm.select({ bus: buses, company: companies, total }).from(buses).innerJoin(companies, eq(companies.id, buses.companyId));
  }

  private busRow = ({ bus, company }: { bus: typeof buses.$inferSelect; company: CompanyRow }): Bus => ({
    id: bus.id,
    company: { id: company.id, name: company.name },
    plateNumber: bus.plateNumber,
    make: bus.make,
    model: bus.model,
    year: bus.year,
    seats: bus.seats,
    airConditioned: bus.airConditioned,
    verification: bus.status,
    reason: bus.reason,
    service: bus.service,
    insuranceExpiresOn: bus.insuranceExpiresOn,
    roadworthinessExpiresOn: bus.roadworthinessExpiresOn,
    createdAt: iso(bus.createdAt),
  });

  async buses(query: FleetQuery): Promise<Page<Bus>> {
    const { limit, offset } = limitOf(query);
    const rows = await this.selectBuses()
      .where(
        and(
          matches(query.q, buses.plateNumber, buses.make, buses.model, companies.name),
          query.status ? eq(sql`${buses.status}`, query.status) : undefined,
          query.companyId ? eq(buses.companyId, query.companyId) : undefined,
          query.service ? eq(buses.service, query.service) : undefined,
        ),
      )
      .orderBy(desc(buses.createdAt), buses.id)
      .limit(limit)
      .offset(offset);
    return { items: rows.map(this.busRow), total: rows[0]?.total ?? 0, ...pagingOf(query) };
  }

  async bus(id: string): Promise<Bus> {
    const [row] = await this.selectBuses().where(eq(buses.id, id));
    if (!row) throw notFound('Bus');
    return this.busRow(row);
  }

  async saveBus(actor: Actor, id: string | null, input: Partial<BusRequest> & UpdateBusRequest): Promise<Bus> {
    if (input.companyId && !(await this.db.orm.$count(companies, eq(companies.id, input.companyId)))) throw invalid('companyId', 'Choose a company');
    if (input.plateNumber && (await this.db.orm.$count(vehicles, eq(vehicles.plateNumber, input.plateNumber)))) {
      throw conflict('PLATE_TAKEN', 'A private car has this plate number');
    }
    const saved = await guard('plate', 'This plate number is already registered', () =>
      this.db.tx(async (tx) => {
        const [before] = id ? await tx.select().from(buses).where(eq(buses.id, id)).for('update') : [];
        if (id && !before) throw notFound('Bus');
        const { service: _service, ...facts } = input;
        const again = before && Object.entries(facts).some(([k, v]) => v !== undefined && before[k as keyof typeof before] !== v);
        if (again && before.status === 'suspended') throw wrongState('This bus is suspended. Decide that first.');
        const [row] = before
          ? await tx.update(buses).set({ ...input, ...(again && { status: 'pending' as const, reason: null }) }).where(eq(buses.id, before.id)).returning()
          : await tx.insert(buses).values(input as BusRequest).returning();
        await audit(tx, actor, before ? 'bus.update' : 'bus.create', { type: 'bus', id: row!.id }, { fields: Object.keys(input) });
        return row!;
      }),
    );
    return this.bus(saved.id);
  }

  async decideBus(actor: Actor, id: string, { decision, reason }: VerificationDecisionRequest): Promise<Bus> {
    await this.db.tx(async (tx) => {
      const [bus] = await tx.select().from(buses).where(eq(buses.id, id)).for('update');
      if (!bus) throw notFound('Bus');
      if (decision === 'approve' && (bus.insuranceExpiresOn < lagosDate() || bus.roadworthinessExpiresOn < lagosDate())) {
        throw wrongState("The bus's insurance or roadworthiness has expired");
      }
      await tx.update(buses).set({ status: OUTCOME[decision], reason: reason ?? null }).where(eq(buses.id, id));
      await audit(tx, actor, `bus.${decision}`, { type: 'bus', id }, { from: bus.status, reason });
    });
    return this.bus(id);
  }

  // ── Terminals ──

  private async terminalRows(rows: TerminalRow[]): Promise<Terminal[]> {
    const links = await fetchIn(rows.map((t) => t.id), (ids) =>
      this.db.orm
        .select({ terminalId: terminalCompanies.terminalId, id: companies.id, name: companies.name })
        .from(terminalCompanies)
        .innerJoin(companies, eq(companies.id, terminalCompanies.companyId))
        .where(inArray(terminalCompanies.terminalId, ids))
        .orderBy(asc(companies.name)),
    );
    return rows.map(({ cityId, createdAt, ...t }) => ({
      ...t,
      city: city(cityId),
      companies: links.filter((l) => l.terminalId === t.id).map(({ id, name }) => ({ id, name })),
      createdAt: iso(createdAt),
    }));
  }

  async terminals(query: FleetQuery): Promise<Page<Terminal>> {
    const q = this.db.orm;
    const { limit, offset } = limitOf(query);
    const rows = await q
      .select({ terminal: terminals, total })
      .from(terminals)
      .where(
        and(
          matches(query.q, terminals.name, terminals.address, terminals.cityId),
          query.status ? eq(terminals.active, query.status === 'active') : undefined,
          query.cityId ? eq(terminals.cityId, query.cityId) : undefined,
          query.companyId
            ? inArray(terminals.id, q.select({ id: terminalCompanies.terminalId }).from(terminalCompanies).where(eq(terminalCompanies.companyId, query.companyId)))
            : undefined,
        ),
      )
      .orderBy(asc(terminals.name), terminals.id)
      .limit(limit)
      .offset(offset);
    return { items: await this.terminalRows(rows.map((r) => r.terminal)), total: rows[0]?.total ?? 0, ...pagingOf(query) };
  }

  async terminal(id: string): Promise<Terminal> {
    const [row] = await this.db.orm.select().from(terminals).where(eq(terminals.id, id));
    if (!row) throw notFound('Terminal');
    return (await this.terminalRows([row]))[0]!;
  }

  async saveTerminal(actor: Actor, id: string | null, { companyIds, ...input }: Partial<TerminalRequest>): Promise<Terminal> {
    if (input.cityId) knownCity(input.cityId, 'cityId');
    const wanted = companyIds && [...new Set(companyIds)];
    if (wanted?.length && (await this.db.orm.$count(companies, inArray(companies.id, wanted))) !== wanted.length) {
      throw invalid('companyIds', 'Choose companies from the list');
    }
    const saved = await this.db.tx(async (tx) => {
      const [row] = id
        ? Object.keys(input).length
          ? await tx.update(terminals).set(input).where(eq(terminals.id, id)).returning()
          : await tx.select().from(terminals).where(eq(terminals.id, id))
        : await tx.insert(terminals).values(input as typeof terminals.$inferInsert).returning();
      if (!row) throw notFound('Terminal');
      if (wanted) {
        await tx.delete(terminalCompanies).where(eq(terminalCompanies.terminalId, row.id));
        if (wanted.length) await tx.insert(terminalCompanies).values(wanted.map((companyId) => ({ companyId, terminalId: row.id })));
      }
      await audit(tx, actor, id ? 'terminal.update' : 'terminal.create', { type: 'terminal', id: row.id }, { fields: Object.keys({ ...input, ...(wanted && { companyIds }) }) });
      return row;
    });
    return this.terminal(saved.id);
  }

  // ── Schedules ──

  private selectSchedules() {
    return this.db.orm
      .select({ schedule: schedules, company: companies, from: fromTerminals, to: toTerminals, bus: buses, total })
      .from(schedules)
      .innerJoin(companies, eq(companies.id, schedules.companyId))
      .innerJoin(fromTerminals, eq(fromTerminals.id, schedules.fromTerminalId))
      .innerJoin(toTerminals, eq(toTerminals.id, schedules.toTerminalId))
      .leftJoin(buses, eq(buses.id, schedules.busId));
  }

  private scheduleRow = (r: {
    schedule: typeof schedules.$inferSelect;
    company: CompanyRow;
    from: TerminalRow;
    to: TerminalRow;
    bus: typeof buses.$inferSelect | null;
  }): Schedule => {
    const place = (t: TerminalRow) => ({ id: t.id, name: t.name, city: city(t.cityId) });
    const { id, days, departsAt, durationMinutes, farePerSeatKobo, active, createdAt } = r.schedule;
    return {
      id,
      company: { id: r.company.id, name: r.company.name },
      from: place(r.from),
      to: place(r.to),
      bus: r.bus && { id: r.bus.id, plateNumber: r.bus.plateNumber },
      days,
      departsAt,
      durationMinutes,
      farePerSeatKobo,
      active,
      createdAt: iso(createdAt),
    };
  };

  async schedules(query: FleetQuery): Promise<Page<Schedule>> {
    const { limit, offset } = limitOf(query);
    const rows = await this.selectSchedules()
      .where(
        and(
          matches(query.q, companies.name, fromTerminals.name, toTerminals.name),
          query.status ? eq(schedules.active, query.status === 'active') : undefined,
          query.companyId ? eq(schedules.companyId, query.companyId) : undefined,
          query.terminalId ? or(eq(schedules.fromTerminalId, query.terminalId), eq(schedules.toTerminalId, query.terminalId)) : undefined,
          query.day ? sql`${query.day} = any(${schedules.days})` : undefined,
        ),
      )
      .orderBy(asc(schedules.departsAt), schedules.id)
      .limit(limit)
      .offset(offset);
    return { items: rows.map(this.scheduleRow), total: rows[0]?.total ?? 0, ...pagingOf(query) };
  }

  async saveSchedule(actor: Actor, id: string | null, input: Partial<ScheduleRequest>): Promise<Schedule> {
    const saved = await this.db.tx(async (tx) => {
      const [before] = id ? await tx.select().from(schedules).where(eq(schedules.id, id)).for('update') : [];
      if (id && !before) throw notFound('Schedule');
      await this.checkSchedule(tx, { ...before, ...input } as ScheduleRequest);
      const values = { ...input, ...(input.days && { days: [...new Set(input.days)].sort() }) };
      const [row] = before
        ? await tx.update(schedules).set(values).where(eq(schedules.id, before.id)).returning()
        : await tx.insert(schedules).values(values as typeof schedules.$inferInsert).returning();
      await audit(tx, actor, before ? 'schedule.update' : 'schedule.create', { type: 'schedule', id: row!.id }, { fields: Object.keys(input) });
      return row!;
    });
    const [row] = await this.selectSchedules().where(eq(schedules.id, saved.id));
    return this.scheduleRow(row!);
  }

  private async checkSchedule(tx: Tx, s: ScheduleRequest) {
    if (!(await tx.$count(companies, eq(companies.id, s.companyId)))) throw invalid('companyId', 'Choose a company');
    const ends = byKey(await tx.select().from(terminals).where(inArray(terminals.id, [s.fromTerminalId, s.toTerminalId])), 'id');
    const [from, to] = [ends.get(s.fromTerminalId), ends.get(s.toTerminalId)];
    if (!from) throw invalid('fromTerminalId', 'Choose a terminal');
    if (!to) throw invalid('toTerminalId', 'Choose a terminal');
    if (from.cityId === to.cityId) throw invalid('toTerminalId', 'Choose a terminal in another city');
    if (s.busId && !(await tx.$count(buses, and(eq(buses.id, s.busId), eq(buses.companyId, s.companyId))))) {
      throw invalid('busId', "Choose one of the company's buses");
    }
  }

  async deleteSchedule(actor: Actor, id: string) {
    await this.db.tx(async (tx) => {
      const rows = await tx.delete(schedules).where(eq(schedules.id, id)).returning();
      if (!rows.length) throw notFound('Schedule');
      await audit(tx, actor, 'schedule.delete', { type: 'schedule', id });
    });
  }

  // ── Expiring documents ──

  async expiring(query: ExpiringQuery): Promise<Page<ExpiringDocument>> {
    const { limit, offset } = limitOf(query);
    const until = lagosDate(inFuture(query.days * DAY));
    const { rows } = await this.db.orm.execute<Record<'kind' | 'expires_on' | 'target_type' | 'target_id' | 'name' | 'total', string>>(sql`
      select kind, expires_on::text, target_type, target_id, name, count(*) over () as total from (
        select 'driving_licence' as kind, d.licence_expires_on as expires_on, 'user' as target_type, d.user_id as target_id, u.legal_name as name
          from driver_profiles d join users u on u.id = d.user_id where d.status in ('approved', 'expired')
        union all
        select 'vehicle_' || d.type, d.expires_on, 'vehicle', v.id, v.plate_number || ', ' || v.make || ' ' || v.model
          from vehicle_documents d join vehicles v on v.id = d.vehicle_id
          where d.type in ('insurance', 'roadworthiness') and v.status in ('approved', 'expired')
        union all
        select 'bus_insurance', b.insurance_expires_on, 'bus', b.id, b.plate_number || ', ' || c.name
          from buses b join companies c on c.id = b.company_id where b.service <> 'retired'
        union all
        select 'bus_roadworthiness', b.roadworthiness_expires_on, 'bus', b.id, b.plate_number || ', ' || c.name
          from buses b join companies c on c.id = b.company_id where b.service <> 'retired'
        union all
        select 'company_document', d.expires_on, 'company', c.id, c.name || ', ' || replace(d.type, '_', ' ')
          from company_documents d join companies c on c.id = d.company_id
      ) papers
      where expires_on <= ${until} ${query.kind ? sql`and kind = ${query.kind}` : sql``}
      order by expires_on, target_id limit ${limit} offset ${offset}`);
    return {
      items: rows.map((r) => ({
        kind: r.kind as ExpiringDocument['kind'],
        expiresOn: r.expires_on,
        targetType: r.target_type as ExpiringDocument['targetType'],
        targetId: r.target_id,
        name: r.name,
      })),
      total: Number(rows[0]?.total ?? 0),
      ...pagingOf(query),
    };
  }
}

async function guard<T>(what: 'plate' | 'rcNumber', message: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (!isDuplicate(error)) throw error;
    throw what === 'plate' ? conflict('PLATE_TAKEN', message) : invalid('rcNumber', message);
  }
}

const cityId = text(60);
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use 24-hour time, like 06:30');
const changed = (v: object) => Object.keys(v).length > 0;
const NO_CHANGE = 'Send at least one change';

const companyBody = z.object({
  name: text(150, 2),
  rcNumber: z
    .string()
    .transform((v) => v.replace(/[\s-]/g, '').toUpperCase().replace(/^(RC|BN)?/, (prefix) => prefix || 'RC'))
    .pipe(z.string().regex(/^(RC|BN)\d{4,8}$/, 'An RC number has 4 to 8 digits')),
  phone,
  email,
  cityId,
  address: text(300, 5),
  contactName: text(120, 3),
  directors: z.array(z.object({ name: text(120, 3), phone: phone.optional() })).max(20).optional(),
  documents: z
    .array(
      z.object({
        type: z.enum(['cac_certificate', 'tax_certificate', 'operating_licence', 'insurance', 'other']),
        fileId: uuid,
        expiresOn: isoDate.optional(),
      }),
    )
    .max(20)
    .optional(),
});
const busBody = z.object({
  companyId: uuid,
  plateNumber,
  make: text(50),
  model: text(50),
  year: z.number().int().min(1990).max(new Date().getFullYear() + 1),
  seats: z.number().int().min(5).max(80),
  airConditioned: z.boolean(),
  insuranceExpiresOn: isoDate,
  roadworthinessExpiresOn: isoDate,
});
const terminalBody = z.object({
  name: text(120, 2),
  cityId,
  address: text(300, 3),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  phone: phone.optional(),
  opensAt: clock,
  closesAt: clock,
  companyIds: z.array(uuid).max(100),
  active: z.boolean().optional(),
});
const scheduleBody = z.object({
  companyId: uuid,
  fromTerminalId: uuid,
  toTerminalId: uuid,
  busId: uuid.nullable().optional(),
  days: z.array(z.number().int().min(1).max(7)).min(1).max(7),
  departsAt: clock,
  durationMinutes: z.number().int().min(15).max(48 * 60),
  farePerSeatKobo: nairaAmount,
  active: z.boolean().optional(),
});

const createCompany = shape<CompanyRequest>()(companyBody);
const updateCompany = shape<Partial<CompanyRequest>>()(companyBody.partial().refine(changed, NO_CHANGE));
const createBus = shape<BusRequest>()(busBody);
const updateBus = shape<UpdateBusRequest>()(
  busBody
    .omit({ companyId: true })
    .extend({ service: z.enum(['in_service', 'maintenance', 'retired']) })
    .partial()
    .refine(changed, NO_CHANGE),
);
const createTerminal = shape<TerminalRequest>()(terminalBody);
const updateTerminal = shape<Partial<TerminalRequest>>()(terminalBody.partial().refine(changed, NO_CHANGE));
const createSchedule = shape<ScheduleRequest>()(scheduleBody);
const updateSchedule = shape<Partial<ScheduleRequest>>()(scheduleBody.partial().refine(changed, NO_CHANGE));
const driverBody = z.object({ userId: uuid });

const fleetQuery = listQuery.extend({
  companyId: uuid.optional(),
  cityId: cityId.optional(),
  service: z.enum(['in_service', 'maintenance', 'retired']).optional(),
  terminalId: uuid.optional(),
  day: z.coerce.number().int().min(1).max(7).optional(),
});
const expiringQuery = pageQuery.extend({
  days: z.coerce.number().int().min(0).max(365).default(30),
  kind: z
    .enum(['driving_licence', 'vehicle_insurance', 'vehicle_roadworthiness', 'bus_insurance', 'bus_roadworthiness', 'company_document'])
    .optional(),
});

@ForAdmin('verification')
@Controller('admin')
export class FleetController {
  constructor(
    private readonly fleet: FleetService,
    private readonly filesService: FilesService,
  ) {}

  @Post('files')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024, files: 1 } }))
  upload(@UploadedFile() file: Express.Multer.File | undefined) {
    if (!file) throw invalid('file', 'Choose a file');
    return this.filesService.save(null, 'company', file.buffer);
  }

  @Get('companies')
  companies(@Query(valid(fleetQuery)) query: FleetQuery) {
    return this.fleet.companies(query);
  }

  @Post('companies')
  createCompany(@CurrentAdmin() actor: Actor, @Body(valid(createCompany)) body: CompanyRequest) {
    return this.fleet.saveCompany(actor, null, body);
  }

  @Get('companies/:id')
  company(@Param('id', uuidParam) id: string) {
    return this.fleet.company(id);
  }

  @Patch('companies/:id')
  updateCompany(@CurrentAdmin() actor: Actor, @Param('id', uuidParam) id: string, @Body(valid(updateCompany)) body: Partial<CompanyRequest>) {
    return this.fleet.saveCompany(actor, id, body);
  }

  @Post('companies/:id/drivers')
  @HttpCode(200)
  addDriver(@CurrentAdmin() actor: Actor, @Param('id', uuidParam) id: string, @Body(valid(driverBody)) body: { userId: string }) {
    return this.fleet.setDriver(actor, id, body.userId, true);
  }

  @Delete('companies/:id/drivers/:userId')
  removeDriver(@CurrentAdmin() actor: Actor, @Param('id', uuidParam) id: string, @Param('userId', uuidParam) userId: string) {
    return this.fleet.setDriver(actor, id, userId, false);
  }

  @Get('buses')
  buses(@Query(valid(fleetQuery)) query: FleetQuery) {
    return this.fleet.buses(query);
  }

  @Post('buses')
  createBus(@CurrentAdmin() actor: Actor, @Body(valid(createBus)) body: BusRequest) {
    return this.fleet.saveBus(actor, null, body);
  }

  @Get('buses/:id')
  bus(@Param('id', uuidParam) id: string) {
    return this.fleet.bus(id);
  }

  @Patch('buses/:id')
  updateBus(@CurrentAdmin() actor: Actor, @Param('id', uuidParam) id: string, @Body(valid(updateBus)) body: UpdateBusRequest) {
    return this.fleet.saveBus(actor, id, body);
  }

  @Post('buses/:id/decision')
  @HttpCode(200)
  decideBus(@CurrentAdmin() actor: Actor, @Param('id', uuidParam) id: string, @Body(valid(decision)) body: VerificationDecisionRequest) {
    return this.fleet.decideBus(actor, id, body);
  }

  @Get('terminals')
  terminals(@Query(valid(fleetQuery)) query: FleetQuery) {
    return this.fleet.terminals(query);
  }

  @Post('terminals')
  createTerminal(@CurrentAdmin() actor: Actor, @Body(valid(createTerminal)) body: TerminalRequest) {
    return this.fleet.saveTerminal(actor, null, body);
  }

  @Get('terminals/:id')
  terminal(@Param('id', uuidParam) id: string) {
    return this.fleet.terminal(id);
  }

  @Patch('terminals/:id')
  updateTerminal(@CurrentAdmin() actor: Actor, @Param('id', uuidParam) id: string, @Body(valid(updateTerminal)) body: Partial<TerminalRequest>) {
    return this.fleet.saveTerminal(actor, id, body);
  }

  @Get('schedules')
  schedules(@Query(valid(fleetQuery)) query: FleetQuery) {
    return this.fleet.schedules(query);
  }

  @Post('schedules')
  createSchedule(@CurrentAdmin() actor: Actor, @Body(valid(createSchedule)) body: ScheduleRequest) {
    return this.fleet.saveSchedule(actor, null, body);
  }

  @Patch('schedules/:id')
  updateSchedule(@CurrentAdmin() actor: Actor, @Param('id', uuidParam) id: string, @Body(valid(updateSchedule)) body: Partial<ScheduleRequest>) {
    return this.fleet.saveSchedule(actor, id, body);
  }

  @Delete('schedules/:id')
  @HttpCode(204)
  deleteSchedule(@CurrentAdmin() actor: Actor, @Param('id', uuidParam) id: string) {
    return this.fleet.deleteSchedule(actor, id);
  }

  @Get('expiring')
  expiring(@Query(valid(expiringQuery)) query: ExpiringQuery) {
    return this.fleet.expiring(query);
  }
}
