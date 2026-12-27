import { Body, Controller, Get, Headers, HttpCode, Injectable, Ip, Param, Patch, Post, Query } from '@nestjs/common';
import { and, asc, desc, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type {
  Admin,
  AdminLoginRequest,
  AdminSession,
  AdminSessionRow,
  AuditEntry,
  ChangedRecord,
  ChangeEntry,
  CreateAdminRequest,
  Page,
  RoleInfo,
  Settings,
  TwoStepSetup,
  UpdateAdminRequest,
} from '../../contract/interride-api.js';
import { type Actor, type AdminArea, type AdminRow, CurrentAdmin, ForAdmin, LIFETIME, Public, READ, signAccessToken, WRITE } from '../common/auth.js';
import { checkPassword, decryptText, encryptText, hashPassword } from '../common/crypto.js';
import { ApiException, conflict, isDuplicate, notFound, wrongState } from '../common/errors.js';
import { RateLimit } from '../common/rate-limit.js';
import { settingsPatch, SettingsService } from '../common/settings.js';
import { inFuture, iso, isoOrNull } from '../common/time.js';
import { checkTotp, newTotpSecret, otpauthUrl } from '../common/totp.js';
import { email, isoDate, limitOf, pageQuery, type Paging, shape, text, uuid, uuidParam, valid } from '../common/validation.js';
import { byKey, fetchIn, loadUsers } from '../common/views.js';
import { Db, type Tx } from '../db/db.js';
import { admins, adminSessions, auditLog, changes, settings } from '../db/schema.js';
import { AdminRealtime } from '../realtime/realtime.js';
import { audit } from './audit.js';
import { between, listQuery, type ListQuery, matches, pagingOf } from './lists.js';

const adminView = (a: AdminRow): Admin => ({
  id: a.id,
  name: a.name,
  email: a.email,
  role: a.role,
  active: a.active,
  twoStep: a.totpConfirmedAt !== null,
  lastLoginAt: isoOrNull(a.lastLoginAt),
  createdAt: iso(a.createdAt),
});

type Dates = { from?: string; to?: string };
type AuditQuery = ListQuery & Dates & { adminId?: string; targetId?: string; action?: string };
type ChangesQuery = Paging & Dates & { recordType?: ChangedRecord; recordId?: string; actorId?: string };

@Injectable()
export class AccessService {
  constructor(
    private readonly db: Db,
    private readonly settings: SettingsService,
    private readonly realtime: AdminRealtime,
  ) {}

  async login({ email, password, code }: AdminLoginRequest, ip: string | null, userAgent?: string): Promise<AdminSession> {
    const q = this.db.orm;
    const [found] = await q.select().from(admins).where(eq(admins.email, email));
    if (!(await checkPassword(password, found?.passwordHash)) || !found?.active) {
      await audit(q, null, 'admin.login_failed', { type: 'admin', id: found?.id }, { email });
      throw new ApiException(401, 'INVALID_CREDENTIALS', 'Wrong email or password');
    }
    if (found.totpConfirmedAt) {
      if (!code) throw new ApiException(403, 'TWO_STEP_REQUIRED', 'Enter the code from your authenticator app');
      if (!(await this.useCode(found, code))) {
        await audit(q, null, 'admin.login_failed', { type: 'admin', id: found.id }, { email, code: 'wrong' });
        throw badCode();
      }
    }
    const [admin] = await q.update(admins).set({ lastLoginAt: new Date() }).where(eq(admins.id, found.id)).returning();
    const [session] = await q
      .insert(adminSessions)
      .values({ adminId: found.id, ip, userAgent: userAgent?.slice(0, 300), expiresAt: inFuture(LIFETIME.admin) })
      .returning();
    await audit(q, { admin: admin!, ip }, 'admin.login', { type: 'admin', id: admin!.id });
    const { token, expiresAt } = await signAccessToken(admin!.id, 'admin', session!.id);
    return { accessToken: token, accessTokenExpiresAt: iso(expiresAt), admin: adminView(admin!) };
  }

  me = (actor: Actor) => adminView(actor.admin);

  /** Each code works once, also when it is sent twice at the same moment. */
  private async useCode(admin: AdminRow, code: string): Promise<boolean> {
    if (!admin.totpSecretEncrypted) return false;
    const step = checkTotp(decryptText(admin.totpSecretEncrypted), code, admin.totpLastStep);
    if (!step) return false;
    const used = await this.db.orm
      .update(admins)
      .set({ totpLastStep: step })
      .where(and(eq(admins.id, admin.id), sql`coalesce(${admins.totpLastStep}, 0) < ${step}`))
      .returning();
    return used.length > 0;
  }

  async logout(actor: Actor) {
    await this.db.orm.update(adminSessions).set({ revokedAt: new Date() }).where(eq(adminSessions.id, actor.sessionId!));
  }

  async startTwoStep({ admin }: Actor): Promise<TwoStepSetup> {
    if (admin.totpConfirmedAt) throw wrongState('Two-step sign-in is already on');
    const secret = newTotpSecret();
    await this.db.tx((tx) =>
      tx.update(admins).set({ totpSecretEncrypted: encryptText(secret), totpLastStep: null }).where(eq(admins.id, admin.id)),
    );
    return { secret, otpauthUrl: otpauthUrl(secret, admin.email) };
  }

  async setTwoStep(actor: Actor, code: string, on: boolean): Promise<Admin> {
    if (Boolean(actor.admin.totpConfirmedAt) === on) throw wrongState(`Two-step sign-in is already ${on ? 'on' : 'off'}`);
    if (!(await this.useCode(actor.admin, code))) throw badCode();
    return this.db.tx(async (tx) => {
      const change = on ? { totpConfirmedAt: new Date() } : { totpConfirmedAt: null, totpSecretEncrypted: null, totpLastStep: null };
      const [row] = await tx.update(admins).set(change).where(eq(admins.id, actor.admin.id)).returning();
      await audit(tx, actor, on ? 'admin.two_step_on' : 'admin.two_step_off', { type: 'admin', id: actor.admin.id });
      return adminView(row!);
    });
  }

  roles(): RoleInfo[] {
    const areas = (Object.keys(READ) as AdminArea[]).filter((a) => a !== 'any' && a !== 'self');
    return (['super_admin', 'verifier', 'support', 'finance'] as const).map((role) => ({
      role,
      areas: areas.map((area) => ({
        area,
        read: role === 'super_admin' || READ[area].includes(role),
        write: role === 'super_admin' || WRITE[area].includes(role),
      })),
    }));
  }

  async sessions(actor: Actor, adminId: string): Promise<AdminSessionRow[]> {
    const rows = await this.db.orm
      .select()
      .from(adminSessions)
      .where(and(eq(adminSessions.adminId, adminId), isNull(adminSessions.revokedAt), gt(adminSessions.expiresAt, new Date())))
      .orderBy(desc(adminSessions.lastSeenAt));
    return rows.map((s) => ({
      id: s.id,
      ip: s.ip,
      userAgent: s.userAgent,
      createdAt: iso(s.createdAt),
      lastSeenAt: iso(s.lastSeenAt),
      current: s.id === actor.sessionId,
    }));
  }

  async signOut(actor: Actor, adminId: string) {
    await this.db.tx(async (tx) => {
      if (!(await tx.$count(admins, eq(admins.id, adminId)))) throw notFound('Admin');
      await this.endSessions(tx, adminId);
      await audit(tx, actor, 'admin.sign_out', { type: 'admin', id: adminId });
    });
  }

  private async endSessions(tx: Tx, adminId: string) {
    await tx
      .update(adminSessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(adminSessions.adminId, adminId), isNull(adminSessions.revokedAt)));
    tx.afterCommit(() => this.realtime.disconnect(adminId));
  }

  async list(paging: Paging): Promise<Page<Admin>> {
    const q = this.db.orm;
    const { limit, offset } = limitOf(paging);
    const rows = await q.select().from(admins).orderBy(asc(admins.name)).limit(limit).offset(offset);
    return { items: rows.map(adminView), total: await q.$count(admins), ...paging };
  }

  async create(actor: Actor, { password, ...input }: CreateAdminRequest): Promise<Admin> {
    const passwordHash = await hashPassword(password);
    return this.emailGuard(() =>
      this.db.tx(async (tx) => {
        const [row] = await tx.insert(admins).values({ ...input, passwordHash }).returning();
        await audit(tx, actor, 'admin.create', { type: 'admin', id: row!.id }, { email: input.email, role: input.role });
        return adminView(row!);
      }),
    );
  }

  async update(actor: Actor, id: string, { password, resetTwoStep, ...changes }: UpdateAdminRequest): Promise<Admin> {
    const secret = {
      ...(password && { passwordHash: await hashPassword(password), passwordChangedAt: new Date() }),
      ...(resetTwoStep && { totpConfirmedAt: null, totpSecretEncrypted: null, totpLastStep: null }),
    };
    return this.db.tx(async (tx) => {
      // All super admins are locked, so two of them cannot remove each other at once.
      const supers = await tx
        .select({ id: admins.id })
        .from(admins)
        .where(and(eq(admins.role, 'super_admin'), eq(admins.active, true)))
        .orderBy(admins.id)
        .for('update');
      const losesSuper = changes.active === false || (changes.role && changes.role !== 'super_admin');
      if (losesSuper && supers.length === 1 && supers[0]!.id === id) throw wrongState('This is the last super admin');
      const [row] = await tx.update(admins).set({ ...changes, ...secret }).where(eq(admins.id, id)).returning();
      if (!row) throw notFound('Admin');
      if (password || resetTwoStep || changes.active === false) await this.endSessions(tx, id);
      else if (changes.role) tx.afterCommit(() => this.realtime.disconnect(id));
      await audit(tx, actor, 'admin.update', { type: 'admin', id }, { ...changes, ...(password && { password: 'changed' }), ...(resetTwoStep && { resetTwoStep }) });
      return adminView(row);
    });
  }

  private async emailGuard<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (isDuplicate(error)) throw conflict('EMAIL_TAKEN', 'This email already belongs to an admin');
      throw error;
    }
  }

  getSettings = () => this.settings.get();

  async updateSettings(actor: Actor, changes: Partial<Settings>): Promise<Settings> {
    return this.db.tx(async (tx) => {
      const before = await this.settings.get(tx);
      await tx
        .insert(settings)
        .values({ id: 1, values: changes })
        .onConflictDoUpdate({ target: settings.id, set: { values: sql`${settings.values} || excluded.values` } });
      const from = Object.fromEntries(Object.keys(changes).map((k) => [k, before[k as keyof Settings]]));
      await audit(tx, actor, 'settings.update', { type: 'settings' }, { from, to: changes });
      return this.settings.get(tx);
    });
  }

  async auditLog(query: AuditQuery): Promise<Page<AuditEntry>> {
    const q = this.db.orm;
    const where = and(
      query.adminId ? eq(auditLog.adminId, query.adminId) : undefined,
      query.targetId ? eq(auditLog.targetId, query.targetId) : undefined,
      query.action ? eq(auditLog.action, query.action) : undefined,
      between(auditLog.createdAt, query),
      matches(query.q, auditLog.action, auditLog.targetType),
    );
    const { limit, offset } = limitOf(query);
    const rows = await q
      .select({ entry: auditLog, admin: admins })
      .from(auditLog)
      .leftJoin(admins, eq(admins.id, auditLog.adminId))
      .where(where)
      .orderBy(desc(auditLog.createdAt))
      .limit(limit)
      .offset(offset);
    return {
      items: rows.map(({ entry, admin }) => ({
        id: entry.id,
        admin: admin && { id: admin.id, name: admin.name },
        action: entry.action,
        targetType: entry.targetType,
        targetId: entry.targetId,
        detail: entry.detail,
        ip: entry.ip,
        createdAt: iso(entry.createdAt),
      })),
      total: await q.$count(auditLog, where),
      ...pagingOf(query),
    };
  }

  async changeLog(query: ChangesQuery): Promise<Page<ChangeEntry>> {
    const q = this.db.orm;
    const where = and(
      query.recordType && eq(changes.recordType, query.recordType),
      query.recordId ? eq(changes.recordId, query.recordId) : undefined,
      query.actorId ? eq(changes.actorId, query.actorId) : undefined,
      between(changes.createdAt, query),
    );
    const { limit, offset } = limitOf(query);
    const rows = await q.select().from(changes).where(where).orderBy(desc(changes.number)).limit(limit).offset(offset);
    const idsOf = (type: 'admin' | 'user') => rows.flatMap((r) => (r.actorType === type && r.actorId) || []);
    const people = byKey(await loadUsers(q, idsOf('user')), 'id');
    const staff = byKey(await fetchIn(idsOf('admin'), (ids) => q.select().from(admins).where(inArray(admins.id, ids))), 'id');
    return {
      items: rows.map((r) => ({
        id: r.id,
        recordType: r.recordType,
        recordId: r.recordId,
        kind: r.kind,
        actor: {
          type: r.actorType,
          id: r.actorId,
          name: (r.actorType === 'admin' ? staff.get(r.actorId!)?.name : people.get(r.actorId!)?.legalName) ?? 'InterRide',
        },
        changes: Object.entries(r.fields).map(([field, [before, after]]) => ({ field: camel(field), before, after })),
        createdAt: iso(r.createdAt),
      })),
      total: await q.$count(changes, where),
      ...pagingOf(query),
    };
  }
}

/** `password_hash` in the table is `passwordHash` in the API. */
const camel = (column: string) => column.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());
const badCode = () => new ApiException(403, 'TWO_STEP_INVALID', 'That code is wrong or was already used');

const role = z.enum(['super_admin', 'verifier', 'support', 'finance']);
const password = z.string().min(12, 'At least 12 characters').max(200);
const code = z.string().trim().regex(/^\d{6}$/, 'Enter the 6 digits');
const codeBody = z.object({ code });
const login = shape<AdminLoginRequest>()(z.object({ email, password: z.string().min(1).max(200), code: code.optional() }));
const createAdmin = shape<CreateAdminRequest>()(z.object({ name: text(120), email, password, role }));
const updateAdmin = shape<UpdateAdminRequest>()(
  z
    .object({ name: text(120), role, active: z.boolean(), password, resetTwoStep: z.literal(true) })
    .partial()
    .refine((v) => Object.keys(v).length > 0, 'Send at least one change'),
);
const settingsBody = settingsPatch.refine((v) => Object.keys(v).length > 0, 'Send at least one change');
const dates = { from: isoDate.optional(), to: isoDate.optional() };
const auditQuery = listQuery.extend({ adminId: uuid.optional(), targetId: text(60).optional(), action: text(60).optional(), ...dates });

const changesQuery = pageQuery.extend({
  recordType: z
    .enum(['user', 'driver', 'customer_kyc', 'vehicle', 'trip', 'booking', 'settlement', 'company', 'bus', 'terminal', 'schedule', 'promotion', 'admin', 'settings'])
    .optional(),
  recordId: text(60).optional(),
  actorId: uuid.optional(),
  ...dates,
});

@ForAdmin('any')
@Controller('admin')
export class AccessController {
  constructor(private readonly access: AccessService) {}

  @Public()
  @Post('auth/login')
  @HttpCode(200)
  @RateLimit(10)
  login(@Body(valid(login)) body: AdminLoginRequest, @Ip() ip: string, @Headers('user-agent') userAgent?: string) {
    return this.access.login(body, ip, userAgent);
  }

  @ForAdmin('self')
  @Post('auth/logout')
  @HttpCode(204)
  logout(@CurrentAdmin() actor: Actor) {
    return this.access.logout(actor);
  }

  @Get('me')
  me(@CurrentAdmin() actor: Actor) {
    return this.access.me(actor);
  }

  @ForAdmin('self')
  @Post('me/two-step')
  @HttpCode(200)
  startTwoStep(@CurrentAdmin() actor: Actor) {
    return this.access.startTwoStep(actor);
  }

  @ForAdmin('self')
  @Post('me/two-step/confirm')
  @HttpCode(200)
  @RateLimit(10)
  confirmTwoStep(@CurrentAdmin() actor: Actor, @Body(valid(codeBody)) body: { code: string }) {
    return this.access.setTwoStep(actor, body.code, true);
  }

  @ForAdmin('self')
  @Post('me/two-step/off')
  @HttpCode(200)
  @RateLimit(10)
  stopTwoStep(@CurrentAdmin() actor: Actor, @Body(valid(codeBody)) body: { code: string }) {
    return this.access.setTwoStep(actor, body.code, false);
  }

  @Get('roles')
  roles() {
    return this.access.roles();
  }

  @ForAdmin('settings')
  @Get('settings')
  settings() {
    return this.access.getSettings();
  }

  @ForAdmin('settings')
  @Patch('settings')
  updateSettings(@CurrentAdmin() actor: Actor, @Body(valid(settingsBody)) body: Partial<Settings>) {
    return this.access.updateSettings(actor, body);
  }

  @ForAdmin('super')
  @Get('audit')
  audit(@Query(valid(auditQuery)) query: AuditQuery) {
    return this.access.auditLog(query);
  }

  @ForAdmin('super')
  @Get('changes')
  changes(@Query(valid(changesQuery)) query: ChangesQuery) {
    return this.access.changeLog(query);
  }

  @ForAdmin('super')
  @Get('admins/:id/sessions')
  sessions(@CurrentAdmin() actor: Actor, @Param('id', uuidParam) id: string) {
    return this.access.sessions(actor, id);
  }

  @ForAdmin('super')
  @Post('admins/:id/sign-out')
  @HttpCode(204)
  signOut(@CurrentAdmin() actor: Actor, @Param('id', uuidParam) id: string) {
    return this.access.signOut(actor, id);
  }

  @ForAdmin('super')
  @Get('admins')
  list(@Query(valid(pageQuery)) paging: Paging) {
    return this.access.list(paging);
  }

  @ForAdmin('super')
  @Post('admins')
  create(@CurrentAdmin() actor: Actor, @Body(valid(createAdmin)) body: CreateAdminRequest) {
    return this.access.create(actor, body);
  }

  @ForAdmin('super')
  @Patch('admins/:id')
  update(@CurrentAdmin() actor: Actor, @Param('id', uuidParam) id: string, @Body(valid(updateAdmin)) body: UpdateAdminRequest) {
    return this.access.update(actor, id, body);
  }
}
