import { Body, Controller, Get, HttpCode, Injectable, Logger, Param, Post, Req, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { and, eq, gt, lt } from 'drizzle-orm';
import type { Request } from 'express';
import { randomInt } from 'node:crypto';
import { z } from 'zod';
import type { LivenessCheck, LivenessReview, LivenessStep, StartLivenessRequest } from '../../contract/interride-api.js';
import { FilesService } from '../accounts/files.service.js';
import { CurrentUser, type UserRow } from '../common/auth.js';
import { fromWebServer } from '../common/caller-address.js';
import { ApiException, conflict, invalid, notFound, wrongState } from '../common/errors.js';
import { RateLimit } from '../common/rate-limit.js';
import { SettingsService } from '../common/settings.js';
import { ago, DAY, HOUR, inFuture, iso, lagosDate, MINUTE } from '../common/time.js';
import { shape, uuidParam, valid } from '../common/validation.js';
import { Db, type Queries, type Tx } from '../db/db.js';
import { customerKyc, driverProfiles, files, identityChecks, livenessChecks } from '../db/schema.js';
import { LivenessProvider, type LivenessResult } from './liveness.provider.js';

type LivenessRow = typeof livenessChecks.$inferSelect;

const MOVEMENTS: LivenessStep[] = ['turn_left', 'turn_right', 'blink', 'smile', 'nod'];
const MOVEMENTS_ASKED = 3;
const TIME_TO_SEND = 5 * MINUTE;
const TRIES_A_DAY = 5;
const SELFIE_VALID = 7 * DAY;
/** Photos of a face are sensitive personal data, so they go once a review has had time to use them. */
const KEEP_PHOTOS = 30 * DAY;
const PHOTO_BYTES = 3 * 1024 * 1024;

/** Random, so that a recording made beforehand does not fit. The first photo becomes the selfie. */
function chooseSteps(): LivenessStep[] {
  const left = [...MOVEMENTS];
  return ['look_straight', ...Array.from({ length: MOVEMENTS_ASKED }, () => left.splice(randomInt(left.length), 1)[0]!)];
}

@Injectable()
export class LivenessService {
  private readonly log = new Logger('Liveness');

  constructor(
    private readonly db: Db,
    private readonly provider: LivenessProvider,
    private readonly files: FilesService,
    private readonly settings: SettingsService,
  ) {}

  private failures = (q: Queries, userId: string, since: Date) =>
    q.$count(livenessChecks, and(eq(livenessChecks.userId, userId), eq(livenessChecks.status, 'failed'), gt(livenessChecks.createdAt, since)));

  private async view(row: LivenessRow): Promise<LivenessCheck> {
    const late = row.status === 'waiting' && row.expiresAt < new Date();
    return {
      id: row.id,
      status: late ? 'expired' : row.status,
      steps: row.steps,
      expiresAt: iso(row.expiresAt),
      failure: row.failure,
      selfieFileId: row.selfieFileId,
      triesLeft: Math.max(0, TRIES_A_DAY - (await this.failures(this.db.orm, row.userId, ago(DAY)))),
      test: row.provider === 'test',
    };
  }

  private async find(userId: string, id: string): Promise<LivenessRow> {
    const [row] = await this.db.orm.select().from(livenessChecks).where(and(eq(livenessChecks.id, id), eq(livenessChecks.userId, userId)));
    if (!row) throw notFound('Liveness check');
    return row;
  }

  async start(user: UserRow, source: LivenessReview['source'] = 'app'): Promise<LivenessCheck> {
    if (source === 'web' && (await this.settings.get()).webLiveness === 'nobody') throw this.onlyInApp();
    if ((await this.failures(this.db.orm, user.id, ago(DAY))) >= TRIES_A_DAY) {
      throw new ApiException(429, 'LIVENESS_LIMIT', 'Too many tries today. Please try again tomorrow, or contact support.');
    }
    const row = await this.db.tx(async (tx) => {
      // One at a time, or a person could collect many challenges and choose the easiest.
      await tx
        .update(livenessChecks)
        .set({ status: 'expired' })
        .where(and(eq(livenessChecks.userId, user.id), eq(livenessChecks.status, 'waiting')));
      const [added] = await tx
        .insert(livenessChecks)
        .values({
          userId: user.id,
          steps: chooseSteps(),
          status: 'waiting',
          source,
          provider: this.provider.name,
          consentAt: new Date(),
          expiresAt: inFuture(TIME_TO_SEND),
        })
        .returning();
      return added!;
    });
    return this.view(row);
  }

  async one(userId: string, id: string) {
    return this.view(await this.find(userId, id));
  }

  async submit(user: UserRow, id: string, images: Buffer[]): Promise<LivenessCheck> {
    const row = await this.find(user.id, id);
    if (['checking', 'passed', 'failed', 'unavailable'].includes(row.status)) return this.view(row);
    if (images.length !== row.steps.length) throw invalid('photos', `Send ${row.steps.length} photos, one for each step`);
    for (const image of images) this.files.requirePhoto(image);
    const [claimed] = await this.db.orm
      .update(livenessChecks)
      .set({ status: 'checking' })
      .where(and(eq(livenessChecks.id, id), eq(livenessChecks.status, 'waiting'), gt(livenessChecks.expiresAt, new Date())))
      .returning();
    if (!claimed) {
      const now = await this.find(user.id, id);
      if (now.status === 'waiting' || now.status === 'expired') throw wrongState('The time to send the photos is over. Please start again.');
      return this.view(now);
    }
    const photos = row.steps.map((step, i) => ({ step, image: images[i]! }));
    const result = await this.ask(photos, user.phone);
    const saved: LivenessRow['photos'] = [];
    for (const { step, image } of photos) saved.push({ step, fileId: (await this.files.save(user.id, 'liveness', image)).id });
    const selfie = result.status === 'failed' ? null : await this.files.save(user.id, 'selfie', images[0]!);
    const [done] = await this.db.orm
      .update(livenessChecks)
      .set({
        status: result.status,
        failure: result.failure,
        doubts: result.doubts,
        measured: result.measured,
        providerReference: result.reference,
        photos: saved,
        selfieFileId: selfie?.id,
        finishedAt: new Date(),
      })
      .where(eq(livenessChecks.id, id))
      .returning();
    return this.view(done!);
  }

  private async ask(photos: Parameters<LivenessProvider['check']>[0], phone: string): Promise<LivenessResult> {
    try {
      return await this.provider.check(photos, phone);
    } catch (error) {
      this.log.warn(`${this.provider.name} did not answer a liveness check: ${(error as Error).message}`);
      return { status: 'unavailable', failure: null, reference: null };
    }
  }

  private onlyInApp = () => conflict('LIVENESS_REQUIRED', 'Please take your selfie with the face check in the Ride2Geda app');

  /** The check a selfie came from. Throws when the settings ask for one and there is none that counts. */
  async ofSelfie(userId: string, selfieFileId: string, as: 'customer' | 'driver'): Promise<LivenessRow | null> {
    const [row] = await this.db.orm
      .select()
      .from(livenessChecks)
      .where(and(eq(livenessChecks.userId, userId), eq(livenessChecks.selfieFileId, selfieFileId), gt(livenessChecks.createdAt, ago(SELFIE_VALID))));
    const { livenessRequired, webLiveness } = await this.settings.get();
    const counts = row && (row.source === 'app' || webLiveness === 'everyone' || (webLiveness === 'passengers' && as === 'customer'));
    if (livenessRequired && !counts) throw this.onlyInApp();
    return row ?? null;
  }

  onApplicationShutdown() {
    return this.provider.close();
  }

  /** Puts the result on the case, with the time of the submission it belongs to. */
  async record(tx: Tx, subjectType: 'customer' | 'driver', check: LivenessRow | null, submittedAt: Date) {
    if (!check) return;
    await tx.insert(identityChecks).values({
      subjectType,
      subjectId: check.userId,
      type: 'liveness',
      status: check.status === 'passed' ? 'passed' : 'unavailable',
      provider: check.provider,
      providerReference: check.providerReference,
      comparisons: [],
      createdAt: submittedAt,
    });
  }

  async review(userId: string, selfieFileId: string): Promise<LivenessReview | null> {
    const q = this.db.orm;
    const [row] = await q
      .select()
      .from(livenessChecks)
      .where(and(eq(livenessChecks.userId, userId), eq(livenessChecks.selfieFileId, selfieFileId)));
    if (!row) return null;
    return {
      id: row.id,
      status: row.status === 'passed' ? 'passed' : 'unavailable',
      doubts: row.doubts,
      source: row.source,
      provider: row.provider,
      providerReference: row.providerReference,
      takenAt: iso(row.finishedAt!),
      consentAt: iso(row.consentAt),
      photos: row.photos,
      photosDeletedOn: lagosDate(new Date(row.createdAt.getTime() + KEEP_PHOTOS)),
      failedTries: await this.failures(q, userId, ago(30 * DAY)),
    };
  }

  /** Deletes old photos, and selfies nobody submitted. What was decided stays on the record. */
  async cleanUp(batch: number) {
    const q = this.db.orm;
    // The server stopped while the provider was looking, so nobody will ever finish these.
    await q
      .update(livenessChecks)
      .set({ status: 'expired' })
      .where(and(eq(livenessChecks.status, 'checking'), lt(livenessChecks.createdAt, ago(HOUR))));
    const old = await q
      .select()
      .from(livenessChecks)
      .where(and(lt(livenessChecks.createdAt, ago(KEEP_PHOTOS)), eq(livenessChecks.photosDeleted, false)))
      .limit(batch);
    for (const row of old) {
      const used = row.selfieFileId
        ? (await q.$count(customerKyc, eq(customerKyc.selfieFileId, row.selfieFileId))) +
          (await q.$count(driverProfiles, eq(driverProfiles.selfieFileId, row.selfieFileId)))
        : 0;
      await q
        .update(livenessChecks)
        .set({
          photosDeleted: true,
          photos: row.photos.map(({ step }) => ({ step, fileId: null })),
          ...(!used && { selfieFileId: null }),
        })
        .where(eq(livenessChecks.id, row.id));
      await this.files.remove([...row.photos.flatMap((p) => p.fileId ?? []), ...(!used && row.selfieFileId ? [row.selfieFileId] : [])]);
    }
    // Saved just before the server stopped, so no check knows about them.
    const strays = await q
      .select({ id: files.id })
      .from(files)
      .where(and(eq(files.purpose, 'liveness'), lt(files.createdAt, ago(KEEP_PHOTOS + DAY))))
      .limit(batch);
    await this.files.remove(strays.map((f) => f.id));
  }
}

const start = shape<StartLivenessRequest>()(z.object({ faceCheckConsent: z.literal(true, 'Please agree to the face check') }));

@Controller('liveness-checks')
export class LivenessController {
  constructor(private readonly liveness: LivenessService) {}

  @Post()
  @RateLimit(10)
  start(@CurrentUser() user: UserRow, @Req() req: Request, @Body(valid(start)) _agreed: StartLivenessRequest) {
    return this.liveness.start(user, fromWebServer(req) ? 'web' : 'app');
  }

  @Get(':id')
  one(@CurrentUser() user: UserRow, @Param('id', uuidParam) id: string) {
    return this.liveness.one(user.id, id);
  }

  @Post(':id/photos')
  @HttpCode(200)
  @RateLimit(10)
  @UseInterceptors(FilesInterceptor('photos', 1 + MOVEMENTS.length, { limits: { fileSize: PHOTO_BYTES } }))
  submit(@CurrentUser() user: UserRow, @Param('id', uuidParam) id: string, @UploadedFiles() photos: Express.Multer.File[] = []) {
    return this.liveness.submit(user, id, photos.map((p) => p.buffer));
  }
}
