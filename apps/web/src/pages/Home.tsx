import { useQueries } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { addDays, naira, watDate } from '@/lib/format';
import { ROUTES, slug } from '@/lib/routes';
import { api } from '@/state/session';
import { Icon, type IconName } from '@/ui/Icon';
import { ButtonLink, useTitle } from '@/ui/kit';
import { Scene } from '@/ui/Scene';
import { SearchBar } from '@/ui/SearchBar';
import { Faq, useRules } from './Info';

/** What tomorrow really offers on each route. Nothing is shown for a route until the answer is in. */
function PopularRides() {
  const date = addDays(watDate(), 1);
  const list = ROUTES.slice(0, 6);
  const found = useQueries({ queries: list.map((r) => ({ queryKey: ['search', 'popular', r.from, r.to, date], queryFn: () => api.searchTrips({ from: r.from, to: r.to, date, sort: 'fare' as const, pageSize: 1 }), staleTime: 300000 })) });
  return (
    <div className="grid three">
      {list.map((r, i) => {
        const day = found[i].data;
        return (
          <Link key={slug(r)} to={`/search?from=${r.from}&to=${r.to}&date=${date}&seats=1`} className="routecard">
            <span className="ends"><b>{r.fromName}</b><i aria-label="to" /><b>{r.toName}</b></span>
            <span className="meta">{day?.items[0] ? <><strong>from {naira(day.items[0].farePerSeatKobo)}</strong>{day.total} {day.total === 1 ? 'ride' : 'rides'} tomorrow</> : <>{r.hours} by road</>}</span>
          </Link>
        );
      })}
    </div>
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
  useTitle('InterRide: share a ride between Nigerian cities');
  const rules = useRules();
  return (
    <>
      <section className="hero">
        <Scene />
        <div className="in"><h1>Going to another city? Share the ride.</h1><p>Book a seat in a verified driver’s private car, and agree the fare between you.</p></div>
      </section>
      <div className="in lift"><SearchBar /></div>
      <section className="in band why">{WHY.map(([icon, title, body]) => <div key={title}><Icon name={icon} size={34} /><h2>{title}</h2><p>{body}</p></div>)}</section>
      <section className="in band tight"><div className="headrow"><h2>Where people are going</h2><Link to="/routes">See all popular rides</Link></div><PopularRides /></section>
      <section className="green">
        <div className="in band two">
          <div><h2>The listed price is only the start</h2><p>Send the driver an offer from {rules.minOfferPercent}% of the listed fare upwards. They can accept, decline or come back with a price of their own. When you agree, your seat is held for {rules.paymentWindowMinutes} minutes while you pay.</p><ButtonLink to="/how-it-works" kind="gold">See how it works</ButtonLink></div>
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
    <rect width="520" height="300" rx="28" fill="#ffe08a" /><path d="M0 236h520v36a28 28 0 0 1-28 28H28a28 28 0 0 1-28-28Z" fill="#f2b705" />
    <g fill="#1f2629"><rect x="112" y="42" width="60" height="20" rx="8" /><rect x="346" y="42" width="60" height="20" rx="8" /><rect x="112" y="238" width="60" height="20" rx="8" /><rect x="346" y="238" width="60" height="20" rx="8" /></g>
    <path d="M58 150c0-62 26-96 84-98h238c56 2 88 34 88 98s-32 96-88 98H142c-58-2-84-36-84-98Z" fill="#0b6b4f" />
    <path d="M160 74h206c10 22 14 48 14 76s-4 54-14 76H160c-8-22-12-48-12-76s4-54 12-76Z" fill="#0a5741" />
    <path d="M382 84c24 8 36 32 36 66s-12 58-36 66c8-42 8-90 0-132ZM144 88c-18 10-26 32-26 62s8 52 26 62c-6-40-6-84 0-124Z" fill="#cfeae0" />
    {([[300, 88, 0], [300, 162, 1], [190, 84, 1], [190, 168, 1]] as const).map(([x, y, free], i) => (
      <g key={i} transform={`translate(${x} ${y})`}><rect width="52" height="50" rx="12" fill={free ? '#ffd34d' : '#e9efe6'} /><rect x="-10" y="3" width="16" height="44" rx="7" fill={free ? '#f2b705' : '#c9d6cc'} />
        {free ? <path d="M28 16v18M19 25h18" stroke="#14201b" strokeWidth="4" strokeLinecap="round" /> : <circle cx="28" cy="25" r="11" fill="#3a2a25" />}</g>
    ))}
    <circle cx="372" cy="113" r="16" fill="none" stroke="#e9efe6" strokeWidth="5" />
    <path d="M456 98c8 4 12 12 12 20h-10ZM456 202c8-4 12-12 12-20h-10Z" fill="#fff3c2" />
  </svg>
);
