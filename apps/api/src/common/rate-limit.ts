import { type CanActivate, type ExecutionContext, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { config } from '../config.js';
import { isPublic, tokenOwner } from './auth.js';
import { ApiException } from './errors.js';
import { MINUTE } from './time.js';

const LIMIT = 'rate-limit';
/** Calls a minute, per caller, on one route. Every route without it allows 300. */
export const RateLimit = (perMinute: number) => SetMetadata(LIMIT, perMinute);

/**
 * Counts signed-in callers by who they are, and public routes (sign-in above all) by address.
 * Counts in memory, so with several API servers each one counts for itself.
 */
@Injectable()
export class RateLimitGuard implements CanActivate {
  private readonly counts = new Map<string, number>();
  private window = 0;

  constructor(private readonly reflector: Reflector) {}

  async canActivate(context: ExecutionContext) {
    if (context.getType() !== 'http' || !config.RATE_LIMITS_ENABLED) return true;
    const req = context.switchToHttp().getRequest<Request>();
    const limit = this.reflector.get<number | undefined>(LIMIT, context.getHandler()) ?? 300;
    const caller = (!isPublic(this.reflector, context) && (await tokenOwner(req))) || req.ip;
    const window = Math.floor(Date.now() / MINUTE);
    if (window !== this.window) {
      this.window = window;
      this.counts.clear();
    }
    const key = `${caller} ${context.getClass().name}.${context.getHandler().name}`;
    const count = (this.counts.get(key) ?? 0) + 1;
    this.counts.set(key, count);
    if (count > limit) throw new ApiException(429, 'RATE_LIMITED', 'Too many tries. Please wait a minute.');
    return true;
  }
}
