/**
 * Tells the API whose call this is, so that sign-in limits, the audit log and the list of
 * sign-ins don't see this server for everyone. The address needs both settings:
 * WEB_SERVER_KEY, the same as in the API, and TRUST_PROXY, how many proxies stand in front.
 * Each proxy adds the address it was called from at the end of X-Forwarded-For. Anything
 * before those was written by the visitor, so it is not used.
 */
export function callerHeaders(visitor: Pick<Headers, "get">, env: Record<string, string | undefined> = process.env): Record<string, string> {
  const key = env.WEB_SERVER_KEY;
  const proxies = Number(env.TRUST_PROXY ?? 0);
  const chain = (visitor.get("x-forwarded-for") ?? "").split(",").map((a) => a.trim()).filter(Boolean);
  const address = Number.isInteger(proxies) && proxies > 0 ? chain[chain.length - proxies] : undefined;
  const device = visitor.get("user-agent");
  return {
    ...(device && { "user-agent": device }),
    ...(key && address && { "x-interride-server-key": key, "x-interride-client-ip": address }),
  };
}
