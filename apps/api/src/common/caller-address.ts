import { createHash, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import type { NextFunction, Request, Response } from 'express';
import { config } from '../config.js';

const digest = (text: string) => createHash('sha256').update(text).digest();

/** Did one of our own web servers pass this call on? */
function fromWebServer(req: Request): boolean {
  const key = req.get('x-interride-server-key');
  return Boolean(config.WEB_SERVER_KEY && key && timingSafeEqual(digest(key), digest(config.WEB_SERVER_KEY)));
}

/**
 * Browsers always say where a page that sends something comes from, and the page cannot stop them; the app never does. A
 * person with a program of their own can leave it out, so "not a browser" is a hint and no proof.
 */
export const fromBrowser = (req: Request) => Boolean(req.get('origin') ?? req.get('sec-fetch-site')) || fromWebServer(req);

/**
 * The console and the website call from their own servers, so everyone using them would share one address, and one
 * person could use up everybody's tries. A server that knows WEB_SERVER_KEY says whose call it is passing on. That
 * address then counts everywhere `req.ip` is read: rate limits, admin sign-ins and the audit log.
 */
export function callerAddress(req: Request, _res: Response, next: NextFunction) {
  const address = req.get('x-interride-client-ip');
  if (address && isIP(address) && fromWebServer(req)) {
    Object.defineProperty(req, 'ip', { value: address, configurable: true });
  }
  next();
}
