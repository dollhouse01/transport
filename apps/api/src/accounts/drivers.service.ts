import { Injectable } from '@nestjs/common';
import { and, asc, eq, inArray } from 'drizzle-orm';
import type {
  DriverVerification,
  SubmitDriverVerificationRequest,
  UpdateVehicleRequest,
  Vehicle,
  VehicleDocumentInput,
  VehicleRequest,
} from '../../contract/interride-api.js';
import { ApiException, conflict, invalid, isDuplicate, notFound, wrongState } from '../common/errors.js';
import { iso, isoOrNull, lagosDate } from '../common/time.js';
import { fetchIn } from '../common/views.js';
import { Db, type Queries } from '../db/db.js';
import { driverProfiles, trips, vehicleDocuments, vehicles } from '../db/schema.js';
import { ChecksService } from '../identity/checks.service.js';
import { LivenessService } from '../identity/liveness.js';
import { FilesService } from './files.service.js';
import { identityColumns } from './identity.js';

export type DriverProfileRow = typeof driverProfiles.$inferSelect;
export type VehicleRow = typeof vehicles.$inferSelect;

export const verificationView = (p: DriverProfileRow | undefined): DriverVerification => ({
  status: p?.status ?? 'not_submitted',
  reason: p?.reason ?? null,
  dateOfBirth: p?.dateOfBirth ?? null,
  identityType: p?.identityType ?? null,
  identityNumberMasked: p ? `•••••••${p.identityLast4}` : null,
  licenceNumber: p?.licenceNumber ?? null,
  licenceExpiresOn: p?.licenceExpiresOn ?? null,
  identityFileId: p?.identityFileId ?? null,
  licenceFileId: p?.licenceFileId ?? null,
  selfieFileId: p?.selfieFileId ?? null,
  submittedAt: p ? iso(p.submittedAt) : null,
  reviewedAt: p ? isoOrNull(p.reviewedAt) : null,
  identityCheckConsentAt: p ? isoOrNull(p.identityCheckConsentAt) : null,
});

export async function vehicleViews(q: Queries, rows: VehicleRow[]): Promise<Vehicle[]> {
  const docs = await fetchIn(rows.map((v) => v.id), (ids) =>
    q.select().from(vehicleDocuments).where(inArray(vehicleDocuments.vehicleId, ids)),
  );
  return rows.map((v) => ({
    id: v.id,
    make: v.make,
    model: v.model,
    year: v.year,
    colour: v.colour,
    plateNumber: v.plateNumber,
    capacity: v.capacity,
    status: v.status,
    reason: v.reason,
    documents: docs
      .filter((d) => d.vehicleId === v.id)
      .map((d) => ({ type: d.type, fileId: d.fileId, expiresOn: d.expiresOn })),
    createdAt: iso(v.createdAt),
  }));
}

/** Throws unless this driver may publish trips today. */
export async function requireApprovedDriver(q: Queries, userId: string) {
  const [profile] = await q.select().from(driverProfiles).where(eq(driverProfiles.userId, userId));
  if (profile?.status !== 'approved' || profile.licenceExpiresOn < lagosDate()) {
    throw new ApiException(403, 'DRIVER_NOT_APPROVED', 'Your driver verification must be approved first');
  }
}

@Injectable()
export class DriversService {
  constructor(
    private readonly db: Db,
    private readonly files: FilesService,
    private readonly checks: ChecksService,
    private readonly liveness: LivenessService,
  ) {}

  private async profile(userId: string) {
    const [row] = await this.db.orm.select().from(driverProfiles).where(eq(driverProfiles.userId, userId));
    return row;
  }

  async verification(userId: string) {
    return verificationView(await this.profile(userId));
  }

  async submit(userId: string, input: SubmitDriverVerificationRequest): Promise<DriverVerification> {
    if (input.licenceExpiresOn < lagosDate()) throw invalid('licenceExpiresOn', 'This licence has expired');
    const eighteenYearsAgo = `${Number(lagosDate().slice(0, 4)) - 18}${lagosDate().slice(4)}`;
    if (input.dateOfBirth > eighteenYearsAgo) throw invalid('dateOfBirth', 'Drivers must be at least 18');
    await this.files.requireOwn(userId, { identityFileId: input.identityFileId }, ['identity']);
    await this.files.requireOwn(userId, { licenceFileId: input.licenceFileId }, ['licence']);
    await this.files.requireOwn(userId, { selfieFileId: input.selfieFileId }, ['selfie']);
    const liveness = await this.liveness.ofSelfie(userId, input.selfieFileId, 'driver');

    const { identityNumber, identityCheckConsent, ...rest } = input;
    const values = {
      ...rest,
      ...identityColumns(input.identityType, identityNumber),
      identityCheckConsentAt: identityCheckConsent ? new Date() : null,
      status: 'pending' as const,
      reason: null,
      submittedAt: new Date(),
      reviewedAt: null,
      reviewedBy: null,
    };
    const saved = await this.db.tx(async (tx) => {
      const rows = await tx
        .insert(driverProfiles)
        .values({ userId, ...values })
        .onConflictDoUpdate({
          target: driverProfiles.userId,
          set: values,
          // An approved driver keeps their approval, and a suspended one cannot apply their way out.
          setWhere: inArray(driverProfiles.status, ['pending', 'needs_update', 'rejected', 'expired']),
        })
        .returning();
      if (rows.length) {
        await this.liveness.record(tx, 'driver', liveness, values.submittedAt);
        tx.afterCommit(() => this.checks.runAutomatically('driver', userId));
      }
      return rows;
    });
    if (!saved.length) {
      throw wrongState('Your verification is already approved or suspended. Contact support to change it.');
    }
    return verificationView(saved[0]);
  }

  async listVehicles(ownerId: string) {
    const rows = await this.db.orm.select().from(vehicles).where(eq(vehicles.ownerId, ownerId)).orderBy(asc(vehicles.createdAt));
    return vehicleViews(this.db.orm, rows);
  }

  async vehicle(ownerId: string, id: string): Promise<Vehicle> {
    const [row] = await this.db.orm.select().from(vehicles).where(and(eq(vehicles.id, id), eq(vehicles.ownerId, ownerId)));
    if (!row) throw notFound('Vehicle');
    return (await vehicleViews(this.db.orm, [row]))[0]!;
  }

  async addVehicle(ownerId: string, { documents, ...input }: VehicleRequest): Promise<Vehicle> {
    await this.checkDocuments(ownerId, documents);
    return this.plateGuard(() =>
      this.db.tx(async (tx) => {
        const [row] = await tx.insert(vehicles).values({ ...input, ownerId, status: 'pending' }).returning();
        await tx.insert(vehicleDocuments).values(documents.map((d) => ({ ...d, vehicleId: row!.id })));
        return (await vehicleViews(tx, [row!]))[0]!;
      }),
    );
  }

  async updateVehicle(ownerId: string, id: string, { documents, ...changes }: UpdateVehicleRequest): Promise<Vehicle> {
    if (documents) await this.checkDocuments(ownerId, documents);
    return this.plateGuard(() =>
      this.db.tx(async (tx) => {
        const [current] = await tx
          .select()
          .from(vehicles)
          .where(and(eq(vehicles.id, id), eq(vehicles.ownerId, ownerId)))
          .for('update');
        if (!current) throw notFound('Vehicle');
        if (current.status === 'suspended') throw wrongState('This vehicle is suspended. Please contact support.');
        const active = await tx.$count(
          trips,
          and(eq(trips.vehicleId, id), inArray(trips.status, ['published', 'full', 'in_progress'])),
        );
        if (active) throw wrongState('This vehicle is on an active trip. Change it when the trip is over.');
        const [row] = await tx
          .update(vehicles)
          .set({ ...changes, status: 'pending', reason: null })
          .where(eq(vehicles.id, id))
          .returning();
        if (documents) {
          await tx.delete(vehicleDocuments).where(eq(vehicleDocuments.vehicleId, id));
          await tx.insert(vehicleDocuments).values(documents.map((d) => ({ ...d, vehicleId: id })));
        }
        return (await vehicleViews(tx, [row!]))[0]!;
      }),
    );
  }

  private async plateGuard<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (isDuplicate(error)) throw conflict('PLATE_TAKEN', 'This plate number is already registered');
      throw error;
    }
  }

  private async checkDocuments(ownerId: string, documents: VehicleDocumentInput[]) {
    for (const type of ['registration', 'insurance', 'roadworthiness'] as const) {
      const doc = documents.find((d) => d.type === type);
      if (!doc) throw invalid('documents', `Add the ${type} document`);
      if (type !== 'registration' && (!doc.expiresOn || doc.expiresOn < lagosDate())) {
        throw invalid('documents', `The ${type} document needs an expiry date that has not passed`);
      }
    }
    const ids = Object.fromEntries(documents.map((d, i) => [`documents.${i}.fileId`, d.fileId]));
    await this.files.requireOwn(ownerId, ids, ['vehicle']);
  }
}
