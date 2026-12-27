import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import type { CreateTicketRequest } from '@/api/contract';
import { addDays, dateTimeLabel, watDate } from '@/lib/format';
import { AREAS, BENUE, findRoute, ROUTES, slug, WITHIN, type PopularRoute } from '@/lib/routes';
import { api, useConfig, useSession } from '@/state/session';
import { refundRule } from '@/lib/rules';
import { useAction } from '@/state/useAction';
import { Icon } from '@/ui/Icon';
import { Area, Button, ButtonLink, Card, Chip, Field, Loading, Notice, Problem, Select, useTitle } from '@/ui/kit';
import { TripCard } from '@/ui/parts';
import { SearchBar } from '@/ui/SearchBar';
import { NotFound } from './NotFound';

/** The platform's starting settings, used until the ones in force have loaded. An admin can change them. */
const START = {
  paymentWindowMinutes: 15, maxCounterOffers: 3, minOfferPercent: 50, cancellation: { fullRefundHoursBefore: 24, lateRefundPercent: 50, feeRefundable: false },
  local: { paymentWindowMinutes: 10, cancellation: { fullRefundHoursBefore: 1, lateRefundPercent: 50, feeRefundable: false } },
};
export type Rules = typeof START;
/** "15 minutes", and the other number too where short rides differ. */
const holdTime = ({ paymentWindowMinutes: far, local }: Rules) => `${far} minutes${local.paymentWindowMinutes === far ? '' : ` (${local.paymentWindowMinutes} on a ride within Abuja)`}`;
export const useRules = (): Rules => useConfig().data ?? START;

const faq = (rules: Rules): [string, string][] => [
  ['Where can I ride?', `Around Abuja: ${AREAS}. And between Abuja and Makurdi, Gboko or Otukpo, both ways.`],
  ['How do I book a ride?', 'Search your route and date, open a ride, and either book at the listed fare or send an offer. Once you pay online, your seat is confirmed and you get a boarding code.'],
  ['How does the fare negotiation work?', `You send a price per seat. The driver accepts, declines or sends a counteroffer, and you can do the same. There are at most ${rules.maxCounterOffers} counteroffers between you, and an offer that nobody answers runs out.`],
  ['Does sending an offer hold my seat?', `No. Your seat is held once you both agree, for ${holdTime(rules)}, while you pay. Until then other passengers can book it.`],
  ['What if I need to cancel?', `Between Abuja and Benue: ${refundRule(rules.cancellation)} Within Abuja: ${refundRule(rules.local.cancellation)} You see the exact amount before you confirm.`],
  ['What if the driver cancels?', 'You get everything back, including the booking fee.'],
  ['When does the driver get paid?', 'After the journey is completed. If something goes wrong, report it and the driver’s payment is held until our team has decided.'],
  ['What do I need to drive?', 'A government ID, a valid driver’s licence, a selfie, and your car’s registration, insurance and roadworthiness certificate. Our team reviews them before you can publish.'],
];
export const Faq = ({ first }: { first?: number }) => <div className="faq">{faq(useRules()).slice(0, first).map(([q, a]) => <details key={q}><summary>{q}<Icon name="plus" size={20} /></summary><p>{a}</p></details>)}</div>;

const ride = (hold: string) => [['Search', 'Pick your places and date. Compare departure times, cars, ratings and fares.'], ['Agree the fare', 'Book at the listed price, or send an offer and settle it with the driver.'], ['Pay online', `Your seat is held for ${hold}. Once your payment is confirmed, it’s yours.`], ['Travel', 'Match the plate number, read out your boarding code, and confirm when you arrive.']];
const DRIVE = [['Get verified', 'Send your ID, licence and car papers once. Our team reviews them.'], ['Publish your trip', 'Say where, when, how many seats and what you’d like per seat.'], ['Choose your passengers', 'Accept, counter or decline each offer. Paid passengers appear on your trip.'], ['Drive and get paid', 'Check each boarding code, drive safely, and your payout follows once the trip is done.']];
const Steps = ({ of }: { of: string[][] }) => <ol className="steps">{of.map(([t, b]) => <li key={t}><h3>{t}</h3><p>{b}</p></li>)}</ol>;

export function HowItWorks() {
  useTitle('How it works');
  return (
    <>
      <section className="top lime"><div className="in"><h1>How Ride2Geda works</h1><p>One car, one journey, and a fare that both of you agree to.</p></div></section>
      <section className="in band"><h2>When you ride</h2><Steps of={ride(holdTime(useRules()))} /><ButtonLink to="/search">Find a ride</ButtonLink></section>
      <section className="soft"><div className="in band"><h2>When you drive</h2><Steps of={DRIVE} /><ButtonLink to="/publish">Offer a ride</ButtonLink></div></section>
      <section className="in band"><h2>Questions</h2><Faq /></section>
    </>
  );
}

export function Safety() {
  useTitle('Trust and safety');
  const before = ['Check that the plate number and car match your booking. The plate appears once you have paid.', 'Read out your boarding code only when you are at the right car.', 'Meet at the public pickup point, not at a home address.', 'Tell someone your route and booking reference, and add an emergency contact to your profile.'];
  return (
    <>
      <section className="top lime"><div className="in"><h1>Know who you’re travelling with</h1><p>What we check, and what to do yourself before you set off.</p></div></section>
      <section className="in band two">
        <div><h2>What our team checks</h2><ul className="ticks big"><li>The driver’s government ID and a selfie</li><li>Their driver’s licence, and when it runs out</li><li>The car’s registration, insurance and roadworthiness</li><li>Reviews that only completed journeys can leave</li></ul><p className="muted">A check tells you the papers were in order. It can’t promise how someone drives.</p></div>
        <div><h2>Before you get in</h2><ul className="ticks big">{before.map((x) => <li key={x}>{x}</li>)}</ul></div>
      </section>
      <section className="red"><div className="in band two"><div><h2>In danger? Call 112</h2><p>112 is Nigeria’s emergency number. Then use the SOS button on your booking, which marks your report as urgent for our team.</p></div><div><h2>Something else went wrong?</h2><p>Use “Report a problem” on the booking. The driver’s payment is held while we look into it.</p></div></div></section>
    </>
  );
}

function Tickets() {
  const tickets = useQuery({ queryKey: ['tickets'], queryFn: api.tickets });
  const [f, setF] = useState<CreateTicketRequest>({ category: 'complaint', subject: '', description: '' });
  const [tried, setTried] = useState(false);
  const send = useAction(() => api.createTicket(f), () => { setF({ category: 'complaint', subject: '', description: '' }); setTried(false); });
  return (
    <div className="two">
      <Card><h2>Write to us</h2>
        <form className="stack" onSubmit={(e) => { e.preventDefault(); setTried(true); if (f.subject.trim().length >= 3 && f.description.trim().length >= 10) send.mutate(); }}>
          <Select label="What is it about?" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value as CreateTicketRequest['category'] })} options={[{ value: 'complaint', label: 'A trip or a person' }, { value: 'payment', label: 'A payment or refund' }, { value: 'incident', label: 'An accident or incident' }, { value: 'other', label: 'Something else' }]} />
          <Field label="Subject" maxLength={120} value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} error={tried && f.subject.trim().length < 3 ? 'Add a short subject.' : null} />
          <Area label="What happened?" maxLength={2000} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} error={tried && f.description.trim().length < 10 ? 'Tell us a little more about what happened.' : null} />
          <Problem of={send.error} />{send.isSuccess ? <Notice title={`We have your message, ${send.data.reference}`}>You’ll see our answer here.</Notice> : null}
          <Button type="submit" busy={send.isPending}>Send</Button>
        </form></Card>
      <div><h2>Your messages to us</h2>{tickets.isPending ? <Loading /> : tickets.data?.items.length ? tickets.data.items.map((t) => (
        <Card key={t.id}><div className="headrow"><b>{t.subject}</b><Chip label={{ open: 'Open', in_review: 'In review', resolved: 'Resolved', closed: 'Closed' }[t.status]} tone={t.status === 'resolved' ? 'good' : 'plain'} /></div><p className="muted">{t.reference} · {dateTimeLabel(t.createdAt)}</p>{t.resolution ? <Notice title="Our answer">{t.resolution}</Notice> : null}</Card>
      )) : <p className="muted">Nothing yet.</p>}</div>
    </div>
  );
}
export function Help() {
  useTitle('Help');
  const { status } = useSession();
  return (
    <>
      <section className="top lime"><div className="in"><h1>How can we help?</h1><p>Most answers are here. If yours isn’t, write to us.</p></div></section>
      <section className="in band"><Faq /></section>
      <section className="soft"><div className="in band">{status === 'signed-in' ? <Tickets /> : <div className="headrow"><div><h2>Need a person?</h2><p>Log in so that we can see your booking and answer you.</p></div><ButtonLink to="/login?next=/help">Log in to write to us</ButtonLink></div>}</div></section>
    </>
  );
}

const GROUPS: [string, PopularRoute[]][] = [['Within Abuja', WITHIN], ['Abuja to Benue and back', BENUE]];
export function RouteList() {
  useTitle('Popular rides');
  return (
    <>
      <section className="top lime"><div className="in"><h1>Popular rides</h1><p>Within Abuja and its environs, and between Abuja and Benue.</p></div></section>
      {GROUPS.map(([title, list]) => <section key={title} className="in band tight"><h2>{title}</h2><div className="grid three">{list.map((r) => <Link key={slug(r)} to={`/routes/${slug(r)}`} className="routecard"><span className="ends"><b>{r.fromName}</b><i aria-label="to" /><b>{r.toName}</b></span><span className="meta">{r.hours} by road</span></Link>)}</div></section>)}
    </>
  );
}
export function RoutePage() {
  const r = findRoute(useParams().slug);
  useTitle(r ? `${r.fromName} to ${r.toName} rides` : 'Popular rides');
  const date = addDays(watDate(), 1);
  const trips = useQuery({ queryKey: ['search', r?.from, r?.to, date], queryFn: () => api.searchTrips({ from: r!.from, to: r!.to, date }), enabled: !!r });
  if (!r) return <NotFound />;
  const back = ROUTES.find((x) => x.from === r.to && x.to === r.from);
  return (
    <>
      <section className="top lime"><div className="in"><h1>{r.fromName} to {r.toName}</h1><p>{r.about} Allow {r.hours}.</p></div></section>
      <div className="in lift"><SearchBar key={slug(r)} start={{ from: r.from, to: r.to }} /></div>
      <section className="in band narrow"><h2>Leaving tomorrow</h2>
        {trips.isPending ? <Loading /> : trips.data?.items.length ? <div className="stack">{trips.data.items.slice(0, 5).map((t) => <TripCard key={t.id} trip={t} />)}</div> : <p>No rides are listed for tomorrow yet. Try another date above.</p>}
        {back ? <p><Link to={`/routes/${slug(back)}`}>Going the other way? {back.fromName} to {back.toName}</Link></p> : null}
      </section>
    </>
  );
}

export function Legal() {
  useTitle('Terms and privacy');
  return <section className="in band narrow"><h1>Terms and privacy</h1><Notice tone="wait" title="Not published yet">Ride2Geda’s Terms of Service and Privacy Policy are still being written. They will be here before the service opens to the public.</Notice></section>;
}
