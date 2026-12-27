import { Injectable, type PipeTransform } from '@nestjs/common';
import { z } from 'zod';
import type { PageQuery } from '../../contract/interride-api.js';
import { ApiException } from './errors.js';

@Injectable()
class ZodPipe implements PipeTransform {
  constructor(private readonly schema: z.ZodType) {}

  transform(value: unknown) {
    const result = this.schema.safeParse(value ?? {});
    if (result.success) return result.data;
    const fields: Record<string, string> = {};
    for (const issue of result.error.issues) fields[issue.path.join('.') || 'body'] ??= issue.message;
    const [field, message] = Object.entries(fields)[0]!;
    throw new ApiException(400, 'VALIDATION_FAILED', `${field}: ${message}`, fields);
  }
}

/** `@Body(valid(schema))` */
export const valid = (schema: z.ZodType) => new ZodPipe(schema);

/** Makes the compiler check that a schema produces the contract's type. */
export const shape =
  <T>() =>
  <S extends z.ZodType<T>>(schema: S) =>
    schema;

export const uuid = z.uuid();
export const uuidParam = valid(uuid);
export const text = (max: number, min = 1) => z.string().trim().min(min, min === 1 ? 'Required' : undefined).max(max);
export const isoDate = z.iso.date();
export const isoDateTime = z.iso.datetime({ offset: true });
export const queryFlag = z.enum(['true', 'false']).transform((v) => v === 'true');

/** Fares are whole naira. */
export const nairaAmount = z
  .number()
  .int()
  .positive()
  .max(100_000_000_00)
  .refine((v) => v % 100 === 0, 'Must be a whole naira amount');

export const phone = z.string().transform((value, ctx) => {
  const digits = value.replace(/[\s()-]/g, '').replace(/^\+/, '');
  const local = digits.replace(/^234/, '').replace(/^0/, '');
  if (!/^[789]\d{9}$/.test(local)) {
    ctx.addIssue({ code: 'custom', message: 'Enter a Nigerian mobile number' });
    return z.NEVER;
  }
  return `+234${local}`;
});

export const email = z.email().max(200).transform((v) => v.toLowerCase());

export const pageQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export type Paging = Required<PageQuery>;
export const limitOf = (p: Paging) => ({ limit: p.pageSize, offset: (p.page - 1) * p.pageSize });

export const reasonBody = z.object({ reason: text(500, 3) });
