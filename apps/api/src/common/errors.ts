import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import type { Response } from 'express';
import type { ApiError, ErrorCode } from '../../contract/interride-api.js';

export class ApiException extends HttpException {
  constructor(status: number, code: ErrorCode, message: string, fields?: Record<string, string>) {
    super({ error: { code, message, ...(fields && { fields }) } } satisfies ApiError, status);
  }
}

export const notFound = (what: string) => new ApiException(404, 'NOT_FOUND', `${what} not found`);
export const forbidden = (message = 'You are not allowed to do this') => new ApiException(403, 'FORBIDDEN', message);
export const conflict = (code: ErrorCode, message: string) => new ApiException(409, code, message);
export const wrongState = (message: string) => conflict('INVALID_STATE', message);
export const invalid = (field: string, message: string) =>
  new ApiException(400, 'VALIDATION_FAILED', message, { [field]: message });

/** Postgres unique_violation, on the named constraint when given. */
export function isDuplicate(error: unknown, constraint?: string): boolean {
  const pgError = (error as { cause?: unknown })?.cause ?? error;
  const { code, constraint: name } = pgError as { code?: string; constraint?: string };
  return code === '23505' && (!constraint || name === constraint);
}

const CODE_BY_STATUS: Record<number, ErrorCode> = {
  400: 'VALIDATION_FAILED',
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  413: 'VALIDATION_FAILED',
  429: 'RATE_LIMITED',
};

@Catch()
export class ErrorFilter implements ExceptionFilter {
  private readonly log = new Logger('Errors');

  catch(error: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    if (res.headersSent) return res.end();
    if (error instanceof ApiException) return res.status(error.getStatus()).json(error.getResponse());
    // Errors from Nest and from Express body parsing carry their own status.
    const status = error instanceof HttpException ? error.getStatus() : ((error as { status?: number })?.status ?? 500);
    const code = CODE_BY_STATUS[status];
    if (code) {
      return res.status(status).json({ error: { code, message: (error as Error).message } } satisfies ApiError);
    }
    this.log.error(error instanceof Error ? (error.stack ?? error.message) : String(error), (error as { cause?: Error })?.cause?.message);
    return res
      .status(500)
      .json({ error: { code: 'INTERNAL', message: 'Something went wrong. Please try again.' } } satisfies ApiError);
  }
}
