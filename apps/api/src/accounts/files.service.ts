import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { and, eq, inArray, isNull, type SQL } from 'drizzle-orm';
import type { FilePurpose, FileRef } from '../../contract/interride-api.js';
import { decrypt, encrypt } from '../common/crypto.js';
import { invalid, notFound } from '../common/errors.js';
import { iso } from '../common/time.js';
import { config } from '../config.js';
import { Db } from '../db/db.js';
import { files } from '../db/schema.js';

export type FileRow = typeof files.$inferSelect;

/** Reads the type from the content; the name and header are only what the sender claims. */
function detectType(data: Buffer): string | null {
  if (data.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg';
  if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (data.subarray(0, 4).toString('latin1') === 'RIFF' && data.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  if (data.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  return null;
}

/**
 * Encrypted on disk. To use object storage instead (needed once there is more than one server),
 * replace the two calls that read and write `pathOf`.
 */
@Injectable()
export class FilesService {
  constructor(private readonly db: Db) {}

  private pathOf = (id: string) => join(config.UPLOAD_DIR, id);

  requirePhoto(data: Buffer) {
    if (!detectType(data)?.startsWith('image/')) throw invalid('file', 'Send a JPEG, PNG or WebP photo');
  }

  /** For good. Whatever pointed at them must be changed first. */
  async remove(ids: string[]) {
    if (!ids.length) return;
    await this.db.orm.delete(files).where(inArray(files.id, ids));
    for (const id of ids) await rm(this.pathOf(id), { force: true });
  }

  async save(ownerId: string | null, purpose: FilePurpose, data: Buffer): Promise<FileRef> {
    const mimeType = detectType(data);
    if (!mimeType) throw invalid('file', 'Upload a JPEG, PNG, WebP or PDF file');
    if (mimeType === 'application/pdf' && ['profile_photo', 'selfie'].includes(purpose)) {
      throw invalid('file', 'Upload a photo');
    }
    const id = randomUUID();
    await mkdir(config.UPLOAD_DIR, { recursive: true });
    await writeFile(this.pathOf(id), encrypt(data));
    const [row] = await this.db.orm.insert(files).values({ id, ownerId, purpose, mimeType, sizeBytes: data.length }).returning();
    return { id, purpose, mimeType, sizeBytes: data.length, createdAt: iso(row!.createdAt) };
  }

  async find(id: string): Promise<FileRow> {
    const [row] = await this.db.orm.select().from(files).where(eq(files.id, id));
    if (!row) throw notFound('File');
    return row;
  }

  async findFor(userId: string, id: string): Promise<FileRow> {
    const row = await this.find(id);
    if (row.ownerId !== userId && row.purpose !== 'profile_photo') throw notFound('File');
    return row;
  }

  async content(row: FileRow): Promise<Buffer> {
    return decrypt(await readFile(this.pathOf(row.id)));
  }

  /** Papers an admin uploaded. */
  async requireCompanyPapers(ids: Record<string, string>) {
    await this.require(ids, and(isNull(files.ownerId), eq(files.purpose, 'company')), 'Upload this file first, with POST /admin/files');
  }

  /** `ids` maps request fields to file ids, so the error names the field. */
  async requireOwn(ownerId: string, ids: Record<string, string>, purposes: FilePurpose[]) {
    await this.require(
      ids,
      and(eq(files.ownerId, ownerId), inArray(files.purpose, purposes)),
      `Upload this file first, with purpose ${purposes.join(' or ')}`,
    );
  }

  private async require(ids: Record<string, string>, where: SQL | undefined, message: string) {
    const wanted = Object.entries(ids);
    if (!wanted.length) return;
    const rows = await this.db.orm.select().from(files).where(and(where, inArray(files.id, Object.values(ids))));
    const found = new Set(rows.map((r) => r.id));
    for (const [field, id] of wanted) {
      if (!found.has(id)) throw invalid(field, message);
    }
  }
}
