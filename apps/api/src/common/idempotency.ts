import { type CallHandler, type ExecutionContext, Injectable, type NestInterceptor } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import type { Request } from 'express';
import { from, lastValueFrom, type Observable } from 'rxjs';
import { Db } from '../db/db.js';
import { idempotencyKeys } from '../db/schema.js';
import type { UserRow } from './auth.js';
import { sha256 } from './crypto.js';
import { invalid, wrongState } from './errors.js';

/** `@UseInterceptors(Idempotent)`: a retry with the same Idempotency-Key gets the first reply again. */
@Injectable()
export class Idempotent implements NestInterceptor {
  constructor(private readonly db: Db) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest<Request & { user: UserRow }>();
    const key = req.header('idempotency-key');
    if (!key) return next.handle();
    if (key.length > 100) throw invalid('Idempotency-Key', 'At most 100 characters');
    return from(this.once(req.user.id, key, sha256(`${req.originalUrl} ${JSON.stringify(req.body ?? null)}`), next));
  }

  private async once(userId: string, key: string, requestHash: string, next: CallHandler) {
    const mine = and(eq(idempotencyKeys.userId, userId), eq(idempotencyKeys.key, key));
    const inserted = await this.db.orm
      .insert(idempotencyKeys)
      .values({ userId, key, requestHash })
      .onConflictDoNothing()
      .returning();
    if (!inserted.length) {
      const [first] = await this.db.orm.select().from(idempotencyKeys).where(mine);
      if (first && first.requestHash !== requestHash) {
        throw invalid('Idempotency-Key', 'This key was already used for a different request');
      }
      if (!first?.response) throw wrongState('The first request with this key is still running');
      return first.response;
    }
    try {
      const response = await lastValueFrom(next.handle());
      await this.db.orm.update(idempotencyKeys).set({ response }).where(mine);
      return response;
    } catch (error) {
      await this.db.orm.delete(idempotencyKeys).where(mine);
      throw error;
    }
  }
}
