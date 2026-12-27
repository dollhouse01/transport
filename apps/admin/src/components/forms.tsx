"use client";

import { startTransition, useActionState, useEffect, useId, useRef, type ReactNode } from "react";
import type { ActionState } from "@/app/actions";

type Action = (state: ActionState, form: FormData) => Promise<ActionState>;
type Hidden = Record<string, string>;

const HiddenFields = ({ values }: { values: Hidden }) =>
  Object.entries(values).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />);

/** A form in the page. It keeps what was typed when the action is refused. */
export function ActionForm({ action, values = {}, submit, saved, resetOnDone, className, children }: {
  action: Action;
  values?: Hidden;
  submit: string;
  saved?: string;
  resetOnDone?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const [state, run, pending] = useActionState(action, {});
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.done && resetOnDone) form.current?.reset();
  }, [state.done, resetOnDone]);
  return (
    <form
      ref={form}
      className={className}
      onSubmit={(event) => {
        // React clears a form after its action; submitting by hand keeps refused input.
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        startTransition(() => run(data));
      }}
    >
      <HiddenFields values={values} />
      {children}
      <div className="form-foot">
        <button className="button primary" disabled={pending}>{pending ? "Working…" : submit}</button>
        {state.error && <p className="form-error" role="alert">{state.error}</p>}
        {state.done && !pending && saved && <p className="form-saved" role="status">{saved}</p>}
      </div>
    </form>
  );
}

/** A button that asks for confirmation, and a reason where one is needed, before it acts. */
export function ConfirmAction({ action, values, button, tone = "plain", title, body, confirm, reason, children }: {
  action: Action;
  values: Hidden;
  button: string;
  tone?: "primary" | "danger" | "plain";
  title: string;
  body: string;
  confirm: string;
  /** Label of the reason box; leave out when no reason is needed. */
  reason?: string;
  /** Extra fields shown above the reason. */
  children?: ReactNode;
}) {
  const [state, run, pending] = useActionState(action, {});
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    if (state.done) dialog.current?.close();
  }, [state.done]);
  return (
    <>
      <button type="button" className={`button ${tone}`} onClick={() => dialog.current?.showModal()}>{button}</button>
      <dialog ref={dialog} aria-labelledby={`${id}-title`}>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            startTransition(() => run(data));
          }}
        >
          <h2 id={`${id}-title`}>{title}</h2>
          <p>{body}</p>
          <HiddenFields values={values} />
          {children}
          {reason && (
            <label className="field">
              <span>{reason}</span>
              <textarea name="reason" rows={3} required maxLength={500} />
            </label>
          )}
          {state.error && <p className="form-error" role="alert">{state.error}</p>}
          <div className="dialog-foot">
            <button type="button" className="button plain" onClick={() => dialog.current?.close()}>Go back</button>
            <button className={`button ${tone === "danger" ? "danger" : "primary"}`} disabled={pending}>{pending ? "Working…" : confirm}</button>
          </div>
        </form>
      </dialog>
    </>
  );
}

