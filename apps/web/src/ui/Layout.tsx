import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { FEATURED, slug } from '@/lib/routes';
import { api, demo, live, useMe, useSession } from '@/state/session';
import { Icon } from './Icon';
import { Avatar } from './parts';

export const Logo = () => (
  <Link to="/" className="logo" aria-label="Ride2Geda home">
    <svg width="38" height="38" viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" rx="16" fill="#15122d" /><path fill="#bfe925" d="M15.9 54V43.2L31.8 32.3Q33.2 31.3 34.3 30.3Q35.3 29.3 36 28.2Q36.7 27.1 37.1 26Q37.5 24.8 37.5 23.6Q37.5 22.1 36.8 21Q36.1 19.9 34.8 19.3Q33.5 18.7 31.8 18.7Q29.7 18.7 28.4 19.5Q27 20.2 26.3 21.5Q25.6 22.8 25.5 24.3Q25.3 25.7 25.5 27.2L15.6 26.2Q15 21.1 16.8 17.5Q18.7 13.9 22.6 11.9Q26.5 10 32.1 10Q37.1 10 40.7 11.5Q44.2 13.1 46.1 16Q48 18.9 48 23.1Q48 26.1 47.2 28.5Q46.3 30.9 44.7 32.8Q43.1 34.8 40.9 36.5Q38.8 38.2 36.3 39.8L28.1 45.1V45.3L48.6 45.2V54Z" /></svg>
    Ride2Geda
  </Link>
);

function Account() {
  const { signOut } = useSession();
  const me = useMe();
  const go = useNavigate();
  const menu = useRef<HTMLDetailsElement>(null);
  const at = useLocation();
  const notes = useQuery({ queryKey: ['notifications'], queryFn: api.notifications, ...live(30000) });
  useEffect(() => { if (menu.current) menu.current.open = false; }, [at]);
  useEffect(() => {
    const away = (e: Event) => { if (menu.current?.open && !menu.current.contains(e.target as Node)) menu.current.open = false; };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, []);
  const unread = notes.data?.unread ?? 0;
  return (
    <>
      <Link to="/notifications" className="round bell" aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}><Icon name="bell" />{unread ? <i>{unread > 9 ? '9+' : unread}</i> : null}</Link>
      <details className="menu" ref={menu}>
        <summary aria-label="Your account"><Avatar of={{ displayName: me.data?.legalName ?? '·', photoFileId: me.data?.photoFileId ?? null }} size={38} /><Icon name="down" size={16} /></summary>
        <nav>
          <b>{me.data?.legalName}</b>
          <Link to="/my/bookings">Your bookings</Link><Link to="/my/offers">Offers</Link><Link to="/my/trips">Rides you're driving</Link>
          <Link to="/driver">Driver details and payouts</Link><Link to="/wallet">Wallet</Link><Link to="/account">Profile</Link><Link to="/help">Help</Link>
          <button type="button" onClick={() => void signOut().then(() => go('/'))}>Log out</button>
        </nav>
      </details>
    </>
  );
}

export function Layout() {
  const { status } = useSession();
  const at = useLocation();
  useEffect(() => {
    const target = at.hash ? document.getElementById(at.hash.slice(1)) : null;
    if (target) target.scrollIntoView(); else window.scrollTo(0, 0);
  }, [at.pathname, at.hash]);
  return (
    <>
      <a href="#main" className="skip" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>Skip to content</a>
      {demo ? <p className="demobar">Demo: the trips, drivers and payments here are made up.</p> : null}
      <header className="site">
        <div className="in">
          <Logo />
          <nav className="links" aria-label="Main">
            <NavLink to="/search"><Icon name="search" size={20} /><span>Find a ride</span></NavLink>
            <NavLink to="/publish"><Icon name="plus" size={20} /><span>Offer a ride</span></NavLink>
          </nav>
          <div className="who">{status === 'signed-in' ? <Account /> : <><Link to="/login" className="btn text">Log in</Link><Link to="/signup" className="btn main small">Sign up</Link></>}</div>
        </div>
      </header>
      <main id="main" tabIndex={-1}><Outlet /></main>
      <footer className="site">
        <div className="in cols">
          <div><Logo /><p>Ride together. Split the cost.</p></div>
          <nav aria-label="Popular rides"><h2>Popular rides</h2>{FEATURED.map((r) => <Link key={slug(r)} to={`/routes/${slug(r)}`}>{r.fromName} to {r.toName}</Link>)}<Link to="/routes">All popular rides</Link></nav>
          <nav aria-label="About Ride2Geda"><h2>Ride2Geda</h2><Link to="/how-it-works">How it works</Link><Link to="/safety">Trust and safety</Link><Link to="/publish">Drive with Ride2Geda</Link><Link to="/help">Help</Link></nav>
          <nav aria-label="Your account"><h2>Your account</h2><Link to="/my/bookings">Your bookings</Link><Link to="/my/offers">Offers</Link><Link to="/my/trips">Your trips as a driver</Link><Link to="/legal">Terms and privacy</Link></nav>
        </div>
      </footer>
    </>
  );
}
