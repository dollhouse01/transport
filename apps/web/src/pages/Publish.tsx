import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import type { Vehicle } from '@/api/contract';
import { addDays, dateTimeLabel, naira, parseNaira, seatsLabel, spell, watDate, watInstant } from '@/lib/format';
import { rulesFor, scopeOf } from '@/lib/rules';
import { api, useConfig, useSession } from '@/state/session';
import { useAction } from '@/state/useAction';
import { Area, Button, ButtonLink, Card, Field, Line, Loading, LoadFailed, Notice, Problem, Select, Stepper, useTitle } from '@/ui/kit';
import { carLabel } from '@/ui/parts';
import { CityField } from '@/ui/SearchBar';
import { useVehicles, useVerification } from './Driver';

/** By the quarter for a ride across town, by the half after that. */
const HOURS = [{ value: '', label: 'Choose' }, ...[.25, .5, .75, 1, 1.25, 1.5, 1.75, ...Array.from({ length: 27 }, (_, i) => 2 + i / 2)].map((h) => ({ value: String(h), label: spell(h * 60) }))];
const blank = () => ({ from: '', to: '', pickup: '', dropoff: '', date: addDays(watDate(), 1), time: '07:00', hours: '', seats: 3, price: '', vehicleId: '', luggage: '', notes: '' });
type Draft = ReturnType<typeof blank>;
const KEY = 'ride2geda.draft';
const saved = (): Partial<Draft> => { try { return JSON.parse(sessionStorage.getItem(KEY) ?? '{}') as Partial<Draft>; } catch { return {}; } };
const STEPS = ['Route', 'Time', 'Seats and fare', 'Check and publish'];

export function Publish() {
  useTitle('Offer a ride');
  const { status } = useSession();
  const inside = status === 'signed-in';
  const driver = useVerification(inside);
  const cars = useVehicles(inside);
  const usable = cars.data?.filter((c) => c.status === 'approved') ?? [];
  const ready = driver.data?.status === 'approved' && usable.length > 0;
  const known = !inside || (driver.data && cars.data);
  return (
    <>
      <section className="top lime"><div className="in"><h1>Going anyway? Offer your empty seats</h1><p>Say where and when, set your fare, and choose who rides from the offers you get.</p></div></section>
      <div className="in band narrow">
        {driver.error || cars.error ? <LoadFailed error={driver.error ?? cars.error} retry={() => { void driver.refetch(); void cars.refetch(); }} /> : !known ? <Loading /> : <Wizard cars={usable} gate={!inside ? <Notice tone="wait" title="Log in to publish">Your details here are kept while you do. <Link to="/login?next=/publish">Log in</Link> or <Link to="/signup?next=/publish">sign up</Link>.</Notice>
          : !ready ? <Notice tone="wait" title={driver.data?.status === 'pending' || cars.data?.some((c) => c.status === 'pending') ? 'We’re still checking your documents' : 'Get verified first'}>Passengers only ride with verified drivers and cars. <Link to="/driver">See what’s needed</Link>. Your details here are kept.</Notice> : null} />}
      </div>
    </>
  );
}

function Wizard({ cars, gate }: { cars: Vehicle[]; gate: React.ReactNode }) {
  const go = useNavigate();
  const config = useConfig();
  const [f, setF] = useState<Draft>(blank);
  const [step, setStep] = useState(0);
  const [tried, setTried] = useState(false);
  const [restored, setRestored] = useState(false);
  useEffect(() => { const old = saved(); setF((x) => ({ ...x, ...old, date: old.date && old.date >= watDate() ? old.date : x.date })); setRestored(true); }, []);
  useEffect(() => { if (restored) try { sessionStorage.setItem(KEY, JSON.stringify(f)); } catch { /* the draft just isn't kept */ } }, [f, restored]);
  const set = (patch: Partial<Draft>) => setF((x) => ({ ...x, ...patch }));
  const city = (id: string) => config.data?.cities.find((c) => c.id === id);
  const from = city(f.from), to = city(f.to);
  const scope = from && to ? scopeOf(from, to) : 'intercity';
  const car = cars.find((c) => c.id === f.vehicleId) ?? cars[0];
  const seats = Math.min(f.seats, car?.capacity ?? 14);
  const fare = parseNaira(f.price);
  const valid = /^\d{4}-\d\d-\d\d$/.test(f.date) && /^\d\d:\d\d$/.test(f.time);
  const departureAt = valid ? watInstant(f.date, f.time) : null;
  const arrival = departureAt && f.hours ? new Date(Date.parse(departureAt) + Number(f.hours) * 3600000).toISOString() : null;
  const errors: Record<string, string | null>[] = [
    { from: f.from ? null : 'Choose a place.', to: !f.to ? 'Choose a place.' : f.from === f.to ? 'Choose a different place.' : scope === 'intercity' && from && from.state === to?.state ? `Both places are in ${from.state} State. We take rides around one city, or from one state to another.` : null, pickup: f.pickup.trim().length >= 3 ? null : 'Say where you’ll pick up.', dropoff: f.dropoff.trim().length >= 3 ? null : 'Say where you’ll drop off.' },
    { date: !departureAt ? 'Choose a date and time.' : Date.parse(departureAt) > Date.now() ? null : 'Choose a time that is still to come.', hours: f.hours ? null : 'Choose the journey time.' },
    { price: fare ? null : 'Enter a whole amount in naira.' },
  ];
  const bad = (n: number) => Object.values(errors[n] ?? {}).some(Boolean);
  const e = (k: string) => (tried ? errors[step]?.[k] ?? null : null);
  const publish = useAction(() => api.createTrip({
    vehicleId: car!.id, originCityId: f.from, destinationCityId: f.to, pickup: { name: f.pickup.trim() }, dropoff: { name: f.dropoff.trim() }, departureAt: departureAt!, estimatedArrivalAt: arrival!, seats, farePerSeatKobo: fare!,
    luggageAllowance: f.luggage.trim() || undefined, notes: f.notes.trim() || undefined,
  }), (t) => { setF(blank()); void go(`/drive/${t.id}`); });
  const next = () => {
    if (step < 3) { if (bad(step)) setTried(true); else { setTried(false); setStep(step + 1); } return; }
    // A restored draft can be out of date by now.
    const first = [0, 1, 2].find(bad);
    if (first !== undefined) { setStep(first); setTried(true); } else publish.mutate();
  };
  return (
    <Card className="wizard">
      <ol className="progress">{STEPS.map((s, i) => <li key={s} aria-current={i === step ? 'step' : undefined} className={i < step ? 'past' : ''}><button type="button" disabled={i >= step} onClick={() => setStep(i)}>{s}</button></li>)}</ol>
      <form className="stack" noValidate onSubmit={(x) => { x.preventDefault(); next(); }}>
        {step === 0 ? <><h2>Where are you driving?</h2><div className="pair"><CityField label="Leaving from" value={f.from} onChange={(from) => set({ from })} error={e('from')} /><CityField label="Going to" value={f.to} onChange={(to) => set({ to })} error={e('to')} /></div>
          <Field label="Pickup point" placeholder="Jabi Motor Park" maxLength={200} value={f.pickup} onChange={(x) => set({ pickup: x.target.value })} error={e('pickup')} hint="A public place that’s easy to find, not your home." /><Field label="Drop-off point" placeholder="Wurukum Roundabout" maxLength={200} value={f.dropoff} onChange={(x) => set({ dropoff: x.target.value })} error={e('dropoff')} /></> : null}
        {step === 1 ? <><h2>When do you leave?</h2><div className="pair"><Field label="Date" type="date" min={watDate()} value={f.date} onChange={(x) => set({ date: x.target.value })} error={e('date')} /><Field label="Departure time" type="time" value={f.time} onChange={(x) => set({ time: x.target.value })} /></div>
          <Select label="How long is the journey?" options={HOURS} value={f.hours} onChange={(x) => set({ hours: x.target.value })} error={e('hours')} />{arrival ? <p>You’d arrive about {dateTimeLabel(arrival)}, Nigerian time.</p> : null}</> : null}
        {step === 2 ? <><h2>How many seats, and at what fare?</h2>{cars.length ? <Select label="Car" value={car.id} onChange={(x) => set({ vehicleId: x.target.value })} options={cars.map((c) => ({ value: c.id, label: `${carLabel(c)}, ${c.plateNumber}` }))} /> : null}
          <Stepper label="Seats to offer" value={seats} max={car?.capacity ?? 14} onChange={(n) => set({ seats: n })} />
          <Field label="Fare per seat (₦)" inputMode="numeric" placeholder="12000" value={f.price} onChange={(x) => set({ price: x.target.value })} error={e('price')} hint={config.data && fare ? `Passengers can book at ${naira(fare)}, or offer from ${naira(Math.ceil((fare * rulesFor(config.data, scope).minOfferPercent) / 10000) * 100)}. You decide on every offer.` : 'Passengers can book at this fare or send you an offer.'} />
          <Field label="Luggage (optional)" placeholder="One bag each" maxLength={200} value={f.luggage} onChange={(x) => set({ luggage: x.target.value })} /><Area label="Anything passengers should know? (optional)" maxLength={1000} value={f.notes} onChange={(x) => set({ notes: x.target.value })} /></> : null}
        {step === 3 ? <><h2>Does this look right?</h2><div className="lines"><Line label="From" value={`${f.pickup}, ${city(f.from)?.name ?? ''}`} /><Line label="To" value={`${f.dropoff}, ${city(f.to)?.name ?? ''}`} />{departureAt ? <Line label="Leaving" value={dateTimeLabel(departureAt)} /> : null}{arrival ? <Line label="Arriving about" value={dateTimeLabel(arrival)} /> : null}{car ? <Line label="Car" value={carLabel(car)} /> : null}<Line label="Offering" value={seatsLabel(seats)} /><Line strong label="Fare per seat" value={naira(fare ?? 0)} />{fare ? <Line label="If every seat sells at this fare" value={naira(fare * seats)} /> : null}</div>{gate}<Problem of={publish.error} /></> : null}
        <div className="row between">{step ? <Button kind="plain" onClick={() => setStep(step - 1)}>Back</Button> : <span />}{step === 3 && gate ? null : <Button type="submit" busy={publish.isPending}>{step === 3 ? 'Publish ride' : 'Continue'}</Button>}</div>
      </form>
      {step === 0 ? <p className="muted">First time? You’ll need your ID, licence and car papers. <ButtonLink kind="text" to="/how-it-works">How driving works</ButtonLink></p> : null}
    </Card>
  );
}
