import { ilike, or, type SQL, type SQLWrapper } from 'drizzle-orm';
import type { AdminPerson } from '../../contract/interride-api.js';
import { type Paging, pageQuery, text } from '../common/validation.js';
import type { users } from '../db/schema.js';

export const listQuery = pageQuery.extend({ q: text(100).optional(), status: text(40).optional() });
export type ListQuery = Paging & { q?: string; status?: string };

export const pagingOf = ({ page, pageSize }: Paging): Paging => ({ page, pageSize });

/** Any of the columns contains the text. */
export const matches = (q: string | undefined, ...columns: SQLWrapper[]): SQL | undefined =>
  q ? or(...columns.map((c) => ilike(c as never, `%${q.replace(/[%_\\]/g, '\\$&')}%`))) : undefined;

export const person = (u: typeof users.$inferSelect): AdminPerson => ({ id: u.id, legalName: u.legalName, phone: u.phone });
