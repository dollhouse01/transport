import { useQueries } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { addDays, naira, watDate } from '@/lib/format';
import { BENUE, slug, WITHIN, type PopularRoute } from '@/lib/routes';
import { api } from '@/state/session';
import { Icon, type IconName } from '@/ui/Icon';
import { ButtonLink, useTitle } from '@/ui/kit';
import { SearchBar } from '@/ui/SearchBar';
import { Faq, useRules } from './Info';

/** The launch routes as on the posters, each with what tomorrow really offers. Nothing is claimed until the answer is in. */
function Panel({ title, about, list, green }: { title: string; about: string; list: PopularRoute[]; green?: boolean }) {
  const date = addDays(watDate(), 1);
  const found = useQueries({ queries: list.map((r) => ({ queryKey: ['search', 'popular', r.from, r.to, date], queryFn: () => api.searchTrips({ from: r.from, to: r.to, date, sort: 'fare' as const, pageSize: 1 }), staleTime: 300000 })) });
  return (
    <section className={`panel navy ${green ? 'green' : ''}`}><h2>{title}</h2><p>{about}</p>
      <ul>{list.map((r, i) => {
        const cheapest = found[i].data?.items[0];
        return <li key={slug(r)}><Link to={`/search?from=${r.from}&to=${r.to}&date=${date}&seats=1`}><b>{r.fromName}<Icon name="to" size={24} /><span className="sr">to</span>{r.toName}</b><span>{cheapest ? `from ${naira(cheapest.farePerSeatKobo)}` : r.hours}</span></Link></li>;
      })}</ul></section>
  );
}

const TALK = [['You offer', 9500, 'me'], ['Musa asks', 11000, 'them'], ['You offer', 10200, 'me'], ['Musa accepts', 10200, 'done']] as const;
/** Plays the exchange once when the page opens; every step stays on screen. */
function Haggle() {
  const [n, setN] = useState<number>(TALK.length);
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || n >= TALK.length) return;
    const t = setTimeout(() => setN(n + 1), 1100);
    return () => clearTimeout(t);
  }, [n]);
  return (
    <div className="haggle">
      <header><div><b>Abuja to Makurdi</b><span>Listed at ₦12,000 per seat</span></div><button type="button" className="btn plain small" onClick={() => setN(1)}>Replay</button></header>
      <ol>{TALK.map(([who, fare, side], i) => <li key={i} className={side} data-on={i < n}><span>{who}</span><b>{naira(fare * 100)}</b>{side === 'done' ? <Icon name="check" size={20} /> : null}</li>)}</ol>
      <p>An example. Nothing is agreed until one of you accepts.</p>
    </div>
  );
}

const WHY: [IconName, string, string][] = [
  ['coins', 'You settle the fare', 'Book at the listed price, or offer your own. Nothing is agreed until both of you say yes.'],
  ['shield', 'Every driver is checked', 'We review each driver’s ID, licence and selfie, and the car’s registration, insurance and roadworthiness.'],
  ['lock', 'Your money waits for you', 'You pay online to hold your seat. The driver is paid after the journey, not before.'],
];

export function Home() {
  useTitle('Ride2Geda: ride together, split the cost');
  const rules = useRules();
  return (
    <>
      <section className="hero">
        <div className="in"><h1>Ride together. Split the cost.</h1><p>Share a private car around Abuja, or between Abuja and Benue, at a fare you agree with the driver.</p><SearchBar /></div>
      </section>
      <div className="in panels">
        <Panel title="Within Abuja." about="Daily rides around town and its environs." list={WITHIN.slice(0, 6)} />
        <Panel title="Abuja to Benue and back." about="Heading home or back to work? Share the journey." list={BENUE} green />
      </div>
      <section className="in band why">{WHY.map(([icon, title, body]) => <div key={title}><Icon name={icon} size={34} /><h2>{title}</h2><p>{body}</p></div>)}</section>
      <section className="green">
        <div className="in band two">
          <div><h2>The listed price is only the start</h2><p>Send the driver an offer from {rules.minOfferPercent}% of the listed fare upwards. They can accept, decline or come back with a price of their own. When you agree, your seat is held for {rules.paymentWindowMinutes} minutes while you pay.</p><ButtonLink to="/how-it-works" kind="lime">See how it works</ButtonLink></div>
          <Haggle />
        </div>
      </section>
      <section className="in band two drive">
        <div className="seats" aria-hidden="true"><SeatPlan /></div>
        <div><h2>Driving there anyway? Fill your empty seats</h2><p>Publish your trip in a few minutes, choose who rides from the offers you get, and let your passengers share the cost of fuel.</p>
          <ul className="ticks"><li>You set the fare and the pickup point</li><li>Passengers pay online before you leave</li><li>A boarding code shows you have the right person</li></ul>
          <ButtonLink to="/publish">Offer a ride</ButtonLink></div>
      </section>
      <section className="in band tight"><div className="headrow"><h2>Good to know</h2><Link to="/help">Visit the help page</Link></div><Faq first={6} /></section>
    </>
  );
}

/** The car from above: driver's seat, and three seats to fill. */
const SeatPlan = () => (
  <svg viewBox="0 0 520 300">
    <rect width="520" height="300" rx="28" fill="#bfe925" /><path d="M0 236h520v36a28 28 0 0 1-28 28H28a28 28 0 0 1-28-28Z" fill="#a9d113" />
    <g fill="#15122d"><rect x="112" y="42" width="60" height="20" rx="8" /><rect x="346" y="42" width="60" height="20" rx="8" /><rect x="112" y="238" width="60" height="20" rx="8" /><rect x="346" y="238" width="60" height="20" rx="8" /></g>
    <path d="M58 150c0-62 26-96 84-98h238c56 2 88 34 88 98s-32 96-88 98H142c-58-2-84-36-84-98Z" fill="#0b5d46" />
    <path d="M160 74h206c10 22 14 48 14 76s-4 54-14 76H160c-8-22-12-48-12-76s4-54 12-76Z" fill="#084634" />
    <path d="M382 84c24 8 36 32 36 66s-12 58-36 66c8-42 8-90 0-132ZM144 88c-18 10-26 32-26 62s8 52 26 62c-6-40-6-84 0-124Z" fill="#cfeae0" />
    {([[300, 88, 0], [300, 162, 1], [190, 84, 1], [190, 168, 1]] as const).map(([x, y, free], i) => (
      <g key={i} transform={`translate(${x} ${y})`}><rect width="52" height="50" rx="12" fill={free ? '#bfe925' : '#e9efe6'} /><rect x="-10" y="3" width="16" height="44" rx="7" fill={free ? '#a9d113' : '#c9d6cc'} />
        {free ? <path d="M28 16v18M19 25h18" stroke="#15122d" strokeWidth="4" strokeLinecap="round" /> : <circle cx="28" cy="25" r="11" fill="#15122d" />}</g>
    ))}
    <circle cx="372" cy="113" r="16" fill="none" stroke="#e9efe6" strokeWidth="5" />
    <path d="M456 98c8 4 12 12 12 20h-10ZM456 202c8-4 12-12 12-20h-10Z" fill="#fff3c2" />
  </svg>
);
