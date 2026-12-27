import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { Link, type LinkProps } from 'react-router';
import { AppError } from '@/api/client';
import { Icon, type IconName } from './Icon';

type Kind = 'main' | 'lime' | 'plain' | 'danger' | 'text';
export function Button({ kind = 'main', busy, icon, wide, children, className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: Kind; busy?: boolean; icon?: IconName; wide?: boolean }) {
  return (
    <button type="button" {...rest} disabled={rest.disabled || busy} aria-busy={busy} className={`btn ${kind} ${wide ? 'wide' : ''} ${className}`}>
      {icon ? <Icon name={icon} size={20} /> : null}{busy ? 'One moment…' : children}
    </button>
  );
}
export const ButtonLink = ({ kind = 'main', wide, className = '', ...rest }: LinkProps & { kind?: Kind; wide?: boolean }) => <Link {...rest} className={`btn ${kind} ${wide ? 'wide' : ''} ${className}`} />;

interface Labelled { label: string; error?: string | null; hint?: ReactNode }
function Wrap({ id, label, error, hint, children }: Labelled & { id: string; children: ReactNode }) {
  return (
    <div className={`field ${error ? 'bad' : ''}`}>
      <label htmlFor={id}>{label}</label>
      {children}
      {error ? <p className="err" id={`${id}-e`}>{error}</p> : hint ? <p className="hint" id={`${id}-e`}>{hint}</p> : null}
    </div>
  );
}
const about = (id: string, p: Labelled) => ({ id, 'aria-invalid': !!p.error || undefined, 'aria-describedby': p.error || p.hint ? `${id}-e` : undefined });

export function Field({ label, error, hint, ...rest }: Labelled & InputHTMLAttributes<HTMLInputElement>) {
  const own = useId();
  const id = rest.id ?? own;
  return <Wrap {...{ id, label, error, hint }}><input {...rest} {...about(id, { label, error, hint })} /></Wrap>;
}
export function Area({ label, error, hint, ...rest }: Labelled & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const id = useId();
  return <Wrap {...{ id, label, error, hint }}><textarea rows={4} {...rest} {...about(id, { label, error, hint })} /></Wrap>;
}
export function Select({ label, error, hint, options, ...rest }: Labelled & SelectHTMLAttributes<HTMLSelectElement> & { options: { value: string; label: string }[] }) {
  const id = useId();
  return (
    <Wrap {...{ id, label, error, hint }}>
      <span className="select"><select {...rest} {...about(id, { label, error, hint })}>{options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select><Icon name="down" size={16} /></span>
    </Wrap>
  );
}
export function Stepper({ label, value, min = 1, max, onChange }: { label: string; value: number; min?: number; max: number; onChange: (n: number) => void }) {
  return (
    <div className="stepper" role="group" aria-label={label}>
      <span>{label}</span>
      <button type="button" aria-label={`Fewer: ${label}`} disabled={value <= min} onClick={() => onChange(value - 1)}><Icon name="minus" size={18} /></button>
      <output aria-live="polite">{value}</output>
      <button type="button" aria-label={`More: ${label}`} disabled={value >= max} onClick={() => onChange(value + 1)}><Icon name="plus" size={18} /></button>
    </div>
  );
}

export const Tick = ({ checked, onChange, error, children }: { checked: boolean; onChange: (on: boolean) => void; error?: string | null; children: ReactNode }) => (
  <div><label className="tick"><input type="checkbox" checked={checked} aria-invalid={!!error || undefined} onChange={(e) => onChange(e.target.checked)} /><span>{children}</span></label>{error ? <p className="err">{error}</p> : null}</div>
);

export const Card = ({ children, className = '' }: { children: ReactNode; className?: string }) => <section className={`card ${className}`}>{children}</section>;
export const Chip = ({ label, tone = 'good' }: { label: string; tone?: string }) => <span className={`chip ${tone}`}>{label}</span>;
export const Line = ({ label, value, strong }: { label: string; value: ReactNode; strong?: boolean }) => <div className={`line ${strong ? 'strong' : ''}`}><span>{label}</span><span>{value}</span></div>;
export function Notice({ tone = 'good', title, children }: { tone?: 'good' | 'wait' | 'bad' | 'plain'; title?: string; children?: ReactNode }) {
  return <div className={`notice ${tone}`} role={tone === 'bad' ? 'alert' : undefined}>{title ? <strong>{title}</strong> : null}{children ? <div>{children}</div> : null}</div>;
}
export const problem = (e: unknown) => (e instanceof AppError ? e.message : 'Something went wrong. Please try again.');
export const Problem = ({ of: e }: { of: unknown }) => (e ? <Notice tone="bad">{problem(e)}{e instanceof AppError && e.code === 'KYC_REQUIRED' ? <> <Link to="/identity">Verify your identity</Link></> : null}</Notice> : null);

export const Loading = () => <div className="loading" role="status"><span className="spin" /><span className="sr">Loading</span></div>;
export const LoadFailed = ({ error, retry }: { error: unknown; retry: () => void }) => <Empty title="This didn't load" body={problem(error)}><Button kind="plain" onClick={retry}>Try again</Button></Empty>;
export const Empty = ({ title, body, children }: { title: string; body?: ReactNode; children?: ReactNode }) => <div className="empty"><h2>{title}</h2>{body ? <p>{body}</p> : null}{children ? <div className="row center">{children}</div> : null}</div>;

/** The three states every loaded page has, in one place. */
export function Loaded<T>({ q, children }: { q: { data?: T; error: unknown; refetch: () => unknown }; children: (data: T) => ReactNode }) {
  if (q.data !== undefined) return <>{children(q.data)}</>;
  return q.error ? <LoadFailed error={q.error} retry={() => void q.refetch()} /> : <Loading />;
}

/** `keepOpen`: a press beside it does not close it, because that would lose what the person is doing. */
export function Dialog({ open, title, onClose, keepOpen, children }: { open: boolean; title: string; onClose: () => void; keepOpen?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (open) ref.current?.showModal(); else ref.current?.close(); }, [open]);
  return (
    <dialog ref={ref} onClose={onClose} onClick={(e) => { if (e.target === ref.current && !keepOpen) onClose(); }} aria-label={title}>
      {open ? <div className="sheet"><header><h2>{title}</h2><button type="button" className="round" aria-label="Close" onClick={onClose}><Icon name="close" /></button></header>{children}</div> : null}
    </dialog>
  );
}

export function useTitle(title: string) {
  useEffect(() => { document.title = title.includes('Ride2Geda') ? title : `${title} | Ride2Geda`; }, [title]);
}

/** Milliseconds until an instant, counting down each second. Never below zero. */
export function useTimeLeft(until: string | null) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!until) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [until]);
  return until ? Math.max(0, Date.parse(until) - now) : 0;
}
