import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { AppError } from '@/api/client';
import type { Booking, TopUp } from '@/api/contract';
import { agoLabel, countdown, dateTimeLabel, naira, seatsLabel, timeLabel } from '@/lib/format';
import { bookingLook } from '@/lib/status';
import { walletPart } from '@/lib/wallet';
import { api, demo, live, useConfig } from '@/state/session';
import { useAction } from '@/state/useAction';
import { Icon } from '@/ui/Icon';
import { Area, Button, ButtonLink, Card, Chip, Dialog, Empty, Line, Loaded, Loading, Notice, Problem, Tick, useTimeLeft, useTitle } from '@/ui/kit';
import { carLabel, DemoCheckout, DemoControl, DriverBlock, FileField, PriceLines, ReasonDialog, route, Timeline, useBooking } from '@/ui/parts';
import { useWallet } from './Wallet';

export function BookingPage() {
  const { id = '' } = useParams();
  const b = useBooking(id);
  useTitle(b.data ? `Booking ${b.data.reference}` : 'Booking');
  return <div className="in band"><Loaded q={b}>{(x) => <View b={x} />}</Loaded></div>;
}

const REASONS = ['My plans changed', 'I found another way to travel', 'I booked the wrong trip', 'Something else'];
const NEWS: Partial<Record<Booking['status'], [string, string]>> = {
  expired: ['The seat hold ended', 'Payment was not completed in time, so the seat went back on sale. You can book again if seats are left.'],
  cancelled: ['This booking was cancelled', 'Nothing more is needed from you.'],
  refund_pending: ['Your refund is on its way', 'Money for your InterRide wallet is there within minutes. A card or bank account can take a few working days.'],
  disputed: ['We’re looking into it', 'The driver’s payment is on hold until our team has decided. You’ll get a notification.'],
  no_show: ['You were marked as a no-show', 'If that’s wrong, report a problem and our team will look into it.'],
};

function View({ b }: { b: Booking }) {
  const [open, setOpen] = useState<'cancel' | 'dispute' | 'sos' | 'receipt' | null>(null);
  const close = () => setOpen(null);
  const t = b.trip;
  const driving = b.myRole === 'driver';
  const preview = useQuery({ queryKey: ['cancellation', b.id], queryFn: () => api.cancellation(b.id), enabled: open === 'cancel' && !!b.confirmedAt });
  const [refundTo, setRefundTo] = useState<'original' | 'wallet'>('original');
  const cancel = useAction((reason: string) => api.cancelBooking(b.id, { reason, refundTo }), close);
  // The card's part of a refund goes back first. Without one there is nothing to choose.
  const cardPaid = b.totalKobo > b.fromWalletKobo;
  const arrive = useAction(() => api.confirmArrival(b.id));
  const place = useQuery({ queryKey: ['location', t.id], queryFn: () => api.tripLocation(t.id), enabled: b.status === 'in_progress' && !driving && t.status === 'in_progress', refetchInterval: 20000 });
  const news = NEWS[b.status];
  const aboard = ['checked_in', 'in_progress'].includes(b.status);
  return (
    <div className="split">
      <div className="stack">
        <div className="headrow"><h1>{route(t)}<small>{dateTimeLabel(t.departureAt)} · {b.reference}</small></h1><Chip {...bookingLook[b.status]} /></div>
        {b.can.pay ? <Notice tone="wait" title="Your seat is held, not booked yet">Pay {b.payBefore ? `before ${timeLabel(b.payBefore)}` : 'now'} to keep it. <Link to={`/bookings/${b.id}/pay`}>Go to payment</Link></Notice> : null}
        {news && !driving ? <Notice tone="plain" title={news[0]}>{news[1]}{b.cancelReason ? ` Reason given: ${b.cancelReason}.` : ''}</Notice> : null}
        {b.boardingCode && b.status === 'confirmed' ? (
          <section className="ticket"><div><span>Boarding code</span><b>{b.boardingCode}</b></div><div><span>Plate number</span><b>{b.plateNumber}</b><p>{t.vehicle.colour} {carLabel(t.vehicle)}</p></div><p className="tip">Match the plate and the driver first. Then read the code out.</p></section>
        ) : null}
        {b.can.confirmArrival ? <Card><h2>Did you arrive safely?</h2><p>{t.driver.displayName} marked the journey complete{b.driverCompletedAt ? ` at ${timeLabel(b.driverCompletedAt)}` : ''}.</p><Problem of={arrive.error} /><div className="row"><Button busy={arrive.isPending} onClick={() => arrive.mutate()}>Yes, I’ve arrived</Button><Button kind="plain" onClick={() => setOpen('dispute')}>No, report a problem</Button></div></Card> : null}
        {b.can.review ? <ReviewForm b={b} /> : null}
        {place.data ? <Card><h2>Where the car is</h2><p>Last position {agoLabel(place.data.recordedAt)}. <a href={`https://www.google.com/maps?q=${place.data.lat},${place.data.lng}`} target="_blank" rel="noreferrer">Open it on a map</a></p></Card> : null}
        <Card><Timeline trip={t} places />{!driving ? <DriverBlock driver={t.driver} trip={t} /> : null}{t.luggageAllowance ? <p>Luggage: {t.luggageAllowance}</p> : null}</Card>
        {b.can.message || ['completed', 'disputed'].includes(b.status) ? <Messages b={b} /> : null}
        {!driving ? <DemoSteps b={b} /> : null}
      </div>
      <aside className="stack">
        <Card><h2>{seatsLabel(b.seats)}</h2><PriceLines b={b} />{b.fromWalletKobo ? <Line label="Paid from your wallet" value={naira(b.fromWalletKobo)} /> : null}{b.refundedKobo ? <Line label="Refunded" value={naira(b.refundedKobo)} /> : null}
          {b.can.pay ? <ButtonLink wide to={`/bookings/${b.id}/pay`}>Pay {naira(b.totalKobo)}</ButtonLink> : null}
          {b.confirmedAt && !driving ? <Button wide kind="plain" onClick={() => setOpen('receipt')}>View receipt</Button> : null}</Card>
        {aboard ? <Button wide kind="danger" icon="alert" onClick={() => setOpen('sos')}>SOS</Button> : null}
        {b.can.cancel || b.can.dispute ? <Card>{b.can.dispute ? <Button wide kind="plain" onClick={() => setOpen('dispute')}>Report a problem</Button> : null}{b.can.cancel ? <Button wide kind="text" onClick={() => { cancel.reset(); setOpen('cancel'); }}>Cancel booking</Button> : null}</Card> : null}
      </aside>
      <ReasonDialog open={open === 'cancel'} onClose={close} title="Cancel this booking?" reasons={REASONS} confirm="Cancel booking" busy={cancel.isPending} error={cancel.error} onConfirm={(r) => cancel.mutate(r)}
        body={!b.confirmedAt ? 'You haven’t paid, so there is nothing to refund.' : preview.data ? <><b>You get {naira(preview.data.refundKobo)} back.</b> {preview.data.explanation}</> : preview.isError ? 'We couldn’t work out your refund. Close this and try again.' : 'Working out your refund…'}>
        {b.confirmedAt && preview.data?.refundKobo ? cardPaid ? <fieldset className="radios"><legend>Where should your refund go?</legend>
          <label><input type="radio" name="refund" checked={refundTo === 'original'} onChange={() => setRefundTo('original')} /><span>Back to how I paid, usually in a few working days</span></label>
          <label><input type="radio" name="refund" checked={refundTo === 'wallet'} onChange={() => setRefundTo('wallet')} /><span>To my InterRide wallet within minutes, to spend on another ride</span></label></fieldset> : <p>It goes back to your InterRide wallet within minutes.</p> : null}
      </ReasonDialog>
      <Dispute b={b} open={open === 'dispute'} onClose={close} />
      <SosDialog tripId={t.id} open={open === 'sos'} onClose={close} />
      <Receipt id={b.id} open={open === 'receipt'} onClose={close} />
    </div>
  );
}

const DemoSteps = ({ b }: { b: Booking }) => {
  const step = b.status === 'confirmed' ? ['Read out your code', 'Play the driver at the pickup point.'] : b.status === 'checked_in' ? ['Set off', 'Everyone is on board.'] : b.status === 'in_progress' && !b.driverCompletedAt ? ['Arrive', 'The driver completes the journey.'] : null;
  return step ? <DemoControl title={step[0]} hint={step[1]} run={(d) => d.demoAdvanceJourney(b.id)} /> : null;
};

function ReviewForm({ b }: { b: Booking }) {
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const send = useAction(() => api.review(b.id, { rating, comment: comment.trim() || undefined }));
  const who = b.myRole === 'driver' ? b.passenger.displayName : b.trip.driver.displayName;
  return (
    <Card><h2>How was your trip with {who}?</h2>
      <fieldset className="stars"><legend className="sr">Rating</legend>{[1, 2, 3, 4, 5].map((n) => <label key={n} className={n <= rating ? 'on' : ''}><input type="radio" name="stars" className="sr" checked={rating === n} onChange={() => setRating(n)} aria-label={`${n} of 5`} />★</label>)}</fieldset>
      <Area label="Anything to add? (optional)" maxLength={1000} value={comment} onChange={(e) => setComment(e.target.value)} hint="Everyone can read this next to their profile." />
      <Problem of={send.error} /><Button disabled={!rating} busy={send.isPending} onClick={() => send.mutate()}>Post review</Button></Card>
  );
}

export function Messages({ b }: { b: Booking }) {
  const all = useQuery({ queryKey: [`messages-${b.id}`], queryFn: () => api.messages(b.id), ...live(20000) });
  const [text, setText] = useState('');
  const send = useAction((body: string) => api.sendMessage(b.id, body), () => setText(''));
  const other = b.myRole === 'driver' ? b.passenger.displayName : b.trip.driver.displayName;
  return (
    <section className="card" id="messages"><h2>Messages with {other}</h2>
      <ol className="chat">{[...(all.data?.items ?? [])].reverse().map((m) => <li key={m.id} className={m.by === b.myRole ? 'me' : 'them'}><p>{m.body}</p><small>{agoLabel(m.createdAt)}</small></li>)}</ol>
      {all.data && !all.data.items.length ? <p className="muted">Agree on the details here. Keep phone numbers and payments off the chat: pay only through InterRide.</p> : null}
      <Problem of={send.error ?? all.error} />
      {b.can.message ? <form className="send" onSubmit={(e) => { e.preventDefault(); if (text.trim()) send.mutate(text.trim()); }}><input aria-label={`Message to ${other}`} placeholder="Write a message" maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} /><Button type="submit" busy={send.isPending} disabled={!text.trim()}>Send</Button></form> : <p className="muted">Messages are closed for this booking.</p>}
    </section>
  );
}

function Dispute({ b, open, onClose }: { b: Booking; open: boolean; onClose: () => void }) {
  const [text, setText] = useState('');
  const [file, setFile] = useState<string | null>(null);
  const send = useAction(() => api.dispute(b.id, { description: text.trim(), evidenceFileIds: file ? [file] : undefined }), onClose);
  return (
    <Dialog open={open} onClose={onClose} title="Report a problem"><p>Tell us what went wrong. Payment for this booking is held while our team looks into it.</p>
      <Area label="What happened?" maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} hint="A sentence or two is enough." />
      <FileField label="Add a photo (optional)" purpose="evidence" value={file} onChange={setFile} />
      <Problem of={send.error} /><Button wide disabled={text.trim().length < 10} busy={send.isPending} onClick={() => send.mutate()}>Send report</Button></Dialog>
  );
}

export const position = () => new Promise<{ lat: number; lng: number } | null>((done) => {
  if (!navigator.geolocation) { done(null); return; }
  navigator.geolocation.getCurrentPosition((p) => done({ lat: p.coords.latitude, lng: p.coords.longitude }), () => done(null), { timeout: 8000, maximumAge: 60000 });
});

export function SosDialog({ tripId, open, onClose }: { tripId: string; open: boolean; onClose: () => void }) {
  const [message, setMessage] = useState('');
  const send = useAction(async () => api.sos(tripId, { message: message.trim() || undefined, ...(await position()) }));
  return (
    <Dialog open={open} onClose={onClose} title="Emergency"><p className="call">In danger now? <a href="tel:112">Call 112</a> first.</p>
      {send.isSuccess ? <Notice title={`Alert sent, ${send.data.reference}`}>It is marked urgent for our team. This does not call the police or an ambulance.</Notice> : <><p>Then alert InterRide’s team. We’ll send your trip details, and your location if your browser allows it.</p><Area label="What is happening? (optional)" maxLength={1000} value={message} onChange={(e) => setMessage(e.target.value)} /><Problem of={send.error} /><Button kind="danger" wide busy={send.isPending} onClick={() => send.mutate()}>Alert InterRide</Button></>}
    </Dialog>
  );
}

function Receipt({ id, open, onClose }: { id: string; open: boolean; onClose: () => void }) {
  const r = useQuery({ queryKey: ['receipt', id], queryFn: () => api.receipt(id), enabled: open });
  return (
    <Dialog open={open} onClose={onClose} title="Receipt"><Loaded q={r}>{(x) => <div className="lines receipt"><Line label="Booking" value={x.bookingReference} /><Line label="Payment" value={x.paymentReference} /><Line label="Passenger" value={x.passengerName} /><Line label="Trip" value={x.route} /><Line label="Departure" value={dateTimeLabel(x.departureAt)} /><Line label="Paid" value={dateTimeLabel(x.paidAt)} /><Line label={`${naira(x.farePerSeatKobo)} × ${seatsLabel(x.seats)}`} value={naira(x.fareTotalKobo)} /><Line label="Booking fee" value={naira(x.feeKobo)} /><Line strong label="Total" value={naira(x.totalKobo)} />{x.refundedKobo ? <Line label="Refunded" value={naira(x.refundedKobo)} /> : null}{demo ? null : <Button kind="plain" wide onClick={() => window.print()}>Print</Button>}</div>}</Loaded></Dialog>
  );
}

export function PayPage() {
  const { id = '' } = useParams();
  useTitle('Pay for your seat');
  const q = useBooking(id);
  return <div className="in band"><Loaded q={q}>{(b) => <Pay b={b} />}</Loaded></div>;
}
function Pay({ b }: { b: Booking }) {
  const go = useNavigate();
  const config = useConfig();
  const left = useTimeLeft(b.payBefore);
  const [reference, setReference] = useState<string | null>(null);
  const [wanted, setWanted] = useState(true);
  const { data: wallet, isError: walletFailed } = useWallet(b.can.pay);
  // Part of the wallet may already be set aside for this booking, from an earlier try.
  const spendable = wallet?.status === 'active' ? walletPart(b.totalKobo, wallet.balanceKobo + wallet.creditKobo + b.fromWalletKobo) : 0;
  const fromWallet = wanted ? spendable : 0;
  const pay = useAction(async () => {
    const { payment, checkoutUrl } = await api.initializePayment({ bookingId: b.id, useWallet: fromWallet > 0 });
    // No checkout means that the wallet paid for everything.
    if (!checkoutUrl) void go(`/payment?reference=${payment.reference}`);
    else if (demo) setReference(payment.reference);
    else window.location.assign(checkoutUrl);
  });
  const c = config.data?.cancellation;
  if (!b.can.pay) return <Empty title={b.status === 'expired' ? 'The seat hold has ended' : 'Nothing to pay here'} body={b.status === 'expired' ? 'Payment was not completed in time. You can book the ride again if seats are left.' : 'This booking isn’t waiting for payment.'}><ButtonLink to={b.status === 'expired' ? `/trips/${b.trip.id}` : `/bookings/${b.id}`}>{b.status === 'expired' ? 'See the ride' : 'Open booking'}</ButtonLink></Empty>;
  return (
    <div className="split">
      <div className="stack"><h1>Pay for your {b.seats === 1 ? 'seat' : 'seats'}<small>{route(b.trip)}, {dateTimeLabel(b.trip.departureAt)}</small></h1>
        {b.payBefore ? <Notice tone="wait" title={`Held for you for ${countdown(left)}`}>Pay before then, or {b.seats === 1 ? 'the seat goes' : 'the seats go'} back on sale.</Notice> : null}
        <Card><Timeline trip={b.trip} /><DriverBlock driver={b.trip.driver} trip={b.trip} /></Card>
        {c ? <Card><h2>If you cancel</h2><p>{c.fullRefundHoursBefore} hours or more before departure, the whole fare comes back. Later than that, {c.lateRefundPercent}% of it. The booking fee {c.feeRefundable ? 'comes back too' : 'is not refunded'}.</p></Card> : null}</div>
      <aside><Card className="deal"><h2>Your total</h2><PriceLines b={b} />
        {spendable && !reference ? <Tick checked={wanted} onChange={setWanted}>Use {naira(spendable)} from my wallet</Tick> : null}
        {fromWallet ? <div className="lines"><Line label="From your wallet" value={naira(fromWallet)} /><Line strong label="Left to pay" value={naira(b.totalKobo - fromWallet)} /></div> : null}
        <Problem of={pay.error} />
        {reference ? <DemoCheckout reference={reference} done={() => void go(`/payment?reference=${reference}`)} />
          : <><Button wide icon="lock" busy={pay.isPending} disabled={!wallet && !walletFailed} onClick={() => pay.mutate()}>{fromWallet === b.totalKobo ? 'Pay from my wallet' : `Pay ${naira(b.totalKobo - fromWallet)}`}</Button>{fromWallet === b.totalKobo ? null : <p className="muted">You pay on Paystack’s secure page. InterRide never sees your card.</p>}</>}</Card></aside>
    </div>
  );
}

/** A reference is for a booking or for money added to the wallet. The server knows which. */
async function lookUp(reference: string) {
  try {
    return { payment: await api.payment(reference) };
  } catch (e) {
    if (!(e instanceof AppError) || e.code !== 'NOT_FOUND') throw e;
    return { topUp: await api.topUp(reference) };
  }
}

/** Where the gateway sends people back to. The server alone says whether money arrived. */
export function PaymentResult() {
  useTitle('Payment');
  const [q] = useSearchParams();
  const reference = q.get('reference') ?? '';
  const p = useQuery({ queryKey: ['payment', reference], queryFn: () => lookUp(reference), enabled: !!reference, refetchInterval: ({ state: { data } }) => (!data || (data.payment ?? data.topUp).status === 'pending' ? 3000 : false) });
  if (!reference) return <Empty title="No payment to show"><ButtonLink to="/my/bookings">Your bookings</ButtonLink></Empty>;
  return <div className="in band"><Loaded q={p}>{({ payment: x, topUp }) => (x ? <Result bookingId={x.bookingId} status={x.status} reason={x.failureReason} /> : <TopUpResult t={topUp} />)}</Loaded></div>;
}
function TopUpResult({ t }: { t: TopUp }) {
  const slow = useSlow();
  const open = <ButtonLink to="/wallet">Open wallet</ButtonLink>;
  if (t.status === 'failed') return <Empty title="The payment didn’t go through" body="No money was added to your wallet. You can try again.">{open}</Empty>;
  if (t.status === 'pending') return <><Loading /><Empty title="Checking your payment" body={slow ? 'This is taking longer than usual. If you paid, it’s safe to leave: the money will be in your wallet as soon as the bank answers.' : 'Please wait a moment.'}>{slow ? open : null}</Empty></>;
  return <div className="paid"><span><Icon name="check" size={48} /></span><Empty title={`${naira(t.amountKobo)} added`} body="It’s in your wallet, ready for your next ride.">{open}</Empty></div>;
}
function useSlow() {
  const [slow, setSlow] = useState(false);
  useEffect(() => { const t = setTimeout(() => setSlow(true), 20000); return () => clearTimeout(t); }, []);
  return slow;
}
function Result({ bookingId, status, reason }: { bookingId: string; status: string; reason: string | null }) {
  const b = useBooking(bookingId).data;
  const slow = useSlow();
  const open = <ButtonLink to={`/bookings/${bookingId}`}>Open booking</ButtonLink>;
  const again = b?.can.pay ? <ButtonLink to={`/bookings/${bookingId}/pay`}>Try again</ButtonLink> : null;
  if (status === 'failed') return <Empty title="The payment didn’t go through" body={`${reason ?? 'No money was taken for this booking.'} ${b?.can.pay ? 'Your seat is still held, so you can try again.' : 'The seat hold has ended.'}`}>{again ?? open}</Empty>;
  if (status === 'pending' || !b || ['awaiting_payment', 'payment_processing'].includes(b.status)) return <><Loading /><Empty title="Checking your payment" body={slow ? 'This is taking longer than usual. If you paid, it’s safe to leave: we’ll confirm your booking as soon as the bank answers.' : 'Please wait a moment.'}>{slow ? <>{open}{again}</> : null}</Empty></>;
  if (['cancelled', 'expired', 'refund_pending', 'refunded'].includes(b.status)) return <Empty title="Your payment is being returned" body="The seats were no longer free when the payment arrived, so you get everything back.">{open}</Empty>;
  return <div className="paid"><span><Icon name="check" size={48} /></span><Empty title="Your seat is confirmed" body={<>{route(b.trip)}, {dateTimeLabel(b.trip.departureAt)}. Booking {b.reference}. Your boarding code and the plate number are on the booking.</>}>{open}</Empty></div>;
}
