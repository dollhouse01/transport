"use client";

import { startTransition, useActionState } from "react";
import { signIn } from "@/app/actions";

/** Email and password, then the second step for those who use it. What was typed stays in the form. */
export function SignInForm() {
  const [state, run, pending] = useActionState(signIn, {});
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        startTransition(() => run(data));
      }}
    >
      <label className="field"><span>Email</span><input name="email" type="email" autoComplete="username" required readOnly={state.needsCode} /></label>
      <label className="field"><span>Password</span><input name="password" type="password" autoComplete="current-password" required readOnly={state.needsCode} /></label>
      {state.needsCode && <label className="field"><span>Code from your authenticator app</span><input name="code" inputMode="numeric" autoComplete="one-time-code" required maxLength={7} autoFocus /></label>}
      <div className="form-foot">
        <button className="button primary" disabled={pending}>{pending ? "Working…" : "Sign in"}</button>
        {state.error && <p className="form-error" role="alert">{state.error}</p>}
      </div>
    </form>
  );
}
