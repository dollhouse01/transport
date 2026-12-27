import { Body, Controller, Get, HttpCode, Injectable, Ip, Param, Patch, Post, Query } from '@nestjs/common';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type {
  Admin,
  AdminLoginRequest,
  AdminSession,
  AuditEntry,
  CreateAdminRequest,
  Page,
  Settings,
  UpdateAdminRequest,
} from '../../contract/interride-api.js';
import { type Actor, type AdminRow, CurrentAdmin, ForAdmin, Public, signAccessToken } from '../common/auth.js';
import { checkPassword, hashPassword } from '../common/crypto.js';
import { ApiException, conflict, isDuplicate, notFound, wrongState } from '../common/errors.js';
import { RateLimit } from '../common/rate-limit.js';
import { settingsPatch, SettingsService } from '../common/settings.js';
import { iso, isoOrNull } from '../common/time.js';
import { email, limitOf, pageQuery, type Paging, shape, text, uuid, uuidParam, valid } from '../common/validation.js';
import { Db } from '../db/db.js';
import { admins, auditLog, settings } from '../db/schema.js';
import { audit } from './audit.js';
import { listQuery, type ListQuery, matches, pagingOf } from './lists.js';

const adminView = (a: AdminRow): Admin => ({
  id: a.id,
  name: a.name,
  email: a.email,
  role: a.role,
  active: a.active,
  lastLoginAt: isoOrNull(a.lastLoginAt),
  createdAt: iso(a.createdAt),
});

@Injectable()
export class AccessService {
  constructor(
    private readonly db: Db,
    private readonly settings: SettingsService,
  ) {}

  async login({ email, password }: AdminLoginRequest, ip: string | null): Promise<AdminSession> {
    const q = this.db.orm;
    const [found] = await q.select().from(admins).where(eq(admins.email, email));
    if (!(await checkPassword(password, found?.passwordHash)) || !found?.active) {
      await audit(q, null, 'admin.login_failed', { type: 'admin', id: found?.id }, { email });
      throw new ApiException(401, 'INVALID_CREDENTIALS', 'Wrong email or password');
    }
    const [admin] = await q.update(admins).set({ lastLoginAt: new Date() }).where(eq(admins.id, found.id)).returning();
    await audit(q, { admin: admin!, ip }, 'admin.login', { type: 'admin', id: admin!.id });
    const { token, expiresAt } = await signAccessToken(admin!.id, 'admin');
    return { accessToken: token, accessTokenExpiresAt: iso(expiresAt), admin: adminView(admin!) };
  }

  me = (actor: Actor) => adminView(actor.admin);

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

  async update(actor: Actor, id: string, { password, ...changes }: UpdateAdminRequest): Promise<Admin> {
    const secret = password ? { passwordHash: await hashPassword(password), passwordChangedAt: new Date() } : {};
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
      await audit(tx, actor, 'admin.update', { type: 'admin', id }, { ...changes, ...(password && { password: 'changed' }) });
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

  async auditLog(query: ListQuery & { adminId?: string; targetId?: string }): Promise<Page<AuditEntry>> {
    const q = this.db.orm;
    const where = and(
      query.adminId ? eq(auditLog.adminId, query.adminId) : undefined,
      query.targetId ? eq(auditLog.targetId, query.targetId) : undefined,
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
}

const role = z.enum(['super_admin', 'verifier', 'support', 'finance']);
const password = z.string().min(12, 'At least 12 characters').max(200);
const login = shape<AdminLoginRequest>()(z.object({ email, password: z.string().min(1).max(200) }));
const createAdmin = shape<CreateAdminRequest>()(z.object({ name: text(120), email, password, role }));
const updateAdmin = shape<UpdateAdminRequest>()(
  z
    .object({ name: text(120), role, active: z.boolean(), password })
    .partial()
    .refine((v) => Object.keys(v).length > 0, 'Send at least one change'),
);
const settingsBody = settingsPatch.refine((v) => Object.keys(v).length > 0, 'Send at least one change');
const auditQuery = listQuery.extend({ adminId: uuid.optional(), targetId: text(60).optional() });

@ForAdmin('any')
@Controller('admin')
export class AccessController {
  constructor(private readonly access: AccessService) {}

  @Public()
  @Post('auth/login')
  @HttpCode(200)
  @RateLimit(10)
  login(@Body(valid(login)) body: AdminLoginRequest, @Ip() ip: string) {
    return this.access.login(body, ip);
  }

  @Get('me')
  me(@CurrentAdmin() actor: Actor) {
    return this.access.me(actor);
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
  audit(@Query(valid(auditQuery)) query: ListQuery & { adminId?: string; targetId?: string }) {
    return this.access.auditLog(query);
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
