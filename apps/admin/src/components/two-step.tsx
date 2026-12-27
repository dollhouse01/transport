"use client";

import { startTransition, useActionState } from "react";
import { confirmTwoStep, startTwoStep, stopTwoStep } from "@/app/actions";
import { ActionForm } from "@/components/forms";

const CodeField = () => (
  <label className="field narrow"><span>Six-digit code</span><input name="code" inputMode="numeric" autoComplete="one-time-code" required pattern="[0-9 ]{6,7}" maxLength={7} /></label>
);

/** Turns the administrator's own second step on or off. */
export function TwoStep({ on }: { on: boolean }) {
  if (on) {
    return (
      <>
        <p className="lead">On. Signing in needs your password and a code from your authenticator app.</p>
        <ActionForm action={stopTwoStep} submit="Turn it off"><CodeField /></ActionForm>
      </>
    );
  }
  return <SetUp />;
}

/** Its own component, so an old key is forgotten once two-step sign-in is turned on. */
function SetUp() {
  const [{ setup, error }, begin, pending] = useActionState(startTwoStep, {});
  return (
    <>
      <p className="lead">Off. Turn it on so that a stolen password is not enough to open the console. You need an authenticator app on your phone, such as Google Authenticator.</p>
      {!setup && <button type="button" className="button primary" disabled={pending} onClick={() => startTransition(() => begin())}>{pending ? "Working…" : "Set it up"}</button>}
      {error && <p className="form-error" role="alert">{error}</p>}
      {setup && (
        <div className="two-step">
          <svg viewBox={`0 0 ${setup.qr.size} ${setup.qr.size}`} role="img" aria-label="QR code for your authenticator app"><rect width="100%" height="100%" fill="#fff" /><path d={setup.qr.path} fill="#000" /></svg>
          <div>
            <p className="lead">1. Scan this with the app, or type this key into it: <code>{setup.secret.replace(/(.{4})/g, "$1 ").trim()}</code></p>
            <p className="lead">2. Type the code the app shows.</p>
            <ActionForm action={confirmTwoStep} submit="Turn it on"><CodeField /></ActionForm>
          </div>
        </div>
      )}
    </>
  );
}
