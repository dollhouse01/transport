import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { eq } from 'drizzle-orm';
import type { Request } from 'express';
import { jwtVerify, SignJWT } from 'jose';
import type { AdminRole } from '../../contract/interride-api.js';
import { config } from '../config.js';
import { Db } from '../db/db.js';
import { admins, users } from '../db/schema.js';
import { ApiException, forbidden } from './errors.js';
import { HOUR, inFuture, MINUTE } from './time.js';

export type UserRow = typeof users.$inferSelect;
export type AdminRow = typeof admins.$inferSelect;
type Audience = 'app' | 'admin';
type AuthedRequest = Request & { user?: UserRow; admin?: AdminRow };

const secret = new TextEncoder().encode(config.JWT_SECRET);
const LIFETIME: Record<Audience, number> = { app: 15 * MINUTE, admin: 8 * HOUR };

export async function signAccessToken(subject: string, audience: Audience) {
  const expiresAt = inFuture(LIFETIME[audience]);
  const token = await new SignJWT()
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
    return { id: payload.sub!, issuedAt: payload.iat! };
  } catch {
    throw unauthenticated();
  }
}

const bearer = (req: Request) => /^Bearer (.+)$/i.exec(req.headers.authorization ?? '')?.[1];

export type AdminArea =
  | 'any'
  | 'users'
  | 'verification'
  | 'operations'
  | 'tickets'
  | 'money'
  | 'settings'
  | 'super';

/** super_admin has everything and is not listed. */
const READ: Record<AdminArea, AdminRole[]> = {
  any: ['verifier', 'support', 'finance'],
  users: ['verifier', 'support', 'finance'],
  verification: ['verifier', 'support'],
  operations: ['verifier', 'support', 'finance'],
  tickets: ['support', 'finance'],
  money: ['support', 'finance'],
  settings: ['verifier', 'support', 'finance'],
  super: [],
};
const WRITE: Record<AdminArea, AdminRole[]> = {
  any: [],
  users: ['support'],
  verification: ['verifier'],
  operations: ['support'],
  tickets: ['support'],
  money: ['finance'],
  settings: [],
  super: [],
};

const ACCESS = 'access';
type Access = { kind: 'public' } | { kind: 'admin'; area: AdminArea };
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
      return true;
    }
    if (access?.kind === 'admin') {
      req.admin = await this.admin(bearer(req));
      const allowed = (req.method === 'GET' ? READ : WRITE)[access.area];
      if (req.admin.role !== 'super_admin' && !allowed.includes(req.admin.role)) throw forbidden();
      return true;
    }
    req.user = await this.user(bearer(req));
    return true;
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

  private async admin(token: string | undefined): Promise<AdminRow> {
    const { id, issuedAt } = await verify(token, 'admin');
    const [admin] = await this.db.orm.select().from(admins).where(eq(admins.id, id));
    // A new password ends older sign-ins. Tokens only carry whole seconds.
    if (!admin?.active || issuedAt < Math.floor(admin.passwordChangedAt.getTime() / 1000)) throw unauthenticated();
    return admin;
  }
}

const request = (ctx: ExecutionContext) => ctx.switchToHttp().getRequest<AuthedRequest>();
export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext) => request(ctx).user!);
export const OptionalUser = createParamDecorator((_: unknown, ctx: ExecutionContext) => request(ctx).user);

/** The admin and where they are calling from, as the audit log wants it. */
export interface Actor {
  admin: AdminRow;
  ip: string | null;
}
export const CurrentAdmin = createParamDecorator((_: unknown, ctx: ExecutionContext): Actor => {
  const req = request(ctx);
  return { admin: req.admin!, ip: req.ip ?? null };
});
