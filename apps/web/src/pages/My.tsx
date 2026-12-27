import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet } from 'react-router';
import { agoLabel, naira, seatsLabel } from '@/lib/format';
import { linkFor } from '@/lib/links';
import { bookingLook, isActive, negotiationLook, tripLook } from '@/lib/status';
import { api, live, useMe } from '@/state/session';
import { useAction } from '@/state/useAction';
import { Button, ButtonLink, Card, Chip, Empty, Field, Loaded, Notice, Problem, useTitle } from '@/ui/kit';
import { Avatar, FileField, RowCard } from '@/ui/parts';
import { normalisePhone, isEmail } from '@/lib/validate';

export const MyLayout = () => <div className="in band narrow"><h1>Your rides</h1><nav className="tabs" aria-label="Your rides"><NavLink to="/my/bookings">Bookings</NavLink><NavLink to="/my/offers">Offers</NavLink><NavLink to="/my/trips">Driving</NavLink></nav><Outlet /></div>;

const Group = ({ title, children }: { title: string; children: React.ReactNode[] }) => (children.length ? <section className="stack"><h2>{title}</h2>{children}</section> : null);

export function MyBookings() {
  useTitle('Your bookings');
  const q = useQuery({ queryKey: ['bookings'], queryFn: api.bookings, ...live() });
  return <Loaded q={q}>{({ items }) => {
    const row = (b: (typeof items)[number]) => <RowCard key={b.id} to={`/bookings/${b.id}`} trip={b.trip} chip={bookingLook[b.status]}>{seatsLabel(b.seats)}, {naira(b.totalKobo)}</RowCard>;
    return items.length ? <><Group title="Coming up">{items.filter((b) => isActive(b.status)).map(row)}</Group><Group title="Earlier">{items.filter((b) => !isActive(b.status)).map(row)}</Group></> : <Empty title="No bookings yet" body="Find a ride and your booking will be here."><ButtonLink to="/search">Find a ride</ButtonLink></Empty>;
  }}</Loaded>;
}

export function MyOffers() {
  useTitle('Your offers');
  const mine = useQuery({ queryKey: ['negotiations', 'passenger'], queryFn: () => api.negotiations('passenger'), ...live() });
  const theirs = useQuery({ queryKey: ['negotiations', 'driver'], queryFn: () => api.negotiations('driver'), ...live() });
  const both = { data: mine.data && theirs.data && [...theirs.data.items, ...mine.data.items], error: mine.error ?? theirs.error, refetch: () => { void mine.refetch(); void theirs.refetch(); } };
  return <Loaded q={both}>{(items) => {
    const row = (n: (typeof items)[number]) => <RowCard key={n.id} to={`/offers/${n.id}`} trip={n.trip} chip={negotiationLook(n)}>{n.myRole === 'driver' ? `${n.passenger.displayName} wants` : 'You asked for'} {seatsLabel(n.seats)}, now at {naira(n.currentAmountPerSeatKobo)}</RowCard>;
    return items.length ? <><Group title="Waiting for you">{items.filter((n) => n.turn === n.myRole).map(row)}</Group><Group title="Waiting for them">{items.filter((n) => n.turn && n.turn !== n.myRole).map(row)}</Group><Group title="Closed">{items.filter((n) => !n.turn).map(row)}</Group></> : <Empty title="No offers yet" body="Open a ride and offer the driver your own price."><ButtonLink to="/search">Find a ride</ButtonLink></Empty>;
  }}</Loaded>;
}

export function MyTrips() {
  useTitle('Rides you’re driving');
  const q = useQuery({ queryKey: ['my-trips'], queryFn: api.myTrips, ...live() });
  return <Loaded q={q}>{({ items }) => {
    const row = (t: (typeof items)[number]) => <RowCard key={t.id} to={`/drive/${t.id}`} trip={t} chip={tripLook[t.status]}>{t.seatsTotal - t.seatsAvailable} of {seatsLabel(t.seatsTotal)} taken, {naira(t.farePerSeatKobo)} each</RowCard>;
    const over = (s: string) => ['completed', 'cancelled'].includes(s);
    return items.length ? <><Group title="Coming up">{items.filter((t) => !over(t.status)).reverse().map(row)}</Group><Group title="Earlier">{items.filter((t) => over(t.status)).map(row)}</Group></> : <Empty title="You haven’t published a ride" body="Offer your empty seats on a journey you’re making anyway."><ButtonLink to="/publish">Offer a ride</ButtonLink></Empty>;
  }}</Loaded>;
}

export function Notifications() {
  useTitle('Notifications');
  const q = useQuery({ queryKey: ['notifications'], queryFn: api.notifications, ...live(30000) });
  const read = useAction(api.markNotificationsRead);
  /** Which ones were new when the page opened, so they stay marked while being read. */
  const [fresh, setFresh] = useState<string[] | null>(null);
  useEffect(() => {
    if (!q.data || fresh) return;
    setFresh(q.data.items.filter((n) => !n.readAt).map((n) => n.id));
    if (q.data.unread) read.mutate();
  }, [q.data, fresh, read]);
  return (
    <div className="in band narrow"><h1>Notifications</h1><Loaded q={q}>{({ items }) => items.length ? <ul className="notes">{items.map((n) => {
      const body = <><b>{n.title}</b><p>{n.body}</p><small>{agoLabel(n.createdAt)}</small></>;
      const to = linkFor(n);
      return <li key={n.id} className={!n.readAt || fresh?.includes(n.id) ? 'new' : ''}>{to ? <Link to={to}>{body}</Link> : <div>{body}</div>}</li>;
    })}</ul> : <Empty title="Nothing yet" body="Answers to your offers and news about your trips will be here." />}</Loaded></div>
  );
}

export function Profile() {
  useTitle('Profile');
  const me = useMe();
  return <div className="in band narrow"><h1>Profile</h1><Loaded q={me}>{(m) => <ProfileForm m={m} />}</Loaded></div>;
}
function ProfileForm({ m }: { m: NonNullable<ReturnType<typeof useMe>['data']> }) {
  const [f, setF] = useState({ email: m.email ?? '', name: m.emergencyContact?.name ?? '', phone: m.emergencyContact?.phone ?? '', relationship: m.emergencyContact?.relationship ?? '' });
  const [tried, setTried] = useState(false);
  const contact = !!(f.name.trim() || f.phone.trim());
  const errors = { email: !f.email.trim() || isEmail(f.email) ? null : 'Check the email address.', name: contact && !f.name.trim() ? 'Add their name.' : null, phone: contact && !normalisePhone(f.phone) ? 'Enter a Nigerian mobile number.' : null };
  const photo = useAction((photoFileId: string) => api.updateMe({ photoFileId }));
  const save = useAction(() => api.updateMe({ email: f.email.trim() || null, emergencyContact: contact ? { name: f.name.trim(), phone: normalisePhone(f.phone)!, relationship: f.relationship.trim() || undefined } : null }));
  return (
    <form className="stack" noValidate onSubmit={(e) => { e.preventDefault(); setTried(true); if (Object.values(errors).every((x) => !x)) save.mutate(); }}>
      <Card><div className="driver"><Avatar of={{ displayName: m.legalName, photoFileId: m.photoFileId }} size={72} /><div><h2>{m.legalName}</h2><p className="muted">{m.phone}{m.phoneVerified ? ', verified' : ''}</p></div></div>
        <FileField label="Your photo" purpose="profile_photo" value={m.photoFileId} onChange={(id) => photo.mutate(id)} hint="Helps drivers and passengers find each other" /><Problem of={photo.error} />
        <Field label="Email" type="email" autoComplete="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} error={tried ? errors.email : null} hint="Payment receipts are sent here." /></Card>
      <Card><h2>Emergency contact</h2><p className="muted">Someone InterRide’s team can call if something goes wrong on a trip.</p>
        <Field label="Name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} error={tried ? errors.name : null} /><Field label="Mobile number" type="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} error={tried ? errors.phone : null} /><Field label="Relationship (optional)" value={f.relationship} onChange={(e) => setF({ ...f, relationship: e.target.value })} /></Card>
      <Problem of={save.error} />{save.isSuccess ? <Notice title="Saved" /> : null}<Button type="submit" busy={save.isPending}>Save</Button>
      <p>Driving? <Link to="/driver">Your driver details and payouts</Link> <Chip label={{ approved: 'Verified', pending: 'Under review', not_submitted: 'Not started', needs_update: 'Needs an update', rejected: 'Not approved', expired: 'Expired', suspended: 'Suspended' }[m.driverStatus]} tone={m.driverStatus === 'approved' ? 'good' : 'plain'} /></p>
    </form>
  );
}
