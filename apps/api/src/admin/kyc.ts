import { Body, Controller, Get, HttpCode, Injectable, Param, Post, Query } from '@nestjs/common';
import { and, eq, inArray, ne, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import type {
  AssignRequest,
  KycCase,
  KycCaseDetail,
  KycSubjectType,
  Page,
  RunCheckRequest,
  VerificationDecisionRequest,
} from '../../contract/interride-api.js';
import { type Actor, allows, CurrentAdmin, ForAdmin, WRITE } from '../common/auth.js';
import { invalid, notFound } from '../common/errors.js';
import { Notifier } from '../common/notify.js';
import { iso, isoOrNull, lagosDate } from '../common/time.js';
import { limitOf, shape, uuid, valid } from '../common/validation.js';
import { byKey, fetchIn } from '../common/views.js';
import { Db } from '../db/db.js';
import { admins, companies, companyDocuments, customerKyc, driverProfiles, identityChecks, users } from '../db/schema.js';
import { ChecksService } from '../identity/checks.service.js';
import { LivenessService } from '../identity/liveness.js';
import { audit } from './audit.js';
import { listQuery, type ListQuery, matches, pagingOf, person } from './lists.js';
import { decision, MESSAGE, OUTCOME, PeopleService } from './people.js';

type KycQuery = ListQuery & { subjectType?: KycSubjectType; assignedTo?: string };

/** Where each kind of case lives. */
const TABLES = {
  customer: { table: customerKyc, key: customerKyc.userId },
  driver: { table: driverProfiles, key: driverProfiles.userId },
  company: { table: companies, key: companies.id },
} as const;

function parseCase(id: string): { type: KycSubjectType; subjectId: string } {
  const [type, subjectId] = id.split('_') as [KycSubjectType, string];
  if (!Object.hasOwn(TABLES, type) || !uuid.safeParse(subjectId).success) throw notFound('KYC case');
  return { type, subjectId };
}

type CaseRow = {
  type: KycSubjectType;
  subject_id: string;
  name: string;
  phone: string;
  status: KycCase['status'];
  submitted_at: string;
  assigned_to_id: string | null;
  total: string;
};

@Injectable()
export class KycDeskService {
  constructor(
    private readonly db: Db,
    private readonly checks: ChecksService,
    private readonly liveness: LivenessService,
    private readonly people: PeopleService,
    private readonly notifier: Notifier,
  ) {}

  private async cases(rows: CaseRow[]): Promise<KycCase[]> {
    const q = this.db.orm;
    const staff = byKey(
      await fetchIn(rows.flatMap((r) => r.assigned_to_id ?? []), (ids) => q.select().from(admins).where(inArray(admins.id, ids))),
      'id',
    );
    const history = new Map<KycSubjectType, (typeof identityChecks.$inferSelect)[]>();
    for (const type of ['customer', 'driver', 'company'] as const) {
      history.set(type, await this.checks.history(q, type, rows.filter((r) => r.type === type).map((r) => r.subject_id)));
    }
    return Promise.all(
      rows.map(async (r) => {
        const submittedAt = new Date(r.submitted_at);
        // A check of details that were since replaced says nothing about the new ones.
        const current = history.get(r.type)!.filter((c) => c.subjectId === r.subject_id && c.createdAt >= submittedAt);
        const admin = staff.get(r.assigned_to_id ?? '');
        return {
          id: `${r.type}_${r.subject_id}`,
          subjectType: r.type,
          subjectId: r.subject_id,
          name: r.name,
          phone: r.phone,
          status: r.status,
          submittedAt: iso(submittedAt),
          assignedTo: admin ? { id: admin.id, name: admin.name } : null,
          checks: await this.checks.views(current.filter((c, i) => current.findIndex((d) => d.type === c.type) === i)),
        };
      }),
    );
  }

  /** `only` is one case; without it, a page of the queue. */
  private async load(query: KycQuery, only?: { type: KycSubjectType; subjectId: string }) {
    const { limit, offset } = limitOf(query);
    const { rows } = await this.db.orm.execute<CaseRow>(sql`
      select *, count(*) over () as total from (
        select 'customer' as type, k.user_id as subject_id, u.legal_name as name, u.phone, k.status, k.submitted_at, k.assigned_to_id
          from customer_kyc k join users u on u.id = k.user_id
        union all
        select 'driver', d.user_id, u.legal_name, u.phone, d.status, d.submitted_at, d.assigned_to_id
          from driver_profiles d join users u on u.id = d.user_id
        union all
        select 'company', c.id, c.name, c.phone, c.status, c.submitted_at, c.assigned_to_id from companies c
      ) cases
      where ${and(
        sql`true`,
        only && sql`type = ${only.type} and subject_id = ${only.subjectId}`,
        query.subjectType && sql`type = ${query.subjectType}`,
        query.status ? sql`status = ${query.status}` : undefined,
        query.assignedTo === 'none' ? sql`assigned_to_id is null` : query.assignedTo ? sql`assigned_to_id = ${query.assignedTo}` : undefined,
        matches(query.q, sql`name`, sql`phone`),
      )}
      order by submitted_at, subject_id limit ${limit} offset ${offset}`);
    return rows;
  }

  async list(query: KycQuery): Promise<Page<KycCase>> {
    const rows = await this.load(query);
    return { items: await this.cases(rows), total: Number(rows[0]?.total ?? 0), ...pagingOf(query) };
  }

  async one(id: string): Promise<KycCaseDetail> {
    const q = this.db.orm;
    const { type, subjectId } = parseCase(id);
    const [found] = await this.cases(await this.load({ page: 1, pageSize: 1 }, { type, subjectId }));
    if (!found) throw notFound('KYC case');
    const rest = {
      ...found,
      availableChecks: await this.checks.available(type, subjectId),
      checkHistory: await this.checks.views(await this.checks.history(q, type, [subjectId])),
    };
    const nothing = {
      dateOfBirth: null,
      identityType: null,
      identityNumberMasked: null,
      licenceNumber: null,
      address: null,
      rcNumber: null,
      consentAt: null,
      sameIdentity: [],
      liveness: null,
    };
    if (type === 'company') {
      const [company] = await q.select().from(companies).where(eq(companies.id, subjectId));
      const papers = await q.select().from(companyDocuments).where(eq(companyDocuments.companyId, subjectId));
      return {
        ...rest,
        ...nothing,
        reason: company!.reason,
        rcNumber: company!.rcNumber,
        address: company!.address,
        documents: papers.map((d) => ({ type: d.type, fileId: d.fileId, expiresOn: d.expiresOn })),
      };
    }
    const [customer] = type === 'customer' ? await q.select().from(customerKyc).where(eq(customerKyc.userId, subjectId)) : [];
    const [driver] = type === 'driver' ? await q.select().from(driverProfiles).where(eq(driverProfiles.userId, subjectId)) : [];
    const profile = (driver ?? customer)!;
    return {
      ...rest,
      ...nothing,
      reason: profile.reason,
      dateOfBirth: profile.dateOfBirth,
      identityType: profile.identityType,
      identityNumberMasked: `•••••••${profile.identityLast4}`,
      licenceNumber: driver?.licenceNumber ?? null,
      address: customer?.address ?? null,
      consentAt: isoOrNull(profile.identityCheckConsentAt),
      documents: [
        { type: 'identity', fileId: profile.identityFileId, expiresOn: null },
        { type: 'selfie', fileId: profile.selfieFileId, expiresOn: null },
        ...(driver ? [{ type: 'licence', fileId: driver.licenceFileId, expiresOn: driver.licenceExpiresOn }] : []),
      ],
      sameIdentity: await this.sameIdentity(subjectId, profile.identityHash),
      liveness: await this.liveness.review(subjectId, profile.selfieFileId),
    };
  }

  private async sameIdentity(userId: string, hash: string | null) {
    if (!hash) return [];
    const q = this.db.orm;
    const rows = await q
      .select()
      .from(users)
      .where(
        and(
          ne(users.id, userId),
          or(
            inArray(users.id, q.select({ id: driverProfiles.userId }).from(driverProfiles).where(eq(driverProfiles.identityHash, hash))),
            inArray(users.id, q.select({ id: customerKyc.userId }).from(customerKyc).where(eq(customerKyc.identityHash, hash))),
          ),
        ),
      )
      .limit(20);
    return rows.map(person);
  }

  async runCheck(actor: Actor, id: string, { type: check }: RunCheckRequest): Promise<KycCaseDetail> {
    const { type, subjectId } = parseCase(id);
    const row = await this.checks.run(type, subjectId, check, actor.admin.id);
    await audit(this.db.orm, actor, 'kyc.check', { type, id: subjectId }, { check, result: row.status });
    return this.one(id);
  }

  async assign(actor: Actor, id: string, { adminId }: AssignRequest): Promise<KycCaseDetail> {
    const { type, subjectId } = parseCase(id);
    if (adminId) {
      const [admin] = await this.db.orm.select().from(admins).where(and(eq(admins.id, adminId), eq(admins.active, true)));
      if (!admin || !allows(admin, 'verification', WRITE)) throw invalid('adminId', 'Choose an active admin who can decide');
    }
    await this.db.tx(async (tx) => {
      const { table, key } = TABLES[type];
      const rows = await tx.update(table).set({ assignedToId: adminId }).where(eq(key, subjectId)).returning();
      if (!rows.length) throw notFound('KYC case');
      await audit(tx, actor, 'kyc.assign', { type, id: subjectId }, { adminId });
    });
    return this.one(id);
  }

  async decide(actor: Actor, id: string, input: VerificationDecisionRequest): Promise<KycCaseDetail> {
    const { type, subjectId } = parseCase(id);
    if (type === 'driver') {
      await this.people.decideDriver(actor, subjectId, input);
      return this.one(id);
    }
    const reason = input.reason ?? null;
    await this.db.tx(async (tx) => {
      const { table, key } = TABLES[type];
      const [before] = await tx.select({ status: table.status }).from(table).where(eq(key, subjectId)).for('update');
      if (!before) throw notFound('KYC case');
      if (type === 'company' && input.decision === 'approve') await this.requireValidPapers(subjectId);
      await tx
        .update(table)
        .set({ status: OUTCOME[input.decision], reason, reviewedAt: new Date(), reviewedBy: actor.admin.id })
        .where(eq(key, subjectId));
      await audit(tx, actor, `${type}.${input.decision}`, { type: type === 'customer' ? 'user' : 'company', id: subjectId }, { from: before.status, reason });
      if (type === 'customer') {
        await this.notifier.notify(tx, subjectId, 'kyc_status_changed', 'Identity check', `Your identity check is ${MESSAGE[input.decision]}.${reason ? ` ${reason}` : ''}`);
      }
    });
    return this.one(id);
  }

  private async requireValidPapers(companyId: string) {
    const papers = await this.db.orm.select().from(companyDocuments).where(eq(companyDocuments.companyId, companyId));
    if (papers.some((d) => d.expiresOn && d.expiresOn < lagosDate())) throw invalid('decision', 'One of the company papers has expired');
  }
}

const kycQuery = listQuery.extend({
  subjectType: z.enum(['customer', 'driver', 'company']).optional(),
  assignedTo: z.union([uuid, z.literal('none')]).optional(),
});
const runCheck = shape<RunCheckRequest>()(
  z.object({ type: z.enum(['nin', 'driving_licence', 'face_match', 'id_photo', 'cac', 'bank_account']) }),
);
const assign = shape<AssignRequest>()(z.object({ adminId: uuid.nullable() }));

@ForAdmin('verification')
@Controller('admin/kyc')
export class KycDeskController {
  constructor(private readonly desk: KycDeskService) {}

  @Get()
  list(@Query(valid(kycQuery)) query: KycQuery) {
    return this.desk.list(query);
  }

  @Get(':id')
  one(@Param('id') id: string) {
    return this.desk.one(id);
  }

  @Post(':id/checks')
  @HttpCode(200)
  runCheck(@CurrentAdmin() actor: Actor, @Param('id') id: string, @Body(valid(runCheck)) body: RunCheckRequest) {
    return this.desk.runCheck(actor, id, body);
  }

  @Post(':id/assign')
  @HttpCode(200)
  assign(@CurrentAdmin() actor: Actor, @Param('id') id: string, @Body(valid(assign)) body: AssignRequest) {
    return this.desk.assign(actor, id, body);
  }

  @Post(':id/decision')
  @HttpCode(200)
  decide(@CurrentAdmin() actor: Actor, @Param('id') id: string, @Body(valid(decision)) body: VerificationDecisionRequest) {
    return this.desk.decide(actor, id, body);
  }
}
