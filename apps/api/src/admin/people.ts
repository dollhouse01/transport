import { Body, Controller, Get, HttpCode, Injectable, Param, Post, Query, Res } from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import type { Response } from 'express';
import { z } from 'zod';
import type {
  AdminUserDetail,
  AdminUserRow,
  AdminVehicle,
  Page,
  VerificationDecisionRequest,
  VerificationStatus,
} from '../../contract/interride-api.js';
import { vehicleViews, verificationView } from '../accounts/drivers.service.js';
import { customerKycOf } from '../accounts/kyc.js';
import { FilesService } from '../accounts/files.service.js';
import { sendFile } from '../accounts/profile.controller.js';
import { type Actor, CurrentAdmin, ForAdmin, type UserRow } from '../common/auth.js';
import { notFound, wrongState } from '../common/errors.js';
import { Notifier } from '../common/notify.js';
import { iso, lagosDate } from '../common/time.js';
import { limitOf, queryFlag, reasonBody, shape, text, uuidParam, valid } from '../common/validation.js';
import { byKey, loadUsers, ratingOf } from '../common/views.js';
import { Db } from '../db/db.js';
import { bankAccounts, bookings, driverProfiles, tickets, trips, users, vehicleDocuments, vehicles, wallets } from '../db/schema.js';
import { bankAccountView } from '../payments/payouts.service.js';
import { Realtime } from '../realtime/realtime.js';
import { audit } from './audit.js';
import { listQuery, type ListQuery, matches, pagingOf, person } from './lists.js';

export const OUTCOME: Record<VerificationDecisionRequest['decision'], VerificationStatus> = {
  approve: 'approved',
  reject: 'rejected',
  request_update: 'needs_update',
  suspend: 'suspended',
};
export const MESSAGE: Record<VerificationDecisionRequest['decision'], string> = {
  approve: 'approved',
  reject: 'not approved',
  request_update: 'waiting for more information',
  suspend: 'suspended',
};

type UserQuery = ListQuery & { driverStatus?: VerificationStatus; drivers?: boolean };

@Injectable()
export class PeopleService {
  constructor(
    private readonly db: Db,
    private readonly notifier: Notifier,
    private readonly realtime: Realtime,
    private readonly files: FilesService,
  ) {}

  private row = (user: UserRow, driverStatus: VerificationStatus | undefined): AdminUserRow => ({
    id: user.id,
    legalName: user.legalName,
    phone: user.phone,
    email: user.email,
    status: user.status,
    driverStatus: driverStatus ?? 'not_submitted',
    rating: ratingOf(user),
    createdAt: iso(user.createdAt),
  });

  async users(query: UserQuery): Promise<Page<AdminUserRow>> {
    const { limit, offset } = limitOf(query);
    const where = and(
      matches(query.q, users.legalName, users.phone, users.email),
      query.status ? eq(sql`${users.status}`, query.status) : undefined,
      query.driverStatus === 'not_submitted'
        ? isNull(driverProfiles.userId)
        : query.driverStatus && eq(driverProfiles.status, query.driverStatus),
      query.drivers ? isNotNull(driverProfiles.userId) : undefined,
    );
    const rows = await this.db.orm
      .select({ user: users, driverStatus: driverProfiles.status, total: sql<number>`count(*) over ()`.mapWith(Number) })
      .from(users)
      .leftJoin(driverProfiles, eq(driverProfiles.userId, users.id))
      .where(where)
      // The oldest application first when working through the queue.
      .orderBy(...(query.driverStatus === 'pending' ? [asc(driverProfiles.submittedAt)] : [desc(users.createdAt)]), users.id)
      .limit(limit)
      .offset(offset);
    return {
      items: rows.map((r) => this.row(r.user, r.driverStatus ?? undefined)),
      total: rows[0]?.total ?? 0,
      ...pagingOf(query),
    };
  }

  async user(id: string): Promise<AdminUserDetail> {
    const q = this.db.orm;
    const [user] = await q.select().from(users).where(eq(users.id, id));
    if (!user) throw notFound('User');
    const [profile] = await q.select().from(driverProfiles).where(eq(driverProfiles.userId, id));
    const [account] = await q.select().from(bankAccounts).where(eq(bankAccounts.userId, id));
    const cars = await q.select().from(vehicles).where(eq(vehicles.ownerId, id)).orderBy(asc(vehicles.createdAt));
    const [wallet] = await q.select().from(wallets).where(eq(wallets.userId, id));
    const rode = eq(bookings.passengerId, id);
    const drove = eq(trips.driverId, id);
    return {
      ...this.row(user, profile?.status),
      phoneVerified: user.phoneVerifiedAt !== null,
      photoFileId: user.photoFileId,
      emergencyContact: user.emergencyContact,
      statusReason: user.statusReason,
      driver: verificationView(profile),
      vehicles: await vehicleViews(q, cars),
      bankAccount: account ? bankAccountView(account) : null,
      kyc: await customerKycOf(q, id),
      wallet: wallet ? { id: wallet.id, balanceKobo: wallet.balanceKobo, creditKobo: wallet.creditKobo, status: wallet.status } : null,
      counts: {
        bookings: await q.$count(bookings, rode),
        completedBookings: await q.$count(bookings, and(rode, eq(bookings.status, 'completed'))),
        trips: await q.$count(trips, drove),
        completedTrips: await q.$count(trips, and(drove, eq(trips.status, 'completed'))),
        tickets: await q.$count(tickets, eq(tickets.userId, id)),
      },
    };
  }

  async setStatus(actor: Actor, id: string, status: 'active' | 'suspended', reason: string | null) {
    await this.db.tx(async (tx) => {
      const [row] = await tx.update(users).set({ status, statusReason: reason }).where(eq(users.id, id)).returning();
      if (!row) throw notFound('User');
      await audit(tx, actor, status === 'suspended' ? 'user.suspend' : 'user.reactivate', { type: 'user', id }, { reason });
      if (status === 'suspended') tx.afterCommit(() => this.realtime.disconnect(id));
    });
    return this.user(id);
  }

  async decideDriver(actor: Actor, id: string, { decision, reason }: VerificationDecisionRequest): Promise<AdminUserDetail> {
    await this.db.tx(async (tx) => {
      const [profile] = await tx.select().from(driverProfiles).where(eq(driverProfiles.userId, id)).for('update');
      if (!profile) throw wrongState('This user has not applied to drive');
      if (decision === 'approve' && profile.licenceExpiresOn < lagosDate()) throw wrongState('The licence has expired');
      await tx
        .update(driverProfiles)
        .set({ status: OUTCOME[decision], reason: reason ?? null, reviewedAt: new Date(), reviewedBy: actor.admin.id })
        .where(eq(driverProfiles.userId, id));
      await audit(tx, actor, `driver.${decision}`, { type: 'user', id }, { from: profile.status, reason });
      await this.notifier.notify(tx, id, 'driver_status_changed', 'Driver verification', `Your driver application is ${MESSAGE[decision]}.${reason ? ` ${reason}` : ''}`);
    });
    return this.user(id);
  }

  async vehicles(query: ListQuery): Promise<Page<AdminVehicle>> {
    const q = this.db.orm;
    const { limit, offset } = limitOf(query);
    const rows = await q
      .select({ vehicle: vehicles, total: sql<number>`count(*) over ()`.mapWith(Number) })
      .from(vehicles)
      .innerJoin(users, eq(users.id, vehicles.ownerId))
      .where(
        and(
          matches(query.q, vehicles.plateNumber, vehicles.make, vehicles.model, users.legalName),
          query.status ? eq(sql`${vehicles.status}`, query.status) : undefined,
        ),
      )
      .orderBy(query.status === 'pending' ? asc(vehicles.createdAt) : desc(vehicles.createdAt), vehicles.id)
      .limit(limit)
      .offset(offset);
    return { items: await this.vehicleRows(rows.map((r) => r.vehicle)), total: rows[0]?.total ?? 0, ...pagingOf(query) };
  }

  private async vehicleRows(rows: (typeof vehicles.$inferSelect)[]): Promise<AdminVehicle[]> {
    const owners = byKey(await loadUsers(this.db.orm, rows.map((v) => v.ownerId)), 'id');
    const views = await vehicleViews(this.db.orm, rows);
    return views.map((view, i) => ({ ...view, owner: person(owners.get(rows[i]!.ownerId)!) }));
  }

  async vehicle(id: string): Promise<AdminVehicle> {
    const [row] = await this.db.orm.select().from(vehicles).where(eq(vehicles.id, id));
    if (!row) throw notFound('Vehicle');
    return (await this.vehicleRows([row]))[0]!;
  }

  async decideVehicle(actor: Actor, id: string, { decision, reason }: VerificationDecisionRequest): Promise<AdminVehicle> {
    await this.db.tx(async (tx) => {
      const [vehicle] = await tx.select().from(vehicles).where(eq(vehicles.id, id)).for('update');
      if (!vehicle) throw notFound('Vehicle');
      if (decision === 'approve') {
        const docs = await tx
          .select()
          .from(vehicleDocuments)
          .where(and(eq(vehicleDocuments.vehicleId, id), inArray(vehicleDocuments.type, ['insurance', 'roadworthiness'])));
        if (docs.some((d) => d.expiresOn! < lagosDate())) throw wrongState('A vehicle document has expired');
      }
      await tx
        .update(vehicles)
        .set({ status: OUTCOME[decision], reason: reason ?? null, reviewedAt: new Date(), reviewedBy: actor.admin.id })
        .where(eq(vehicles.id, id));
      await audit(tx, actor, `vehicle.${decision}`, { type: 'vehicle', id }, { from: vehicle.status, reason });
      await this.notifier.notify(tx, vehicle.ownerId, 'vehicle_status_changed', 'Vehicle check', `Your ${vehicle.make} ${vehicle.model} is ${MESSAGE[decision]}.${reason ? ` ${reason}` : ''}`, {
        vehicleId: id,
      });
    });
    return this.vehicle(id);
  }

  async file(actor: Actor, id: string) {
    const file = await this.files.find(id);
    const data = await this.files.content(file);
    await audit(this.db.orm, actor, 'file.view', { type: 'file', id }, { purpose: file.purpose, ownerId: file.ownerId });
    return { file, data };
  }
}

const usersQuery = listQuery.extend({
  driverStatus: z.enum(['not_submitted', 'pending', 'needs_update', 'approved', 'rejected', 'expired', 'suspended']).optional(),
  drivers: queryFlag.optional(),
});
export const decision = shape<VerificationDecisionRequest>()(
  z
    .object({ decision: z.enum(['approve', 'reject', 'request_update', 'suspend']), reason: text(500, 3).optional() })
    .refine((v) => v.decision === 'approve' || v.reason, { path: ['reason'], message: 'Give a reason' }),
);

@Controller('admin')
export class PeopleController {
  constructor(private readonly people: PeopleService) {}

  @ForAdmin('users')
  @Get('users')
  users(@Query(valid(usersQuery)) query: UserQuery) {
    return this.people.users(query);
  }

  @ForAdmin('users')
  @Get('users/:id')
  user(@Param('id', uuidParam) id: string) {
    return this.people.user(id);
  }

  @ForAdmin('users')
  @Post('users/:id/suspend')
  @HttpCode(200)
  suspend(@CurrentAdmin() actor: Actor, @Param('id', uuidParam) id: string, @Body(valid(reasonBody)) body: { reason: string }) {
    return this.people.setStatus(actor, id, 'suspended', body.reason);
  }

  @ForAdmin('users')
  @Post('users/:id/reactivate')
  @HttpCode(200)
  reactivate(@CurrentAdmin() actor: Actor, @Param('id', uuidParam) id: string) {
    return this.people.setStatus(actor, id, 'active', null);
  }

  @ForAdmin('verification')
  @Post('users/:id/driver-decision')
  @HttpCode(200)
  decideDriver(@CurrentAdmin() actor: Actor, @Param('id', uuidParam) id: string, @Body(valid(decision)) body: VerificationDecisionRequest) {
    return this.people.decideDriver(actor, id, body);
  }

  @ForAdmin('verification')
  @Get('vehicles')
  vehicles(@Query(valid(listQuery)) query: ListQuery) {
    return this.people.vehicles(query);
  }

  @ForAdmin('verification')
  @Get('vehicles/:id')
  vehicle(@Param('id', uuidParam) id: string) {
    return this.people.vehicle(id);
  }

  @ForAdmin('verification')
  @Post('vehicles/:id/decision')
  @HttpCode(200)
  decideVehicle(@CurrentAdmin() actor: Actor, @Param('id', uuidParam) id: string, @Body(valid(decision)) body: VerificationDecisionRequest) {
    return this.people.decideVehicle(actor, id, body);
  }

  @ForAdmin('verification')
  @Get('files/:id')
  async file(@CurrentAdmin() actor: Actor, @Param('id', uuidParam) id: string, @Res() res: Response) {
    const { file, data } = await this.people.file(actor, id);
    sendFile(res, file, data);
  }
}
