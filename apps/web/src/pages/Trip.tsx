import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import type { FeeRule, Trip } from '@/api/contract';
import { dayLabel, naira, parseNaira, seatsLabel } from '@/lib/format';
import { tripLook } from '@/lib/status';
import { api, live, useConfig, useMe, useSession } from '@/state/session';
import { useAction } from '@/state/useAction';
import { Star } from '@/ui/Icon';
import { Button, ButtonLink, Card, Field, Line, Loaded, Notice, Problem, Stepper, useTitle } from '@/ui/kit';
import { carLabel, DriverBlock, route, Timeline } from '@/ui/parts';

export const feeOf = (rule: FeeRule, fareKobo: number) => (rule.type === 'fixed' ? rule.amountKobo : Math.round((fareKobo * rule.percent) / 100));

export function TripPage() {
  const { id = '' } = useParams();
  const trip = useQuery({ queryKey: ['trip', id], queryFn: () => api.trip(id), ...live(30000) });
  useTitle(trip.data ? route(trip.data) : 'Ride');
  return <div className="in band"><Loaded q={trip}>{(t) => <View t={t} />}</Loaded></div>;
}

function View({ t }: { t: Trip }) {
  const [q] = useSearchParams();
  const me = useMe();
  const config = useConfig();
  const reviews = useQuery({ queryKey: ['reviews', t.driver.id], queryFn: () => api.reviews(t.driver.id) });
  const c = config.data?.cancellation;
  const mine = me.data?.id === t.driver.id;
  const open = t.status === 'published' && t.seatsAvailable > 0 && Date.parse(t.departureAt) > Date.now();
  return (
    <><div className="split">
      <div className="stack">
        <h1>{route(t)}<small>{dayLabel(t.departureAt)}</small></h1>
        <Card><Timeline trip={t} places /></Card>
        <Card><DriverBlock driver={t.driver} trip={t} />
          <dl><dt>Car</dt><dd>{t.vehicle.colour} {carLabel(t.vehicle)}. You see the plate number once you’ve paid.</dd>
            {t.luggageAllowance ? <><dt>Luggage</dt><dd>{t.luggageAllowance}</dd></> : null}{t.notes ? <><dt>From the driver</dt><dd>{t.notes}</dd></> : null}</dl></Card>
        {reviews.data?.items.length ? <Card><h2>What passengers said</h2>{reviews.data.items.slice(0, 5).map((r) => <blockquote key={r.id}><span className="rating"><Star />{r.rating}</span><p>{r.comment ?? 'No comment left.'}</p><cite>{r.reviewer.displayName}, {dayLabel(r.createdAt)}</cite></blockquote>)}</Card> : null}
        {c ? <Card><h2>If you cancel</h2><p>{c.fullRefundHoursBefore} hours or more before departure, the whole fare comes back. Later than that, {c.lateRefundPercent}% of it. The booking fee {c.feeRefundable ? 'comes back too' : 'is not refunded'}. If the driver cancels, you get everything back.</p></Card> : null}
      </div>
      <aside id="deal">
        {mine ? <Card><h2>This is your ride</h2><p>See your passengers and offers, or change it.</p><ButtonLink to={`/drive/${t.id}`} wide>Manage this ride</ButtonLink></Card>
          : open ? <Deal key={t.id} t={t} start={Number(q.get('seats')) || 1} />
            : <Card><h2>{t.status === 'published' || t.status === 'full' ? 'No seats left' : tripLook[t.status].label}</h2><p>This ride isn’t taking bookings.</p><ButtonLink wide to={`/search?from=${t.origin.id}&to=${t.destination.id}`}>Find another ride</ButtonLink></Card>}
      </aside>
    </div>
    {open && !mine ? <div className="dealbar"><div className="price big"><b>{naira(t.farePerSeatKobo)}</b><span>per seat</span></div><Button onClick={() => document.getElementById('deal')?.scrollIntoView({ behavior: 'smooth' })}>Book or offer</Button></div> : null}</>
  );
}

function Deal({ t, start }: { t: Trip; start: number }) {
  const go = useNavigate();
  const { status } = useSession();
  const me = useMe();
  const config = useConfig();
  const [wanted, setWanted] = useState(Math.max(1, Math.trunc(start)));
  const seats = Math.min(wanted, t.seatsAvailable);
  const full = t.farePerSeatKobo, low = t.minOfferKobo;
  const [text, setText] = useState(() => String(Math.max(low, Math.round((full * 0.85) / 10000) * 10000) / 100));
  const [tried, setTried] = useState(false);
  const amount = parseNaira(text);
  const wrong = !amount ? 'Enter a whole amount in naira.' : amount < low || amount > full ? `Offer between ${naira(low)} and ${naira(full)}.` : null;
  const existing = useQuery({ queryKey: ['negotiations', 'passenger'], queryFn: () => api.negotiations('passenger'), enabled: status === 'signed-in' });
  const running = existing.data?.items.find((n) => n.trip.id === t.id && n.turn);
  const book = useAction(() => api.book({ tripId: t.id, seats }), (b) => void go(`/bookings/${b.id}/pay`));
  const offer = useAction(() => api.startNegotiation({ tripId: t.id, seats, amountPerSeatKobo: amount! }), (n) => void go(`/offers/${n.id}`));
  const signIn = () => void go(`/login?next=${encodeURIComponent(`/trips/${t.id}?seats=${seats}`)}`);
  const unverified = !!config.data?.customerKycRequired && !!me.data && me.data.kycStatus !== 'approved';
  const act = (run: () => void) => (status === 'signed-in' ? run() : signIn());
  const fare = full * seats;
  const fee = config.data ? feeOf(config.data.fee, fare) : null;
  return (
    <Card className="deal">
      <div className="price big"><b>{naira(full)}</b><span>per seat</span></div>
      <Stepper label="Seats" value={seats} max={t.seatsAvailable} onChange={setWanted} />
      <p className="muted">{seatsLabel(t.seatsAvailable)} left</p>
      <div className="lines"><Line label={`${naira(full)} × ${seatsLabel(seats)}`} value={naira(fare)} />{fee !== null ? <><Line label="Booking fee" value={naira(fee)} /><Line strong label="Total" value={naira(fare + fee)} /></> : null}</div>
      {unverified ? <Notice tone="wait" title={me.data?.kycStatus === 'pending' ? 'We’re checking your identity' : 'Verify your identity first'}>{me.data?.kycStatus === 'pending' ? 'You can book as soon as that’s done.' : <>It’s needed before you book or send an offer. <Link to="/identity">Start the check</Link></>}</Notice> : null}
      <Problem of={book.error} />
      <Button wide busy={book.isPending} disabled={status === 'loading' || unverified} onClick={() => act(() => book.mutate())}>Book at this fare</Button>
      <div className="or"><span>or</span></div>
      {running ? <Notice tone="wait" title="You have an offer on this ride"><Link to={`/offers/${running.id}`}>Open your offer</Link></Notice> : (
        <form className="stack" noValidate onSubmit={(e) => { e.preventDefault(); setTried(true); if (!wrong) act(() => offer.mutate()); }}>
          <h2>Offer your own price</h2>
          <input type="range" aria-label="Your price per seat" min={low / 100} max={full / 100} step={100} value={Math.min(full, Math.max(low, amount ?? low)) / 100} onChange={(e) => setText(e.target.value)} />
          <Field label="Your price per seat (₦)" inputMode="numeric" value={text} onChange={(e) => setText(e.target.value)} error={tried ? wrong : null} hint={`From ${naira(low)} to ${naira(full)}. Sending an offer doesn’t hold a seat.`} />
          <Problem of={offer.error} />
          <Button type="submit" kind="gold" wide busy={offer.isPending} disabled={status === 'loading' || unverified}>Send offer</Button>
        </form>
      )}
      {status === 'signed-out' ? <p className="muted">You’ll log in or sign up first.</p> : null}
    </Card>
  );
}
