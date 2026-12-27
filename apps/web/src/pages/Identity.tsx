import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { CustomerKyc, IdentityType } from '@/api/contract';
import { dateTimeLabel, watDate } from '@/lib/format';
import { IDENTITY_TYPES, identityNumberError } from '@/lib/identity';
import { verificationLook } from '@/lib/status';
import { api, live, useMe } from '@/state/session';
import { useAction } from '@/state/useAction';
import { Button, Card, Chip, Field, Line, Loaded, Notice, Problem, Select, Tick, useTitle } from '@/ui/kit';
import { DemoControl, FileField, UnlessLiveSelfie } from '@/ui/parts';

/** A passenger's identity check. A driver's is part of their driver details. */
export function IdentityPage() {
  useTitle('Identity check');
  const me = useMe();
  const kyc = useQuery({ queryKey: ['kyc'], queryFn: api.kyc, ...live(60000) });
  const both = { data: me.data && kyc.data && { m: me.data, k: kyc.data }, error: me.error ?? kyc.error, refetch: () => { void me.refetch(); void kyc.refetch(); } };
  return (
    <div className="in band narrow stack"><h1>Identity check</h1><Loaded q={both}>{({ m, k }) => {
      if (m.driverStatus === 'approved') return <Notice title="Your identity is confirmed">We checked it when you became a driver.</Notice>;
      const open = ['not_submitted', 'needs_update', 'rejected', 'expired'].includes(k.status);
      return (
        <Card><div className="headrow"><h2>{m.legalName}</h2><Chip {...verificationLook[k.status]} /></div>
          {k.reason ? <Notice tone="bad" title="What our team said">{k.reason}</Notice> : null}
          {open ? <UnlessLiveSelfie><Form name={m.legalName} kyc={k} /></UnlessLiveSelfie> : <div className="lines">
            {k.identityNumberMasked ? <Line label={IDENTITY_TYPES.find((t) => t.value === k.identityType)?.label ?? 'ID'} value={k.identityNumberMasked} /> : null}
            {k.submittedAt ? <Line label="Sent" value={dateTimeLabel(k.submittedAt)} /> : null}</div>}
          {k.status === 'pending' ? <><p>We’re checking your details. You’ll get a notification.</p><DemoControl title="Approve my identity" hint="On the live site, InterRide’s team reviews it." run={(d) => d.demoApproveKyc()} /></> : null}</Card>
      );
    }}</Loaded></div>
  );
}

function Form({ name, kyc }: { name: string; kyc: CustomerKyc }) {
  const [f, setF] = useState({ dob: '', idType: 'nin' as IdentityType, idNumber: '', address: kyc.address ?? '' });
  const [files, setFiles] = useState<{ id?: string; selfie?: string }>({});
  const [agreed, setAgreed] = useState(false);
  const [tried, setTried] = useState(false);
  const errors = {
    dob: !f.dob ? 'Enter your date of birth.' : f.dob >= watDate() ? 'Check the year.' : null,
    idNumber: identityNumberError(f.idType, f.idNumber),
    address: f.address.trim().length >= 5 ? null : 'Enter your home address.',
    files: files.id && files.selfie ? null : 'Add both photos.',
    agreed: agreed ? null : 'We need your agreement to do this check.',
  };
  const show = (k: keyof typeof errors) => (tried ? errors[k] : null);
  const send = useAction(() => api.submitKyc({
    dateOfBirth: f.dob, identityType: f.idType, identityNumber: f.idNumber.trim(), identityFileId: files.id!, selfieFileId: files.selfie!, address: f.address.trim(), identityCheckConsent: true,
  }));
  return (
    <form className="stack" noValidate onSubmit={(e) => { e.preventDefault(); setTried(true); if (Object.values(errors).every((x) => !x)) send.mutate(); }}>
      <p>Knowing who is in the car keeps every ride safe. The name on your ID must match <b>{name}</b>.</p>
      <div className="pair"><Field label="Date of birth" type="date" max={watDate()} value={f.dob} onChange={(e) => setF({ ...f, dob: e.target.value })} error={show('dob')} />
        <Select label="ID type" value={f.idType} onChange={(e) => setF({ ...f, idType: e.target.value as IdentityType })} options={IDENTITY_TYPES} /></div>
      <Field label="ID number" autoComplete="off" value={f.idNumber} onChange={(e) => setF({ ...f, idNumber: e.target.value })} error={show('idNumber')} />
      <Field label="Home address" autoComplete="street-address" maxLength={300} value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} error={show('address')} />
      <FileField label="Photo of your ID" purpose="identity" value={files.id} onChange={(id) => setFiles((p) => ({ ...p, id }))} error={tried} />
      <FileField label="Selfie" purpose="selfie" hint="Your face, in good light, without a cap or sunglasses" value={files.selfie} onChange={(selfie) => setFiles((p) => ({ ...p, selfie }))} error={tried} />
      {show('files') ? <p className="err">{errors.files}</p> : null}
      <Tick checked={agreed} onChange={setAgreed} error={show('agreed')}>I agree to InterRide checking these details with the authority that issued my ID.</Tick>
      <p className="muted">Only InterRide’s reviewers see these. Drivers never see your documents.</p>
      <Problem of={send.error} /><Button type="submit" busy={send.isPending}>Send for review</Button>
    </form>
  );
}
