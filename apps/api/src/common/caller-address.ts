import { createHash, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import type { NextFunction, Request, Response } from 'express';
import { config } from '../config.js';

const digest = (text: string) => createHash('sha256').update(text).digest();

/**
 * The console and the website call from their own servers, so everyone using them would share one address, and one
 * person could use up everybody's tries. A server that knows WEB_SERVER_KEY says whose call it is passing on. That
 * address then counts everywhere `req.ip` is read: rate limits, admin sign-ins and the audit log.
 */
export function callerAddress(req: Request, _res: Response, next: NextFunction) {
  const key = req.get('x-interride-server-key');
  const address = req.get('x-interride-client-ip');
  if (config.WEB_SERVER_KEY && key && address && isIP(address) && timingSafeEqual(digest(key), digest(config.WEB_SERVER_KEY))) {
    Object.defineProperty(req, 'ip', { value: address, configurable: true });
  }
  next();
}
