import { Injectable, Logger } from '@nestjs/common';
import { and, desc, eq, inArray } from 'drizzle-orm';
import type { IdentityCheck, KycSubjectType, RunnableCheckType } from '../../contract/interride-api.js';
import { FilesService } from '../accounts/files.service.js';
import { decryptText } from '../common/crypto.js';
import { conflict, invalid, notFound } from '../common/errors.js';
import { SettingsService } from '../common/settings.js';
import { iso } from '../common/time.js';
import { byKey, fetchIn } from '../common/views.js';
import { Db, type Queries } from '../db/db.js';
import { admins, bankAccounts, companies, customerKyc, driverProfiles, identityChecks, users } from '../db/schema.js';
import { LivenessProvider } from './liveness.provider.js';
import { type IdentityResult, IdentityProvider, type IdentitySubject } from './provider.js';

type CheckRow = typeof identityChecks.$inferSelect;
interface Subject extends IdentitySubject {
  consentAt: Date | null;
  available: RunnableCheckType[];
  bankAccountName?: string;
  /** The ID the person sent. */
  document?: () => Promise<Buffer>;
}

const words = (name: string) => new Set(name.toUpperCase().normalize('NFD').replace(/[^A-Z\s]/g, '').split(/\s+/).filter((w) => w.length > 1));

/** Banks and people order names differently, and leave some out. */
export function compareNames(a: string, b: string): 'match' | 'partial' | 'mismatch' {
  const [x, y] = [words(a), words(b)];
  const shared = [...x].filter((w) => y.has(w)).length;
  if (shared >= 2 || (shared === 1 && Math.min(x.size, y.size) === 1)) return 'match';
  return shared ? 'partial' : 'mismatch';
}

@Injectable()
export class ChecksService {
  private readonly log = new Logger('IdentityChecks');

  constructor(
    private readonly db: Db,
    private readonly provider: IdentityProvider,
    private readonly faces: LivenessProvider,
    private readonly files: FilesService,
    private readonly settings: SettingsService,
  ) {}

  private fileLoader = (id: string) => async () => this.files.content(await this.files.find(id));

  private async subject(type: KycSubjectType, id: string): Promise<Subject> {
    const q = this.db.orm;
    if (type === 'company') {
      const [company] = await q.select().from(companies).where(eq(companies.id, id));
      if (!company) throw notFound('KYC case');
      return { name: company.name, phone: company.phone, rcNumber: company.rcNumber, consentAt: null, available: ['cac'] };
    }
    const [user] = await q.select().from(users).where(eq(users.id, id));
    const [customer] = type === 'customer' ? await q.select().from(customerKyc).where(eq(customerKyc.userId, id)) : [];
    const [driver] = type === 'driver' ? await q.select().from(driverProfiles).where(eq(driverProfiles.userId, id)) : [];
    const profile = driver ?? customer;
    if (!user || !profile) throw notFound('KYC case');
    const [account] = driver ? await q.select().from(bankAccounts).where(eq(bankAccounts.userId, id)) : [];
    return {
      name: user.legalName,
      phone: user.phone,
      dateOfBirth: profile.dateOfBirth,
      nin: profile.identityType === 'nin' ? decryptText(profile.identityNumberEncrypted) : undefined,
      licenceNumber: driver?.licenceNumber,
      selfie: this.fileLoader(profile.selfieFileId),
      document: this.fileLoader(profile.identityFileId),
      bankAccountName: account?.accountName,
      consentAt: profile.identityCheckConsentAt,
      available: [
        ...(profile.identityType === 'nin' ? (['nin', 'face_match'] as const) : []),
        'id_photo',
        ...(driver ? (['driving_licence'] as const) : []),
        ...(account ? (['bank_account'] as const) : []),
      ],
    };
  }

  async available(type: KycSubjectType, id: string) {
    return (await this.subject(type, id)).available;
  }

  /** `runBy` is null when it runs by itself. */
  async run(subjectType: KycSubjectType, subjectId: string, type: RunnableCheckType, runBy: string | null): Promise<CheckRow> {
    const subject = await this.subject(subjectType, subjectId);
    if (!subject.available.includes(type)) throw invalid('type', 'This check does not apply here');
    // A bank account's name is already ours, and a company's registration is public.
    if (!['bank_account', 'cac'].includes(type) && !subject.consentAt) {
      throw conflict('CONSENT_REQUIRED', 'This person has not agreed to identity checks. Ask them to submit their details again and tick the box.');
    }
    const [provider, result] = await this.answer(type, subject);
    const [row] = await this.db.orm
      .insert(identityChecks)
      .values({
        subjectType,
        subjectId,
        type,
        status: result.status,
        provider,
        providerReference: result.reference,
        comparisons: result.comparisons,
        runBy,
      })
      .returning();
    return row!;
  }

  private async answer(type: RunnableCheckType, subject: Subject): Promise<[provider: string, IdentityResult]> {
    if (type === 'bank_account') return ['bank', this.bankAccount(subject)];
    if (type === 'id_photo') {
      const { faces } = this;
      return [faces.name, await this.ask(faces.name, type, async () => faces.compare(await subject.selfie!(), await subject.document!()))];
    }
    return [this.provider.name, await this.ask(this.provider.name, type, () => this.provider.check(type, subject))];
  }

  private bankAccount(subject: Subject): IdentityResult {
    const result = compareNames(subject.name, subject.bankAccountName!);
    return { status: result === 'match' ? 'passed' : 'mismatch', reference: null, comparisons: [{ field: 'name', result }] };
  }

  private async ask(provider: string, type: RunnableCheckType, check: () => Promise<IdentityResult>): Promise<IdentityResult> {
    try {
      return await check();
    } catch (error) {
      // Only the message: the request around it holds the person's number.
      this.log.warn(`${provider} did not answer a ${type} check: ${(error as Error).message}`);
      return { status: 'unavailable', reference: null, comparisons: [] };
    }
  }

  /** After a submission. Never in the way of it: an admin can always run the check by hand. */
  async runAutomatically(subjectType: 'customer' | 'driver', subjectId: string) {
    const { available, consentAt } = await this.subject(subjectType, subjectId);
    if (!consentAt) return;
    await this.run(subjectType, subjectId, 'id_photo', null);
    // This one costs money.
    if (!available.includes('nin') || !(await this.settings.get()).autoNinCheck) return;
    const nin = await this.run(subjectType, subjectId, 'nin', null);
    // Whose NIN it is comes from the names. That the person holding the phone is them comes from the face.
    if (nin.status === 'passed') await this.run(subjectType, subjectId, 'face_match', null);
  }

  /** Newest first. */
  history(q: Queries, type: KycSubjectType, ids: string[]): Promise<CheckRow[]> {
    return fetchIn(ids, (list) =>
      q
        .select()
        .from(identityChecks)
        .where(and(eq(identityChecks.subjectType, type), inArray(identityChecks.subjectId, list)))
        .orderBy(desc(identityChecks.createdAt)),
    );
  }

  async views(rows: CheckRow[]): Promise<IdentityCheck[]> {
    const staff = byKey(
      await fetchIn(rows.flatMap((r) => r.runBy ?? []), (ids) => this.db.orm.select().from(admins).where(inArray(admins.id, ids))),
      'id',
    );
    return rows.map((r) => ({
      id: r.id,
      type: r.type,
      status: r.status,
      provider: r.provider,
      providerReference: r.providerReference,
      comparisons: r.comparisons,
      runBy: r.runBy ? (staff.get(r.runBy)?.name ?? 'Admin') : 'Automatic',
      createdAt: iso(r.createdAt),
    }));
  }
}
