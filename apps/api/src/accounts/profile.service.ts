import { Injectable } from '@nestjs/common';
import { and, count, desc, eq, inArray, isNull } from 'drizzle-orm';
import type { Me, NotificationList, Page, RegisterDeviceRequest, Review, UpdateMeRequest } from '../../contract/interride-api.js';
import type { UserRow } from '../common/auth.js';
import { conflict, isDuplicate, notFound } from '../common/errors.js';
import { notificationView } from '../common/notify.js';
import { iso } from '../common/time.js';
import { limitOf, type Paging } from '../common/validation.js';
import { byKey, loadUsers, publicUser } from '../common/views.js';
import { Db, type Queries } from '../db/db.js';
import { customerKyc, devices, driverProfiles, notifications, reviews, users } from '../db/schema.js';
import { FilesService } from './files.service.js';
import { kycStatusOf } from './kyc.js';

export async function meView(q: Queries, user: UserRow): Promise<Me> {
  const [profile] = await q.select().from(driverProfiles).where(eq(driverProfiles.userId, user.id));
  const [kyc] = await q.select({ status: customerKyc.status }).from(customerKyc).where(eq(customerKyc.userId, user.id));
  return {
    id: user.id,
    legalName: user.legalName,
    phone: user.phone,
    phoneVerified: user.phoneVerifiedAt !== null,
    email: user.email,
    photoFileId: user.photoFileId,
    emergencyContact: user.emergencyContact,
    status: user.status,
    driverStatus: profile?.status ?? 'not_submitted',
    kycStatus: kycStatusOf(kyc?.status, profile?.status),
    createdAt: iso(user.createdAt),
  };
}

@Injectable()
export class ProfileService {
  constructor(
    private readonly db: Db,
    private readonly files: FilesService,
  ) {}

  me(user: UserRow) {
    return meView(this.db.orm, user);
  }

  async update(user: UserRow, changes: UpdateMeRequest): Promise<Me> {
    if (changes.photoFileId) await this.files.requireOwn(user.id, { photoFileId: changes.photoFileId }, ['profile_photo']);
    if (!Object.values(changes).some((v) => v !== undefined)) return this.me(user);
    try {
      const [row] = await this.db.tx((tx) => tx.update(users).set(changes).where(eq(users.id, user.id)).returning());
      return await this.me(row!);
    } catch (error) {
      if (isDuplicate(error)) throw conflict('EMAIL_TAKEN', 'This email already has an account');
      throw error;
    }
  }

  /** A phone that changes hands stops getting the last owner's notifications. */
  async registerDevice(user: UserRow, { token, platform }: RegisterDeviceRequest) {
    const values = { userId: user.id, platform, updatedAt: new Date() };
    await this.db.orm.insert(devices).values({ token, ...values }).onConflictDoUpdate({ target: devices.token, set: values });
  }

  async removeDevice(user: UserRow, token: string) {
    await this.db.orm.delete(devices).where(and(eq(devices.token, token), eq(devices.userId, user.id)));
  }

  async notifications(user: UserRow, paging: Paging): Promise<NotificationList> {
    const q = this.db.orm;
    const mine = eq(notifications.userId, user.id);
    const { limit, offset } = limitOf(paging);
    const rows = await q.select().from(notifications).where(mine).orderBy(desc(notifications.createdAt)).limit(limit).offset(offset);
    return {
      items: rows.map(notificationView),
      total: await q.$count(notifications, mine),
      ...paging,
      unread: await q.$count(notifications, and(mine, isNull(notifications.readAt))),
    };
  }

  async markRead(user: UserRow, ids?: string[]) {
    if (ids && !ids.length) return;
    await this.db.orm
      .update(notifications)
      .set({ readAt: new Date() })
      .where(
        and(
          eq(notifications.userId, user.id),
          isNull(notifications.readAt),
          ids ? inArray(notifications.id, ids) : undefined,
        ),
      );
  }

  async reviewsOf(userId: string, paging: Paging): Promise<Page<Review>> {
    const q = this.db.orm;
    const [user] = await q.select({ n: count() }).from(users).where(eq(users.id, userId));
    if (!user?.n) throw notFound('User');
    const about = and(eq(reviews.revieweeId, userId), isNull(reviews.hiddenAt));
    const { limit, offset } = limitOf(paging);
    const rows = await q.select().from(reviews).where(about).orderBy(desc(reviews.createdAt)).limit(limit).offset(offset);
    const people = byKey(await loadUsers(q, rows.map((r) => r.reviewerId)), 'id');
    return {
      items: rows.map((r) => reviewView(r, people.get(r.reviewerId)!)),
      total: await q.$count(reviews, about),
      ...paging,
    };
  }
}

export const reviewView = (row: typeof reviews.$inferSelect, reviewer: UserRow): Review => ({
  id: row.id,
  bookingId: row.bookingId,
  reviewer: publicUser(reviewer),
  rating: row.rating,
  comment: row.comment,
  createdAt: iso(row.createdAt),
});
