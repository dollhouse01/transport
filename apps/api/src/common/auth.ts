import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { and, eq, gt, isNull } from 'drizzle-orm';
import type { Request } from 'express';
import { jwtVerify, SignJWT } from 'jose';
import type { AdminRole } from '../../contract/interride-api.js';
import { requestActor } from './actor.js';
import { config } from '../config.js';
import { Db } from '../db/db.js';
import { admins, adminSessions, users } from '../db/schema.js';
import { ApiException, forbidden } from './errors.js';
import { ago, HOUR, inFuture, MINUTE } from './time.js';

export type UserRow = typeof users.$inferSelect;
export type AdminRow = typeof admins.$inferSelect;
type Audience = 'app' | 'admin';
type AuthedRequest = Request & { user?: UserRow; admin?: AdminRow; adminSessionId?: string };

const secret = new TextEncoder().encode(config.JWT_SECRET);
export const LIFETIME: Record<Audience, number> = { app: 15 * MINUTE, admin: 8 * HOUR };

export async function signAccessToken(subject: string, audience: Audience, sessionId?: string) {
  const expiresAt = inFuture(LIFETIME[audience]);
  const token = await new SignJWT({ sid: sessionId })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(subject)
    .setAudience(audience)
    .setIssuedAt()
    .setExpirationTime(expiresAt)
    .sign(secret);
  return { token, expiresAt };
}

const unauthenticated = () => new ApiException(401, 'UNAUTHENTICATED', 'Please sign in');

async function verify(token: string | undefined, audience: Audience) {
  try {
    const { payload } = await jwtVerify(token ?? '', secret, { audience, algorithms: ['HS256'] });
    return { id: payload.sub!, sessionId: payload.sid as string | undefined };
  } catch {
    throw unauthenticated();
  }
}

/** Who a valid token belongs to, without asking the database whether they may still use it. */
export async function tokenOwner(req: Request): Promise<string | undefined> {
  for (const audience of ['app', 'admin'] as const) {
    const owner = await verify(bearer(req), audience).catch(() => undefined);
    if (owner) return `${audience} ${owner.id}`;
  }
}

const bearer = (req: Request) => /^Bearer (.+)$/i.exec(req.headers.authorization ?? '')?.[1];

export type AdminArea =
  | 'any'
  /** An admin's own account. */
  | 'self'
  | 'users'
  | 'verification'
  | 'operations'
  | 'tickets'
  | 'money'
  /** Asking for a wallet change, which finance then approves. */
  | 'wallet_requests'
  | 'reviews'
  | 'settings'
  | 'super';

/** super_admin has everything and is not listed. */
export const READ: Record<AdminArea, AdminRole[]> = {
  any: ['verifier', 'support', 'finance'],
  self: ['verifier', 'support', 'finance'],
  users: ['verifier', 'support', 'finance'],
  verification: ['verifier', 'support'],
  operations: ['verifier', 'support', 'finance'],
  tickets: ['support', 'finance'],
  money: ['support', 'finance'],
  wallet_requests: ['support', 'finance'],
  reviews: ['verifier', 'support'],
  settings: ['verifier', 'support', 'finance'],
  super: [],
};
export const WRITE: Record<AdminArea, AdminRole[]> = {
  any: [],
  self: ['verifier', 'support', 'finance'],
  users: ['support'],
  verification: ['verifier'],
  operations: ['support'],
  tickets: ['support'],
  money: ['finance'],
  wallet_requests: ['support', 'finance'],
  reviews: ['support'],
  settings: [],
  super: [],
};

export const allows = (admin: AdminRow, area: AdminArea, right: typeof READ = READ) =>
  admin.role === 'super_admin' || right[area].includes(admin.role);

const ACCESS = 'access';
type Access = { kind: 'public' } | { kind: 'admin'; area: AdminArea };
export const isPublic = (reflector: Reflector, context: ExecutionContext) =>
  reflector.getAllAndOverride<Access | undefined>(ACCESS, [context.getHandler(), context.getClass()])?.kind === 'public';
/** No token needed. When a valid one is sent, `@OptionalUser()` still sees who it is. */
export const Public = () => SetMetadata(ACCESS, { kind: 'public' } satisfies Access);
/** GET needs the right to read the area; every other method needs the right to change it. */
export const ForAdmin = (area: AdminArea) => SetMetadata(ACCESS, { kind: 'admin', area } satisfies Access);

/** Applies to every route. A route without a decorator needs a signed-in app user. */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly db: Db,
  ) {}

  async canActivate(context: ExecutionContext) {
    if (context.getType() !== 'http') return true;
    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const access = this.reflector.getAllAndOverride<Access | undefined>(ACCESS, [context.getHandler(), context.getClass()]);

    if (access?.kind === 'public') {
      if (bearer(req)) req.user = await this.user(bearer(req)).catch(() => undefined);
      this.actAs('user', req.user);
      return true;
    }
    if (access?.kind === 'admin') {
      const { admin, sessionId } = await this.admin(bearer(req));
      req.admin = admin;
      req.adminSessionId = sessionId;
      if (!allows(admin, access.area, req.method === 'GET' ? READ : WRITE)) throw forbidden();
      this.actAs('admin', admin);
      return true;
    }
    req.user = await this.user(bearer(req));
    this.actAs('user', req.user);
    return true;
  }

  private actAs(type: 'user' | 'admin', who: { id: string } | undefined) {
    const store = requestActor.getStore();
    if (store && who) Object.assign(store, { type, id: who.id });
  }

  async user(token: string | undefined): Promise<UserRow> {
    const { id } = await verify(token, 'app');
    const [user] = await this.db.orm.select().from(users).where(eq(users.id, id));
    if (!user) throw unauthenticated();
    if (user.status !== 'active') {
      throw new ApiException(403, 'ACCOUNT_SUSPENDED', 'This account is suspended. Please contact support.');
    }
    return user;
  }

  async admin(token: string | undefined): Promise<{ admin: AdminRow; sessionId: string }> {
    const { id, sessionId } = await verify(token, 'admin');
    if (!sessionId) throw unauthenticated();
    const [found] = await this.db.orm
      .select({ admin: admins, session: adminSessions })
      .from(adminSessions)
      .innerJoin(admins, eq(admins.id, adminSessions.adminId))
      .where(
        and(eq(adminSessions.id, sessionId), eq(admins.id, id), isNull(adminSessions.revokedAt), gt(adminSessions.expiresAt, new Date())),
      );
    if (!found?.admin.active) throw unauthenticated();
    if (found.session.lastSeenAt < ago(MINUTE)) {
      await this.db.orm.update(adminSessions).set({ lastSeenAt: new Date() }).where(eq(adminSessions.id, sessionId));
    }
    return { admin: found.admin, sessionId };
  }
}

const request = (ctx: ExecutionContext) => ctx.switchToHttp().getRequest<AuthedRequest>();
export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext) => request(ctx).user!);
export const OptionalUser = createParamDecorator((_: unknown, ctx: ExecutionContext) => request(ctx).user);

/** The admin and where they are calling from, as the audit log wants it. */
export interface Actor {
  admin: AdminRow;
  ip: string | null;
  sessionId?: string;
}
export const CurrentAdmin = createParamDecorator((_: unknown, ctx: ExecutionContext): Actor => {
  const req = request(ctx);
  return { admin: req.admin!, ip: req.ip ?? null, sessionId: req.adminSessionId };
});
