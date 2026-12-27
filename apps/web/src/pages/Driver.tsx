import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { IdentityType, Vehicle, VehicleDocumentInput, VehicleDocumentType } from '@/api/contract';
import { dateTimeLabel, naira, watDate } from '@/lib/format';
import { IDENTITY_TYPES, identityNumberError } from '@/lib/identity';
import { settlementLook, verificationLook } from '@/lib/status';
import { api, live, useMe } from '@/state/session';
import { useAction } from '@/state/useAction';
import { Button, ButtonLink, Card, Chip, Dialog, Field, Loaded, Notice, Problem, Select, Stepper, Tick, useTitle } from '@/ui/kit';
import { carLabel, DemoControl, FileField, UnlessLiveSelfie } from '@/ui/parts';

export const useVerification = (on = true) => useQuery({ queryKey: ['driver'], queryFn: api.driverVerification, enabled: on, ...live(30000) });
export const useVehicles = (on = true) => useQuery({ queryKey: ['vehicles'], queryFn: api.vehicles, enabled: on, ...live(30000) });

export function DriverPage() {
  useTitle('Driver details');
  const v = useVerification();
  const cars = useVehicles();
  const [car, setCar] = useState<Vehicle | 'new' | null>(null);
  const [again, setAgain] = useState(false);
  const waiting = v.data?.status === 'pending' || cars.data?.some((c) => c.status === 'pending');
  const ready = v.data?.status === 'approved' && cars.data?.some((c) => c.status === 'approved');
  return (
    <div className="in band narrow stack"><h1>Driver details</h1>
      {ready ? <Notice title="You’re ready to drive"><ButtonLink to="/publish">Offer a ride</ButtonLink></Notice> : null}
      <Loaded q={v}>{(x) => <Card><div className="headrow"><h2>Your ID and licence</h2><Chip {...verificationLook[x.status]} /></div>
        {x.reason ? <Notice tone="bad" title="What our team said">{x.reason}</Notice> : null}
        {x.status === 'pending' ? <p>We’re checking your documents. You’ll get a notification.</p> : null}
        {x.status === 'approved' ? <p>ID {x.identityNumberMasked}. Licence runs out on {x.licenceExpiresOn?.split('-').reverse().join('/')}.</p> : null}
        {['not_submitted', 'needs_update', 'rejected', 'expired'].includes(x.status) || again ? <UnlessLiveSelfie><VerifyForm done={() => setAgain(false)} /></UnlessLiveSelfie> : x.status === 'approved' ? <Button kind="text" onClick={() => setAgain(true)}>Send new documents</Button> : null}</Card>}</Loaded>
      <Loaded q={cars}>{(list) => <Card><div className="headrow"><h2>Your cars</h2><Button kind="plain" icon="plus" onClick={() => setCar('new')}>Add a car</Button></div>
        {list.length ? list.map((c) => <div key={c.id} className="carrow"><div><b>{carLabel(c)}</b><p className="muted">{c.plateNumber}, {c.colour}, {c.capacity} passenger seats</p>{c.reason ? <p className="err">{c.reason}</p> : null}</div><Chip {...verificationLook[c.status]} /><Button kind="text" onClick={() => setCar(c)}>Change</Button></div>) : <p>Add the car you’ll drive, with its papers.</p>}</Card>}</Loaded>
      {waiting ? <DemoControl title="Approve my documents" hint="On the live site, Ride2Geda’s team reviews them." run={(d) => d.demoApproveDriver()} /> : null}
      <Payouts />
      <Dialog open={!!car} onClose={() => setCar(null)} title={car === 'new' ? 'Add a car' : 'Change car details'}>{car ? <CarForm old={car === 'new' ? undefined : car} done={() => setCar(null)} /> : null}</Dialog>
    </div>
  );
}

function VerifyForm({ done }: { done: () => void }) {
  const me = useMe();
  const today = watDate();
  const adult = `${Number(today.slice(0, 4)) - 18}${today.slice(4)}`;
  const [f, setF] = useState({ dob: '', idType: 'nin' as IdentityType, idNumber: '', licence: '', expiry: '' });
  const [files, setFiles] = useState<{ id?: string; licence?: string; selfie?: string }>({});
  const [agreed, setAgreed] = useState(false);
  const [tried, setTried] = useState(false);
  const errors = {
    dob: !f.dob ? 'Enter your date of birth.' : f.dob > adult ? 'Drivers must be at least 18.' : null,
    idNumber: identityNumberError(f.idType, f.idNumber),
    licence: f.licence.trim().length >= 8 ? null : 'Enter the number on your driver’s licence.',
    expiry: !f.expiry ? 'Enter the expiry date.' : f.expiry <= today ? 'This licence has run out. Renew it first.' : null,
    files: files.id && files.licence && files.selfie ? null : 'Add all three photos.',
    agreed: agreed ? null : 'We need your agreement to do this check.',
  };
  const send = useAction(() => api.submitDriverVerification({ dateOfBirth: f.dob, identityType: f.idType, identityNumber: f.idNumber.trim(), identityFileId: files.id!, licenceNumber: f.licence.trim().toUpperCase(), licenceExpiresOn: f.expiry, licenceFileId: files.licence!, selfieFileId: files.selfie!, identityCheckConsent: true }), done);
  const show = (k: keyof typeof errors) => (tried ? errors[k] : null);
  return (
    <form className="stack" noValidate onSubmit={(e) => { e.preventDefault(); setTried(true); if (Object.values(errors).every((x) => !x)) send.mutate(); }}>
      <p>You’re applying as <b>{me.data?.legalName}</b>. The name must match your ID and licence.</p>
      <div className="pair"><Field label="Date of birth" type="date" max={adult} value={f.dob} onChange={(e) => setF({ ...f, dob: e.target.value })} error={show('dob')} />
        <Select label="ID type" value={f.idType} onChange={(e) => setF({ ...f, idType: e.target.value as IdentityType })} options={IDENTITY_TYPES} /></div>
      <Field label="ID number" value={f.idNumber} onChange={(e) => setF({ ...f, idNumber: e.target.value })} error={show('idNumber')} />
      <div className="pair"><Field label="Driver’s licence number" value={f.licence} onChange={(e) => setF({ ...f, licence: e.target.value })} error={show('licence')} /><Field label="Licence expiry date" type="date" min={today} value={f.expiry} onChange={(e) => setF({ ...f, expiry: e.target.value })} error={show('expiry')} /></div>
      <FileField label="Photo of your ID" purpose="identity" value={files.id} onChange={(id) => setFiles((p) => ({ ...p, id }))} error={tried} /><FileField label="Photo of your licence" purpose="licence" value={files.licence} onChange={(licence) => setFiles((p) => ({ ...p, licence }))} error={tried} />
      <FileField label="Selfie" purpose="selfie" hint="Your face, in good light, without a cap or sunglasses" value={files.selfie} onChange={(selfie) => setFiles((p) => ({ ...p, selfie }))} error={tried} />
      {show('files') ? <p className="err">{errors.files}</p> : null}
      <Tick checked={agreed} onChange={setAgreed} error={show('agreed')}>I agree to Ride2Geda checking these details with the authorities that issued them.</Tick>
      <p className="muted">Only Ride2Geda’s reviewers see these. Passengers see that you’re verified, not your documents.</p>
      <Problem of={send.error} /><Button type="submit" busy={send.isPending}>Send for review</Button>
    </form>
  );
}

const PAPERS: { type: VehicleDocumentType; label: string; expires?: boolean; optional?: boolean }[] = [
  { type: 'registration', label: 'Vehicle registration' }, { type: 'insurance', label: 'Insurance certificate', expires: true }, { type: 'roadworthiness', label: 'Roadworthiness certificate', expires: true },
  { type: 'ownership', label: 'Proof that you own or may use the car (optional)', optional: true }, { type: 'photo', label: 'Photo of the car with its plate (optional)', optional: true },
];
function CarForm({ old, done }: { old?: Vehicle; done: () => void }) {
  const today = watDate();
  const [f, setF] = useState({ make: old?.make ?? '', model: old?.model ?? '', year: old ? String(old.year) : '', colour: old?.colour ?? '', plate: old?.plateNumber ?? '' });
  const [capacity, setCapacity] = useState(old?.capacity ?? 3);
  const [papers, setPapers] = useState<Partial<Record<VehicleDocumentType, { fileId?: string; expires?: string }>>>(() => Object.fromEntries((old?.documents ?? []).map((d) => [d.type, { fileId: d.fileId, expires: d.expiresOn ?? undefined }])));
  const [tried, setTried] = useState(false);
  const put = (type: VehicleDocumentType, x: { fileId?: string; expires?: string }) => setPapers((p) => ({ ...p, [type]: { ...p[type], ...x } }));
  const errors = {
    make: f.make.trim() ? null : 'Enter the make.', model: f.model.trim() ? null : 'Enter the model.', colour: f.colour.trim() ? null : 'Enter the colour.',
    year: /^\d{4}$/.test(f.year) && Number(f.year) >= 1980 && Number(f.year) <= Number(today.slice(0, 4)) + 1 ? null : 'Enter a year.', plate: f.plate.replace(/[^a-z0-9]/gi, '').length >= 5 ? null : 'Enter the plate number.',
  };
  const expiry = (t: VehicleDocumentType) => { const d = papers[t]?.expires; return !d ? 'Enter the expiry date.' : d <= today ? 'This document has run out.' : null; };
  const ok = Object.values(errors).every((x) => !x) && PAPERS.every((p) => (p.optional || papers[p.type]?.fileId) && (!p.expires || !expiry(p.type)));
  const save = useAction(() => {
    const documents = PAPERS.flatMap((p): VehicleDocumentInput[] => { const x = papers[p.type]; return x?.fileId ? [{ type: p.type, fileId: x.fileId, ...(p.expires ? { expiresOn: x.expires } : {}) }] : []; });
    const input = { make: f.make.trim(), model: f.model.trim(), year: Number(f.year), colour: f.colour.trim(), plateNumber: f.plate.trim().toUpperCase(), capacity, documents };
    return old ? api.updateVehicle(old.id, input) : api.addVehicle(input);
  }, done);
  const field = (k: keyof typeof f, label: string, placeholder?: string) => <Field label={label} placeholder={placeholder} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} error={tried ? errors[k] : null} />;
  return (
    <form className="stack" noValidate onSubmit={(e) => { e.preventDefault(); setTried(true); if (ok) save.mutate(); }}>
      {old ? <Notice tone="wait">Our team checks the car again after a change. You can’t publish with it until then.</Notice> : null}
      <div className="pair">{field('make', 'Make', 'Toyota')}{field('model', 'Model', 'Camry')}</div><div className="pair">{field('year', 'Year')}{field('colour', 'Colour')}</div>{field('plate', 'Plate number')}
      <Stepper label="Passenger seats" value={capacity} max={14} onChange={setCapacity} />
      {PAPERS.map((p) => <div key={p.type} className="stack"><FileField label={p.label} purpose="vehicle" value={papers[p.type]?.fileId} onChange={(fileId) => put(p.type, { fileId })} error={tried && !p.optional} />{p.expires ? <Field label="Expiry date" type="date" min={today} value={papers[p.type]?.expires ?? ''} onChange={(e) => put(p.type, { expires: e.target.value })} error={tried ? expiry(p.type) : null} /> : null}</div>)}
      {tried && !ok ? <Notice tone="bad">Some details are missing. They’re marked above.</Notice> : null}<Problem of={save.error} /><Button type="submit" wide busy={save.isPending}>Send for review</Button>
    </form>
  );
}

function Payouts() {
  const money = useQuery({ queryKey: ['earnings'], queryFn: api.earnings });
  const bank = useQuery({ queryKey: ['bank'], queryFn: api.bankAccount });
  const banks = useQuery({ queryKey: ['banks'], queryFn: api.banks, staleTime: 3600000 });
  const [edit, setEdit] = useState(false);
  const [f, setF] = useState({ bankCode: '', accountNumber: '' });
  const [tried, setTried] = useState(false);
  const save = useAction(() => api.setBankAccount(f), () => setEdit(false));
  const badNumber = !/^\d{10}$/.test(f.accountNumber);
  return (
    <>
      <Loaded q={bank}>{(b) => <Card><div className="headrow"><h2>Where we pay you</h2>{b && !edit ? <Button kind="text" onClick={() => setEdit(true)}>Change</Button> : null}</div>
        {b && !edit ? <p><b>{b.accountName}</b><br />{b.bankName}, {b.accountNumberMasked}</p> : <form className="stack" noValidate onSubmit={(e) => { e.preventDefault(); setTried(true); if (f.bankCode && !badNumber) save.mutate(); }}>
          <Select label="Bank" value={f.bankCode} onChange={(e) => setF({ ...f, bankCode: e.target.value })} error={tried && !f.bankCode ? 'Choose your bank.' : null} options={[{ value: '', label: 'Choose a bank' }, ...(banks.data ?? []).map((x) => ({ value: x.code, label: x.name }))]} />
          <Field label="Account number" inputMode="numeric" maxLength={10} value={f.accountNumber} onChange={(e) => setF({ ...f, accountNumber: e.target.value.replace(/\D/g, '') })} error={tried && badNumber ? 'An account number has 10 digits.' : null} /><Problem of={save.error ?? banks.error} /><Button type="submit" busy={save.isPending}>Save account</Button></form>}</Card>}</Loaded>
      <Loaded q={money}>{(m) => <Card><h2>What you’ve earned</h2><div className="sums">{([['After the journey', m.pendingKobo], ['On hold', m.onHoldKobo], ['Ready to pay out', m.readyKobo], ['Paid to you', m.paidKobo]] as const).map(([l, v]) => <div key={l}><span>{l}</span><b>{naira(v)}</b></div>)}</div>
        {m.settlements.items.map((s) => <div key={s.id} className="carrow"><div><b>{naira(s.amountKobo)}</b><p className="muted">{s.bookingReference}, {dateTimeLabel(s.paidAt ?? s.createdAt)}</p>{s.note ? <p>{s.note}</p> : null}</div><Chip {...settlementLook[s.status]} /></div>)}</Card>}</Loaded>
    </>
  );
}
