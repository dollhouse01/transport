import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { and, desc, eq, gt, isNull, or, sql } from 'drizzle-orm';
import type { LoginRequest, OtpSentResponse, RegisterRequest, Session } from '../../contract/interride-api.js';
import { signAccessToken, type UserRow } from '../common/auth.js';
import { checkPassword, hashPassword, keyedHash, randomDigits, randomToken, sameText, sha256 } from '../common/crypto.js';
import { ApiException, conflict, isDuplicate, wrongState } from '../common/errors.js';
import { Sms } from '../common/notify.js';
import { ago, DAY, HOUR, inFuture, iso, MINUTE } from '../common/time.js';
import { config } from '../config.js';
import { Db, type Queries } from '../db/db.js';
import { otps, refreshTokens, users } from '../db/schema.js';
import { meView } from './profile.service.js';

const OTP_LIFETIME = 10 * MINUTE;
const OTP_RESEND_AFTER = MINUTE;
const OTPS_PER_HOUR = 5;
const OTP_ATTEMPTS = 5;
type Purpose = 'verify' | 'reset';

@Injectable()
export class AuthService {
  constructor(
    private readonly db: Db,
    private readonly sms: Sms,
  ) {}

  async register(input: RegisterRequest): Promise<OtpSentResponse> {
    if (input.acceptedTermsVersion !== config.TERMS_VERSION) {
      throw wrongState('Please read and accept the current terms');
    }
    const q = this.db.orm;
    const passwordHash = await hashPassword(input.password);
    const values = {
      legalName: input.legalName,
      phone: input.phone,
      email: input.email ?? null,
      passwordHash,
      termsVersion: input.acceptedTermsVersion,
      termsAcceptedAt: new Date(),
    };
    try {
      // A number nobody ever verified can be claimed again; otherwise a typo would block its owner.
      const saved = await q
        .insert(users)
        .values(values)
        .onConflictDoUpdate({ target: users.phone, set: values, setWhere: isNull(users.phoneVerifiedAt) })
        .returning();
      if (!saved.length) throw conflict('PHONE_TAKEN', 'This phone number already has an account. Please sign in.');
    } catch (error) {
      if (isDuplicate(error)) throw conflict('EMAIL_TAKEN', 'This email already has an account');
      throw error;
    }
    return this.sendOtp(input.phone, 'verify');
  }

  async resendOtp(phone: string) {
    const [user] = await this.db.orm.select().from(users).where(eq(users.phone, phone));
    return this.sendOtp(phone, 'verify', Boolean(user && !user.phoneVerifiedAt));
  }

  async forgotPassword(phone: string) {
    const [user] = await this.db.orm.select().from(users).where(eq(users.phone, phone));
    return this.sendOtp(phone, 'reset', Boolean(user?.phoneVerifiedAt));
  }

  /** With `deliver` false the reply looks the same but no message goes out, so it reveals nothing. */
  private async sendOtp(phone: string, purpose: Purpose, deliver = true): Promise<OtpSentResponse> {
    const code = config.TEST_SIGN_IN_CODE ?? randomDigits(6);
    const expiresAt = inFuture(OTP_LIFETIME);
    await this.db.tx(async (tx) => {
      // One request per number at a time, or parallel calls would all pass the checks below.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`otp:${phone}`}))`);
      const recent = await tx
        .select()
        .from(otps)
        .where(and(eq(otps.phone, phone), gt(otps.createdAt, ago(HOUR))))
        .orderBy(desc(otps.createdAt));
      if (recent[0] && recent[0].createdAt > ago(OTP_RESEND_AFTER)) {
        throw new ApiException(429, 'RATE_LIMITED', 'Please wait a minute before asking for another code');
      }
      if (recent.length >= OTPS_PER_HOUR) {
        throw new ApiException(429, 'RATE_LIMITED', 'Too many codes for this number. Please try again in an hour.');
      }
      await tx.insert(otps).values({ phone, purpose, codeHash: keyedHash(code), expiresAt });
      if (deliver) {
        tx.afterCommit(() => this.sms.send(phone, `Your Ride2Geda code is ${code}. It expires in 10 minutes. Never share it.`));
      }
    });
    return {
      phone,
      expiresAt: iso(expiresAt),
      resendAfter: iso(inFuture(OTP_RESEND_AFTER)),
      ...(config.NODE_ENV !== 'production' && !config.TEST_SIGN_IN_CODE && deliver && { devCode: code }),
    };
  }

  private async useOtp(phone: string, purpose: Purpose, code: string) {
    const q = this.db.orm;
    const [otp] = await q
      .select()
      .from(otps)
      .where(and(eq(otps.phone, phone), eq(otps.purpose, purpose), isNull(otps.consumedAt)))
      .orderBy(desc(otps.createdAt))
      .limit(1);
    if (!otp) throw new ApiException(400, 'OTP_INVALID', 'That code is not right');
    if (otp.expiresAt < new Date()) throw new ApiException(400, 'OTP_EXPIRED', 'That code has expired. Ask for a new one.');
    // Count the try before comparing, so parallel guesses cannot share one attempt.
    const counted = await q
      .update(otps)
      .set({ attempts: sql`${otps.attempts} + 1` })
      .where(and(eq(otps.id, otp.id), sql`${otps.attempts} < ${OTP_ATTEMPTS}`))
      .returning();
    if (!counted.length) {
      throw new ApiException(429, 'OTP_TOO_MANY_ATTEMPTS', 'Too many wrong codes. Ask for a new one.');
    }
    if (!sameText(otp.codeHash, keyedHash(code))) throw new ApiException(400, 'OTP_INVALID', 'That code is not right');
    const consumed = await q
      .update(otps)
      .set({ consumedAt: new Date() })
      .where(and(eq(otps.id, otp.id), isNull(otps.consumedAt)))
      .returning();
    if (!consumed.length) throw new ApiException(400, 'OTP_INVALID', 'That code was already used');
  }

  async verifyOtp(phone: string, code: string): Promise<Session> {
    await this.useOtp(phone, 'verify', code);
    const [user] = await this.db.orm
      .update(users)
      .set({ phoneVerifiedAt: new Date() })
      .where(eq(users.phone, phone))
      .returning();
    return this.newSession(this.db.orm, this.mustBeActive(user!));
  }

  async login({ identifier, password }: LoginRequest): Promise<Session> {
    const [user] = await this.db.orm
      .select()
      .from(users)
      .where(or(eq(users.phone, identifier), eq(users.email, identifier)));
    if (!(await checkPassword(password, user?.passwordHash)) || !user) {
      throw new ApiException(401, 'INVALID_CREDENTIALS', 'Wrong phone number, email or password');
    }
    if (!user.phoneVerifiedAt) throw new ApiException(403, 'PHONE_NOT_VERIFIED', 'Please verify your phone number first');
    return this.newSession(this.db.orm, this.mustBeActive(user));
  }

  async resetPassword(phone: string, code: string, newPassword: string): Promise<Session> {
    await this.useOtp(phone, 'reset', code);
    const passwordHash = await hashPassword(newPassword);
    return this.db.tx(async (tx) => {
      const [user] = await tx.update(users).set({ passwordHash }).where(eq(users.phone, phone)).returning();
      await tx
        .update(refreshTokens)
        .set({ revokedAt: new Date() })
        .where(and(eq(refreshTokens.userId, user!.id), isNull(refreshTokens.revokedAt)));
      return this.newSession(tx, this.mustBeActive(user!));
    });
  }

  /**
   * A token works once. The exception is a reply that never arrived: within a minute, and only while its replacement
   * has not been used, the same token gets a new replacement and the lost one is cancelled.
   */
  async refresh(token: string): Promise<Session> {
    const session = await this.db.tx(async (tx) => {
      const [found] = await tx.select().from(refreshTokens).where(eq(refreshTokens.tokenHash, sha256(token)));
      if (!found) return null;
      const family = await tx.select().from(refreshTokens).where(eq(refreshTokens.familyId, found.familyId)).orderBy(refreshTokens.id).for('update');
      const row = family.find((t) => t.id === found.id);
      if (!row || row.revokedAt || row.expiresAt < new Date()) return null;
      const usedAt = row.usedAt;
      if (usedAt && (usedAt < ago(MINUTE) || family.some((t) => t.usedAt && t.usedAt > usedAt))) {
        // Two people hold this sign-in, and one of them is a thief.
        await tx.update(refreshTokens).set({ revokedAt: new Date() }).where(eq(refreshTokens.familyId, row.familyId));
        return null;
      }
      if (usedAt) {
        // Marked as used long ago, so if the lost replacement turns up after all, the whole sign-in closes.
        await tx
          .update(refreshTokens)
          .set({ usedAt: new Date(0) })
          .where(and(eq(refreshTokens.familyId, row.familyId), isNull(refreshTokens.usedAt)));
      } else await tx.update(refreshTokens).set({ usedAt: new Date() }).where(eq(refreshTokens.id, row.id));
      const [user] = await tx.select().from(users).where(eq(users.id, row.userId));
      return this.newSession(tx, this.mustBeActive(user!), row.familyId);
    });
    if (!session) throw new ApiException(401, 'UNAUTHENTICATED', 'Please sign in again');
    return session;
  }

  async logout(token: string) {
    const [row] = await this.db.orm.select().from(refreshTokens).where(eq(refreshTokens.tokenHash, sha256(token)));
    if (row) await this.revokeFamily(row.familyId);
  }

  private revokeFamily(familyId: string) {
    return this.db.orm.update(refreshTokens).set({ revokedAt: new Date() }).where(eq(refreshTokens.familyId, familyId));
  }

  private mustBeActive(user: UserRow): UserRow {
    if (user.status !== 'active') {
      throw new ApiException(403, 'ACCOUNT_SUSPENDED', 'This account is suspended. Please contact support.');
    }
    return user;
  }

  private async newSession(q: Queries, user: UserRow, familyId: string = randomUUID()): Promise<Session> {
    const refreshToken = randomToken();
    await q
      .insert(refreshTokens)
      .values({ familyId, userId: user.id, tokenHash: sha256(refreshToken), expiresAt: inFuture(30 * DAY) });
    const access = await signAccessToken(user.id, 'app');
    return {
      accessToken: access.token,
      accessTokenExpiresAt: iso(access.expiresAt),
      refreshToken,
      user: await meView(q, user),
    };
  }
}
