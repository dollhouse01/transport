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
        {state.done && !pending && (state.message ?? saved) && <p className="form-saved" role="status">{state.message ?? saved}</p>}
      </div>
    </form>
  );
}

/** A button that asks for confirmation, and a reason where one is needed, before it acts. */
export function ConfirmAction({ action, values, button, tone = "plain", title, body, confirm, reason, optional, formId, children }: {
  action: Action;
  values: Hidden;
  button: string;
  tone?: "primary" | "danger" | "plain";
  title: string;
  body: string;
  confirm: string;
  /** Label of the reason box; leave out when no reason is needed. */
  reason?: string;
  /** The reason may be left empty. */
  optional?: boolean;
  /** Lets fields elsewhere on the page, such as ticked rows, belong to this form. */
  formId?: string;
  /** Extra fields shown above the reason. */
  children?: ReactNode;
}) {
  const [state, run, pending] = useActionState(action, {});
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    // Something still to be read keeps the dialog open.
    if (!state.done || state.message) return;
    dialog.current?.close();
    // Opening it again must not offer to send the same thing twice.
    dialog.current?.querySelector("form")?.reset();
  }, [state]);
  return (
    <>
      <button type="button" className={`button ${tone}`} onClick={() => dialog.current?.showModal()}>{button}</button>
      <dialog ref={dialog} aria-labelledby={`${id}-title`}>
        <form
          id={formId}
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
              <textarea name="reason" rows={3} required={!optional} maxLength={500} />
            </label>
          )}
          {state.error && <p className="form-error" role="alert">{state.error}</p>}
          {state.done && state.message && <p className="form-saved" role="status">{state.message}</p>}
          <div className="dialog-foot">
            <button type="button" className="button plain" onClick={() => dialog.current?.close()}>{state.done && state.message ? "Close" : "Go back"}</button>
            {!(state.done && state.message) && <button className={`button ${tone === "danger" ? "danger" : "primary"}`} disabled={pending}>{pending ? "Working…" : confirm}</button>}
          </div>
        </form>
      </dialog>
    </>
  );
}

