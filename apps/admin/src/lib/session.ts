import "server-only";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import type { AdminApi } from "@/lib/api/contract";
import { demoAdmin, demoApi } from "@/lib/api/demo/api";
import { httpApi, me, SignedOut } from "@/lib/api/http";
import type { Admin } from "@/lib/api/interride-api";
import { callerHeaders } from "@/lib/caller";
import { can, type Permission } from "@/lib/permissions";

const COOKIE = "interride_admin";

/** The real API wins; sample data has to be asked for by name. */
export function dataSource(): { kind: "api"; url: string } | { kind: "demo" } | { kind: "none" } {
  const url = process.env.INTERRIDE_API_URL?.replace(/\/+$/, "");
  if (url) return { kind: "api", url };
  return process.env.INTERRIDE_DEMO === "true" ? { kind: "demo" } : { kind: "none" };
}

export interface Session {
  admin: Admin;
  api: AdminApi;
  demo: boolean;
  can: (permission: Permission) => boolean;
}

/** Who is signed in, asked of the API once per request, so a disabled administrator is out at once. */
export const requireSession = cache(async (): Promise<Session> => {
  const token = (await cookies()).get(COOKIE)?.value;
  const source = dataSource();
  if (!token || source.kind === "none") redirect("/login");
  let admin: Admin | undefined;
  let api: AdminApi;
  if (source.kind === "demo") {
    admin = demoAdmin(token);
    if (!admin) redirect("/login");
    api = demoApi(admin);
  } else {
    const caller = callerHeaders(await headers());
    try {
      admin = await me(source.url, token, caller);
    } catch (error) {
      if (error instanceof SignedOut) redirect("/login?expired=1");
      throw error;
    }
    api = httpApi(source.url, token, caller);
  }
  const { role } = admin;
  return { admin, api, demo: source.kind === "demo", can: (p) => can(role, p) };
});

export async function startSession(token: string, expires: Date) {
  (await cookies()).set(COOKIE, token, {
    httpOnly: true, sameSite: "strict", secure: process.env.NODE_ENV === "production", path: "/", expires,
  });
}

export async function endSession() {
  (await cookies()).delete(COOKIE);
}
