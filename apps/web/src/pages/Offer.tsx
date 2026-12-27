import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import type { Negotiation } from '@/api/contract';
import { countdown, dateTimeLabel, naira, parseNaira, seatsLabel, timeLabel } from '@/lib/format';
import { negotiationLook } from '@/lib/status';
import { api, live } from '@/state/session';
import { useAction } from '@/state/useAction';
import { Button, ButtonLink, Card, Chip, Field, Loaded, Notice, Problem, useTimeLeft, useTitle } from '@/ui/kit';
import { DriverBlock, route, Timeline } from '@/ui/parts';

export function OfferPage() {
  const { id = '' } = useParams();
  useTitle('Offer');
  const n = useQuery({ queryKey: ['negotiation', id], queryFn: () => api.negotiation(id), ...live(10000) });
  return <div className="in band"><Loaded q={n}>{(x) => <View n={x} />}</Loaded></div>;
}

const ENDED: Partial<Record<Negotiation['status'], string>> = { declined: 'This offer was declined.', expired: 'Nobody answered in time, so this offer ended.', exhausted: 'You used all the counteroffers without agreeing.' };

function View({ n }: { n: Negotiation }) {
  const go = useNavigate();
  const left = useTimeLeft(n.expiresAt);
  const driving = n.myRole === 'driver';
  const other = driving ? n.passenger : n.trip.driver;
  const accept = useAction(() => api.accept(n.id), ({ booking }) => { if (!driving) void go(`/bookings/${booking.id}/pay`); });
  const decline = useAction(() => api.decline(n.id));
  return (
    <div className="split">
      <div className="stack">
        <h1>{route(n.trip)}<small>{dateTimeLabel(n.trip.departureAt)} · {seatsLabel(n.seats)}</small></h1>
        <Card>
          <div className="headrow"><h2>You and {other.displayName}</h2><Chip {...negotiationLook(n)} /></div>
          <p className="muted">Listed at {naira(n.trip.farePerSeatKobo)} per seat</p>
          <ol className="talk" aria-live="polite">
            {n.offers.map((o) => <li key={o.id} className={o.by === n.myRole ? 'me' : 'them'}><span>{o.by === n.myRole ? 'You' : other.displayName}, {timeLabel(o.createdAt)}</span><b>{naira(o.amountPerSeatKobo)}</b><small>per seat</small></li>)}
          </ol>
          {n.turn && n.turn !== n.myRole ? <Notice tone="plain" title={`Waiting for ${other.displayName}`}>They have {countdown(left)} left to answer. You can close this page; we’ll keep the answer in your notifications.</Notice> : null}
          {ENDED[n.status] ? <Notice tone="plain" title="No agreement this time">{ENDED[n.status]}{!driving ? <> <Link to={`/trips/${n.trip.id}`}>See the ride again</Link></> : null}</Notice> : null}
          {n.status === 'accepted' ? <Notice title={`Agreed at ${naira(n.currentAmountPerSeatKobo)} per seat`}>{driving ? 'The seat is held while the passenger pays.' : 'Your seat is held for a short time while you pay.'}</Notice> : null}
        </Card>
      </div>
      <aside className="stack">
        {n.can.accept || n.can.decline ? (
          <Card className="deal">
            <h2>{other.displayName} {driving ? 'offers' : 'asks'} {naira(n.currentAmountPerSeatKobo)}</h2>
            <p>{naira(n.currentAmountPerSeatKobo * n.seats)} for {seatsLabel(n.seats)}{driving ? '' : ', plus the booking fee'}. {countdown(left)} left to answer.</p>
            <Button wide busy={accept.isPending} onClick={() => accept.mutate()}>Accept {naira(n.currentAmountPerSeatKobo)}</Button>
            {n.can.counter ? <Counter key={n.offers.length} n={n} range={n.can.counter} /> : <p className="muted">No counteroffers are left. Accept or decline.</p>}
            <Problem of={accept.error ?? decline.error} />
            <Button kind="text" wide busy={decline.isPending} onClick={() => decline.mutate()}>Decline</Button>
          </Card>
        ) : null}
        {n.bookingId ? <Card><h2>{driving ? 'Booking made' : 'Next: pay for your seat'}</h2><ButtonLink wide to={driving ? `/drive/${n.trip.id}` : `/bookings/${n.bookingId}`}>{driving ? 'See your passengers' : 'Open booking'}</ButtonLink></Card> : null}
        <Card><Timeline trip={n.trip} />{!driving ? <DriverBlock driver={n.trip.driver} trip={n.trip} /> : null}</Card>
      </aside>
    </div>
  );
}

function Counter({ n, range }: { n: Negotiation; range: { minKobo: number; maxKobo: number } }) {
  const [text, setText] = useState(String(Math.min(range.maxKobo, Math.max(range.minKobo, Math.round((range.minKobo + range.maxKobo) / 20000) * 10000)) / 100));
  const [tried, setTried] = useState(false);
  const amount = parseNaira(text);
  const wrong = !amount || amount < range.minKobo || amount > range.maxKobo ? `Enter an amount from ${naira(range.minKobo)} to ${naira(range.maxKobo)}.` : null;
  const send = useAction(() => api.counter(n.id, { amountPerSeatKobo: amount! }));
  return (
    <form className="stack" noValidate onSubmit={(e) => { e.preventDefault(); setTried(true); if (!wrong) send.mutate(); }}>
      <div className="or"><span>or</span></div>
      <Field label="Your price per seat (₦)" inputMode="numeric" value={text} onChange={(e) => setText(e.target.value)} error={tried ? wrong : null} hint={`From ${naira(range.minKobo)} to ${naira(range.maxKobo)}. ${n.countersLeft} ${n.countersLeft === 1 ? 'counteroffer' : 'counteroffers'} left between you.`} />
      <Problem of={send.error} /><Button type="submit" kind="gold" wide busy={send.isPending}>Send counteroffer</Button>
    </form>
  );
}
