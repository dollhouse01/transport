import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { ROUTES, slug } from '@/lib/routes';
import { api, demo, live, useMe, useSession } from '@/state/session';
import { Icon } from './Icon';
import { Avatar } from './parts';

export const Logo = () => (
  <Link to="/" className="logo" aria-label="InterRide home">
    <svg width="34" height="34" viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" rx="18" fill="#0b6b4f" /><path d="M18 48V36a10 10 0 0 1 10-10h8a10 10 0 0 0 10-10" fill="none" stroke="#fff" strokeWidth="6" strokeLinecap="round" /><circle cx="18" cy="47" r="7" fill="#f2b705" /><circle cx="46" cy="17" r="7" fill="#fff" /></svg>
    InterRide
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
          <div><Logo /><p>Seats in private cars between Nigerian cities, at a fare you agree.</p></div>
          <nav aria-label="Popular rides"><h2>Popular rides</h2>{ROUTES.slice(0, 6).map((r) => <Link key={slug(r)} to={`/routes/${slug(r)}`}>{r.fromName} to {r.toName}</Link>)}<Link to="/routes">All popular rides</Link></nav>
          <nav aria-label="About InterRide"><h2>InterRide</h2><Link to="/how-it-works">How it works</Link><Link to="/safety">Trust and safety</Link><Link to="/publish">Drive with InterRide</Link><Link to="/help">Help</Link></nav>
          <nav aria-label="Your account"><h2>Your account</h2><Link to="/my/bookings">Your bookings</Link><Link to="/my/offers">Offers</Link><Link to="/my/trips">Your trips as a driver</Link><Link to="/legal">Terms and privacy</Link></nav>
        </div>
      </footer>
    </>
  );
}
