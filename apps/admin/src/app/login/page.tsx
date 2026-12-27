import type { Metadata } from "next";
import { signIn } from "@/app/actions";
import { ActionForm } from "@/components/forms";
import { demoAdmins } from "@/lib/api/demo/seed";
import { ROLE_LABELS } from "@/lib/permissions";
import { dataSource } from "@/lib/session";
import { readParam, type SearchParams } from "@/lib/query";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: SearchParams }) {
  const expired = await readParam(searchParams, "expired");
  const { kind } = dataSource();
  return (
    <main className="login">
      <div>
        <p className="brand"><img src="/icon.svg" alt="" />InterRide console</p>
        {expired && <p className="notice" role="status">Your sign-in has ended. Sign in again to continue.</p>}
        <section className="card">
          <h1>Sign in</h1>
          {kind === "none" && <p className="intro">This console is not connected yet. Set INTERRIDE_API_URL on the server to the address of the InterRide API.</p>}
          {kind === "demo" && (
            <>
              <p className="intro">Sample data, no password needed. Pick a role to see what it can do.</p>
              <ActionForm action={signIn} submit="Open the console">
                <label className="field">
                  <span>Role</span>
                  <select name="admin">{demoAdmins().map((a) => <option key={a.id} value={a.id}>{ROLE_LABELS[a.role]}</option>)}</select>
                </label>
              </ActionForm>
            </>
          )}
          {kind === "api" && (
            <>
              <p className="intro">For InterRide staff. Passengers and drivers use the mobile app.</p>
              <ActionForm action={signIn} submit="Sign in">
                <label className="field"><span>Email</span><input name="email" type="email" autoComplete="username" required /></label>
                <label className="field"><span>Password</span><input name="password" type="password" autoComplete="current-password" required /></label>
              </ActionForm>
            </>
          )}
        </section>
      </div>
    </main>
  );
}
