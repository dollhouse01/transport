import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import type { Booking, Trip } from '@/api/contract';
import { dateTimeLabel, naira, seatsLabel } from '@/lib/format';
import { bookingLook, negotiationLook, tripLook } from '@/lib/status';
import { api, demo, live } from '@/state/session';
import { useAction } from '@/state/useAction';
import { Area, Button, ButtonLink, Card, Chip, Dialog, Empty, Field, Loaded, Notice, Problem, Stepper, useTitle } from '@/ui/kit';
import { Avatar, Rating, ReasonDialog, route, Timeline } from '@/ui/parts';
import { position, SosDialog } from './Booking';

export function DrivePage() {
  const { id = '' } = useParams();
  const trip = useQuery({ queryKey: ['trip', id], queryFn: () => api.trip(id), ...live() });
  const riders = useQuery({ queryKey: ['trip-bookings', id], queryFn: () => api.tripBookings(id), ...live() });
  useTitle(trip.data ? route(trip.data) : 'Your ride');
  const both = { data: trip.data && riders.data && { t: trip.data, riders: riders.data }, error: trip.error ?? riders.error, refetch: () => { void trip.refetch(); void riders.refetch(); } };
  return <div className="in band"><Loaded q={both}>{({ t, riders: list }) => <View t={t} riders={list} />}</Loaded></div>;
}

/** Sends the car's position while the journey runs and this page is open. */
function useSharing(t: Trip) {
  const [blocked, setBlocked] = useState(false);
  const on = t.status === 'in_progress' && !demo;
  useEffect(() => {
    if (!on || !navigator.geolocation) return;
    let last = 0;
    const watch = navigator.geolocation.watchPosition((p) => {
      setBlocked(false);
      if (Date.now() - last < 20000) return;
      last = Date.now();
      api.sendLocation(t.id, { lat: p.coords.latitude, lng: p.coords.longitude, recordedAt: new Date(p.timestamp).toISOString() }).catch(() => { last = 0; });
    }, () => setBlocked(true), { enableHighAccuracy: true, maximumAge: 10000 });
    return () => navigator.geolocation.clearWatch(watch);
  }, [on, t.id]);
  return blocked;
}

function View({ t, riders }: { t: Trip; riders: Booking[] }) {
  const [open, setOpen] = useState<'start' | 'complete' | 'cancel' | 'edit' | 'sos' | null>(null);
  const close = () => setOpen(null);
  const blocked = useSharing(t);
  const offers = useQuery({ queryKey: ['negotiations', 'driver'], queryFn: () => api.negotiations('driver'), ...live() });
  const waiting = offers.data?.items.filter((n) => n.trip.id === t.id && n.turn) ?? [];
  const start = useAction(async () => { const at = await position(); return api.startTrip(t.id, at ? { ...at, recordedAt: new Date().toISOString() } : undefined); }, close);
  const complete = useAction(() => api.completeTrip(t.id), close);
  const cancel = useAction((r: string) => api.cancelTrip(t.id, r), close);
  const active = riders.filter((b) => !['expired', 'cancelled'].includes(b.status));
  const before = t.status === 'published' || t.status === 'full';
  const aboard = active.filter((b) => b.status === 'checked_in');
  const missing = active.filter((b) => b.status === 'confirmed').length;
  return (
    <div className="split">
      <div className="stack">
        <div className="headrow"><h1>{route(t)}<small>{dateTimeLabel(t.departureAt)} · {t.seatsAvailable} of {seatsLabel(t.seatsTotal)} left</small></h1><Chip {...tripLook[t.status]} /></div>
        {t.status === 'in_progress' ? <Notice title="Journey in progress">{blocked ? 'Your position isn’t shared, because this browser can’t get your location.' : 'Passengers on board can see your position while this page is open.'}</Notice> : null}
        {waiting.length ? <Card><h2>Offers to answer</h2>{waiting.map((n) => <div key={n.id} className="carrow"><div><b>{n.passenger.displayName}</b><p className="muted">{seatsLabel(n.seats)} at {naira(n.currentAmountPerSeatKobo)} each</p></div><Chip {...negotiationLook(n)} /><ButtonLink kind="gold" to={`/offers/${n.id}`}>Open</ButtonLink></div>)}</Card> : null}
        <h2>Passengers</h2>
        {active.length ? active.map((b) => <Rider key={b.id} b={b} />) : <Empty title="No bookings yet" body="You’ll get a notification when someone books or sends an offer." />}
      </div>
      <aside className="stack">
        <Card><div className="price big"><b>{naira(t.farePerSeatKobo)}</b><span>per seat</span></div><Timeline trip={t} />
          {before && active.length ? <><Button wide disabled={!aboard.length} onClick={() => { start.reset(); setOpen('start'); }}>Start journey</Button>{!aboard.length ? <p className="muted">Check in at least one passenger first.</p> : null}</> : null}
          {t.status === 'in_progress' ? <Button wide onClick={() => { complete.reset(); setOpen('complete'); }}>Complete journey</Button> : null}
          {before ? <><Button wide kind="plain" onClick={() => setOpen('edit')}>Change seats or notes</Button><Button wide kind="text" onClick={() => { cancel.reset(); setOpen('cancel'); }}>Cancel ride</Button></> : null}</Card>
        {t.status === 'in_progress' || (before && aboard.length) ? <Button wide kind="danger" icon="alert" onClick={() => setOpen('sos')}>SOS</Button> : null}
        {before ? <Link to={`/trips/${t.id}`}>See it as passengers do</Link> : null}
      </aside>
      <Dialog open={open === 'start'} onClose={close} title="Start the journey?"><p>{seatsLabel(aboard.reduce((n, b) => n + b.seats, 0))} on board.{missing ? ` ${missing} paid ${missing === 1 ? 'booking has' : 'bookings have'} not boarded.` : ''} Your browser may ask for your location, so passengers on board can follow the trip.</p><Problem of={start.error} /><Button wide busy={start.isPending} onClick={() => start.mutate()}>Start journey</Button></Dialog>
      <Dialog open={open === 'complete'} onClose={close} title="Complete the journey?"><p>Confirm that you’re at {t.dropoff.name} and everyone has been dropped off. Your passengers will be asked too.</p><Problem of={complete.error} /><Button wide busy={complete.isPending} onClick={() => complete.mutate()}>Yes, complete it</Button></Dialog>
      <ReasonDialog open={open === 'cancel'} onClose={close} title="Cancel this ride?" body={active.some((b) => b.confirmedAt) ? 'Everyone who paid is told, and gets all their money back.' : 'It will be taken out of search.'} reasons={['My plans changed', 'Car trouble', 'I am unwell', 'Something else']} confirm="Cancel ride" busy={cancel.isPending} error={cancel.error} onConfirm={(r) => cancel.mutate(r)} />
      <Dialog open={open === 'edit'} onClose={close} title="Change seats or notes"><Edit t={t} done={close} /></Dialog>
      <SosDialog tripId={t.id} open={open === 'sos'} onClose={close} />
    </div>
  );
}

function Edit({ t, done }: { t: Trip; done: () => void }) {
  const [f, setF] = useState({ seats: t.seatsTotal, luggage: t.luggageAllowance ?? '', notes: t.notes ?? '' });
  const save = useAction(() => api.updateTrip(t.id, { ...(f.seats !== t.seatsTotal ? { seats: f.seats } : {}), ...(f.luggage.trim() ? { luggageAllowance: f.luggage.trim() } : {}), ...(f.notes.trim() ? { notes: f.notes.trim() } : {}) }), done);
  return <><Stepper label="Seats to offer" value={f.seats} min={Math.max(1, t.seatsTotal - t.seatsAvailable)} max={14} onChange={(seats) => setF({ ...f, seats })} /><Field label="Luggage" maxLength={200} value={f.luggage} onChange={(e) => setF({ ...f, luggage: e.target.value })} /><Area label="Notes for passengers" maxLength={1000} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /><p className="muted">To change the route, time or fare, cancel this ride and publish a new one.</p><Problem of={save.error} /><Button wide busy={save.isPending} disabled={f.seats === t.seatsTotal && !f.luggage.trim() && !f.notes.trim()} onClick={() => save.mutate()}>Save</Button></>;
}

function Rider({ b }: { b: Booking }) {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const checkIn = useAction(() => api.checkIn(b.id, code.trim()), () => setOpen(false));
  const absent = useAction(() => api.markNoShow(b.id));
  const sample = useQuery({ queryKey: ['demo-code', b.id], queryFn: () => demo!.demoBoardingCode(b.id), enabled: open && !!demo });
  return (
    <Card><div className="driver"><Avatar of={b.passenger} size={48} /><div><h3>{b.passenger.displayName} <Rating of={b.passenger} /></h3><p className="muted">{seatsLabel(b.seats)}, {naira(b.fareTotalKobo)}, {b.reference}</p></div><Chip {...bookingLook[b.status]} /></div>
      <div className="row">{b.can.checkIn ? <Button onClick={() => { checkIn.reset(); setCode(''); setOpen(true); }}>Check in</Button> : null}{b.can.message || b.can.review ? <ButtonLink kind="plain" to={`/bookings/${b.id}${b.can.review ? '' : '#messages'}`}>{b.can.review ? 'Rate passenger' : 'Message'}</ButtonLink> : null}{b.can.markNoShow ? <Button kind="text" busy={absent.isPending} onClick={() => absent.mutate()}>Didn’t turn up</Button> : null}</div><Problem of={absent.error} />
      <Dialog open={open} onClose={() => setOpen(false)} title={`Check in ${b.passenger.displayName}`}><p>Ask them to read out their boarding code.</p><Field label="Boarding code" className="code" inputMode="numeric" maxLength={8} value={code} onChange={(e) => setCode(e.target.value)} hint={sample.data ? `Demo: ${b.passenger.displayName} says “${sample.data}”` : undefined} /><Problem of={checkIn.error} /><Button wide disabled={!code.trim()} busy={checkIn.isPending} onClick={() => checkIn.mutate()}>Check in</Button></Dialog></Card>
  );
}
