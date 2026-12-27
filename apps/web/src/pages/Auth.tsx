import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router';
import type { OtpSentResponse } from '@/api/contract';
import { AppError } from '@/api/client';
import { safeNext } from '@/lib/links';
import { isEmail, normalisePhone } from '@/lib/validate';
import { api, demo, useConfig, useSession } from '@/state/session';
import { useAction } from '@/state/useAction';
import { Button, Field, Notice, Problem, useTimeLeft, useTitle } from '@/ui/kit';

const Frame = ({ title, sub, children }: { title: string; sub?: ReactNode; children: ReactNode }) => <div className="authpage"><div className="card stack"><h1>{title}</h1>{sub ? <p>{sub}</p> : null}{children}</div></div>;
const useNext = () => { const [q] = useSearchParams(); const next = safeNext(q.get('next')); return { next, tail: next === '/' ? '' : `?next=${encodeURIComponent(next)}` }; };
const phoneError = (v: string) => (normalisePhone(v) ? null : 'Enter a Nigerian mobile number, like 0803 123 4567.');
const passwordError = (v: string) => (v.length >= 8 ? null : 'Use at least 8 characters.');

export function Login() {
  useTitle('Log in');
  const { status, signIn } = useSession();
  const { next, tail } = useNext();
  const go = useNavigate();
  const [f, setF] = useState({ identifier: '', password: '' });
  const [tried, setTried] = useState(false);
  const login = useAction(() => api.login({ identifier: f.identifier.trim(), password: f.password }), signIn);
  const sample = useAction(() => demo!.demoSignIn(), signIn);
  const unverified = login.error instanceof AppError && login.error.code === 'PHONE_NOT_VERIFIED' && normalisePhone(f.identifier);
  const resend = useAction((phone: string) => api.resendOtp(phone), (sent) => void go(`/verify${tail}`, { state: sent }));
  if (status === 'signed-in') return <Navigate to={next} replace />;
  const submit = (e: FormEvent) => { e.preventDefault(); setTried(true); if (f.identifier.trim() && f.password) login.mutate(); };
  return (
    <Frame title="Log in">
      {demo ? <div className="demo"><p><b>Demo.</b> Look around with a made-up account that can ride and drive.</p><Button kind="gold" wide busy={sample.isPending} onClick={() => sample.mutate()}>Use the sample account</Button></div> : null}
      <form className="stack" onSubmit={submit} noValidate>
        <Field label="Phone number or email" autoComplete="username" value={f.identifier} onChange={(e) => setF({ ...f, identifier: e.target.value })} error={tried && !f.identifier.trim() ? 'Enter your phone number or email.' : null} />
        <Field label="Password" type="password" autoComplete="current-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} error={tried && !f.password ? 'Enter your password.' : null} />
        <Problem of={resend.error ?? login.error} />
        {unverified ? <Button kind="plain" wide busy={resend.isPending} onClick={() => resend.mutate(unverified)}>Send me a code to verify it</Button> : null}
        <Button type="submit" wide busy={login.isPending}>Log in</Button>
      </form>
      <p><Link to={`/reset${tail}`}>Forgot your password?</Link></p><p>New here? <Link to={`/signup${tail}`}>Sign up</Link></p>
    </Frame>
  );
}

export function SignUp() {
  useTitle('Sign up');
  const { status } = useSession();
  const { next, tail } = useNext();
  const go = useNavigate();
  const config = useConfig();
  const [f, setF] = useState({ legalName: '', phone: '', email: '', password: '', terms: false });
  const [tried, setTried] = useState(false);
  const errors = { legalName: f.legalName.trim().length >= 3 ? null : 'Enter your name as it is on your ID.', phone: phoneError(f.phone), email: !f.email.trim() || isEmail(f.email) ? null : 'Check the email address.', password: passwordError(f.password), terms: f.terms ? null : 'Agree to the terms to continue.' };
  const send = useAction(async () => {
    const { termsVersion } = config.data ?? (await api.config());
    return api.register({ legalName: f.legalName.trim(), phone: normalisePhone(f.phone)!, email: f.email.trim() || undefined, password: f.password, acceptedTermsVersion: termsVersion });
  }, (sent) => void go(`/verify${tail}`, { state: sent }));
  if (status === 'signed-in') return <Navigate to={next} replace />;
  const show = (k: keyof typeof errors) => (tried ? errors[k] : null);
  return (
    <Frame title="Create your account" sub="One account to ride and to drive.">
      <form className="stack" noValidate onSubmit={(e) => { e.preventDefault(); setTried(true); if (Object.values(errors).every((x) => !x)) send.mutate(); }}>
        <Field label="Full legal name" autoComplete="name" value={f.legalName} onChange={(e) => setF({ ...f, legalName: e.target.value })} error={show('legalName')} hint="Other people see only your first name and last initial." />
        <Field label="Mobile number" type="tel" autoComplete="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} error={show('phone')} hint="We’ll text you a code." />
        <Field label="Email (optional)" type="email" autoComplete="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} error={show('email')} />
        <Field label="Password" type="password" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} error={show('password')} hint="At least 8 characters" />
        <label className="tick"><input type="checkbox" checked={f.terms} onChange={(e) => setF({ ...f, terms: e.target.checked })} /><span>I agree to the <Link to="/legal" target={demo ? undefined : '_blank'}>terms and privacy policy</Link></span></label>{show('terms') ? <p className="err">{errors.terms}</p> : null}
        <Problem of={send.error} /><Button type="submit" wide busy={send.isPending}>Continue</Button>
      </form>
      <p>Already have an account? <Link to={`/login${tail}`}>Log in</Link></p>
    </Frame>
  );
}

function Resend({ sent, again, busy }: { sent: OtpSentResponse; again: () => void; busy: boolean }) {
  const wait = Math.ceil(useTimeLeft(sent.resendAfter) / 1000);
  return <Button kind="text" disabled={wait > 0} busy={busy} onClick={again}>{wait > 0 ? `Send a new code in ${wait} s` : 'Send a new code'}</Button>;
}
const CodeField = ({ value, onChange, error, sent }: { value: string; onChange: (v: string) => void; error: string | null; sent: OtpSentResponse }) => <Field label="6-digit code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} className="code" value={value} onChange={(e) => onChange(e.target.value.replace(/\D/g, ''))} error={error} hint={sent.devCode ? `Test code: ${sent.devCode}` : undefined} />;

export function Verify() {
  useTitle('Check your phone');
  const { status, signIn } = useSession();
  const { next, tail } = useNext();
  const [sent, setSent] = useState(useLocation().state as OtpSentResponse | null);
  const [code, setCode] = useState('');
  const [tried, setTried] = useState(false);
  const check = useAction(() => api.verifyOtp({ phone: sent!.phone, code }), signIn);
  const again = useAction(() => api.resendOtp(sent!.phone), setSent);
  if (status === 'signed-in') return <Navigate to={next} replace />;
  if (!sent) return <Navigate to={`/login${tail}`} replace />;
  return (
    <Frame title="Check your phone" sub={<>We sent a code to <b>{sent.phone}</b>.</>}>
      <form className="stack" noValidate onSubmit={(e) => { e.preventDefault(); setTried(true); if (code.length === 6) check.mutate(); }}>
        <CodeField value={code} onChange={setCode} sent={sent} error={tried && code.length !== 6 ? 'Enter all 6 digits.' : null} />
        <Problem of={check.error ?? again.error} /><Button type="submit" wide busy={check.isPending}>Verify</Button>
      </form>
      <Resend sent={sent} busy={again.isPending} again={() => again.mutate()} />
    </Frame>
  );
}

export function Reset() {
  useTitle('Reset your password');
  const { status, signIn } = useSession();
  const { next } = useNext();
  const [phone, setPhone] = useState('');
  const [sent, setSent] = useState<OtpSentResponse | null>(null);
  const [f, setF] = useState({ code: '', password: '' });
  const [tried, setTried] = useState(false);
  const ask = useAction(() => api.forgotPassword(normalisePhone(phone)!), (s) => { setSent(s); setTried(false); });
  const save = useAction(() => api.resetPassword({ phone: sent!.phone, code: f.code, newPassword: f.password }), signIn);
  if (status === 'signed-in') return <Navigate to={next} replace />;
  if (!sent) return (
    <Frame title="Reset your password" sub="Enter the number you signed up with, and we’ll text you a code.">
      <form className="stack" noValidate onSubmit={(e) => { e.preventDefault(); setTried(true); if (!phoneError(phone)) ask.mutate(); }}><Field label="Mobile number" type="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} error={tried ? phoneError(phone) : null} /><Problem of={ask.error} /><Button type="submit" wide busy={ask.isPending}>Send code</Button></form>
    </Frame>
  );
  return (
    <Frame title="Choose a new password">
      <Notice tone="plain">If {sent.phone} has an account, a code is on its way.</Notice>
      <form className="stack" noValidate onSubmit={(e) => { e.preventDefault(); setTried(true); if (f.code.length === 6 && !passwordError(f.password)) save.mutate(); }}>
        <CodeField value={f.code} onChange={(code) => setF({ ...f, code })} sent={sent} error={tried && f.code.length !== 6 ? 'Enter all 6 digits.' : null} />
        <Field label="New password" type="password" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} error={tried ? passwordError(f.password) : null} hint="You’ll be logged out on your other devices." />
        <Problem of={save.error ?? ask.error} /><Button type="submit" wide busy={save.isPending}>Save and log in</Button>
      </form>
      <Resend sent={sent} busy={ask.isPending} again={() => ask.mutate()} />
    </Frame>
  );
}
