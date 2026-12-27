import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { Link, Navigate, useLocation } from 'react-router';
import type { Booking, FilePurpose, PublicDriver, PublicUser, Trip } from '@/api/contract';
import { dayLabel, naira, seatsLabel, spell, timeLabel } from '@/lib/format';
import { selfieBy } from '@/lib/liveness';
import { api, demo, live, useConfig, useSession } from '@/state/session';
import { useAction } from '@/state/useAction';
import { FaceCheckField } from './FaceCheck';
import { Icon, Star } from './Icon';
import { Button, Chip, Dialog, Line, Loading, Notice, Problem } from './kit';

export const route = (t: Pick<Trip, 'origin' | 'destination'>) => `${t.origin.name} to ${t.destination.name}`;
export const carLabel = (v: { make: string; model: string; year: number }) => `${v.make} ${v.model} ${v.year}`;
export function duration(t: Pick<Trip, 'departureAt' | 'estimatedArrivalAt'>) {
  const min = Math.round((Date.parse(t.estimatedArrivalAt) - Date.parse(t.departureAt)) / 60000);
  return spell(min);
}

export function Avatar({ of: u, size = 44 }: { of: Pick<PublicUser, 'displayName' | 'photoFileId'>; size?: number }) {
  const photo = useQuery({ queryKey: ['file', u.photoFileId], queryFn: () => api.fileUrl(u.photoFileId!), enabled: !!u.photoFileId, staleTime: Infinity });
  const [broken, setBroken] = useState(false);
  const style = { width: size, height: size, fontSize: size / 2.4 };
  return photo.data && !broken ? <img className="avatar" src={photo.data} alt="" style={style} onError={() => setBroken(true)} /> : <span className="avatar" style={style} aria-hidden="true">{u.displayName.slice(0, 1).toUpperCase()}</span>;
}
export const Rating = ({ of: u }: { of: PublicUser }) => (u.rating !== null ? <span className="rating"><Star />{u.rating.toFixed(1)}</span> : <span className="muted">New</span>);

/** Departure over arrival, joined by a line. */
export function Timeline({ trip, places }: { trip: Trip; places?: boolean }) {
  return (
    <ol className={`timeline ${places ? 'places' : ''}`}>
      <li><time dateTime={trip.departureAt}>{timeLabel(trip.departureAt)}</time><div><b>{trip.origin.name}</b><span>{trip.pickup.name}</span></div></li>
      {places ? trip.stops.map((s) => <li key={s.cityId} className="stop"><time /><div><b>{s.place.name}</b><span>Stop on the way</span></div></li>) : null}
      <li><time dateTime={trip.estimatedArrivalAt}>{timeLabel(trip.estimatedArrivalAt)}</time><div><b>{trip.destination.name}</b><span>{trip.dropoff.name}</span></div></li>
      <li className="len" aria-label={`Takes about ${duration(trip)}`}>{duration(trip)}</li>
    </ol>
  );
}

export function TripCard({ trip, seats = 1 }: { trip: Trip; seats?: number }) {
  return (
    <Link className="card trip" to={`/trips/${trip.id}${seats > 1 ? `?seats=${seats}` : ''}`}>
      <div className="top"><Timeline trip={trip} /><div className="price"><b>{naira(trip.farePerSeatKobo)}</b><span>per seat</span></div></div>
      <div className="foot">
        <Avatar of={trip.driver} size={36} />
        <div><b>{trip.driver.displayName}</b><Rating of={trip.driver} /></div>
        <span className="car">{carLabel(trip.vehicle)}</span>
        {trip.driver.idVerified && trip.vehicle.verified ? <span className="ok"><Icon name="shield" size={18} />Verified</span> : null}
        <span className={`left ${trip.seatsAvailable <= 2 ? 'few' : ''}`}>{seatsLabel(trip.seatsAvailable)} left</span>
      </div>
    </Link>
  );
}

export function DriverBlock({ driver, trip }: { driver: PublicDriver; trip: Trip }) {
  return (
    <div className="driver">
      <Avatar of={driver} size={60} />
      <div><h3>{driver.displayName}</h3><p><Rating of={driver} /> · {driver.completedTrips} {driver.completedTrips === 1 ? 'trip' : 'trips'} completed</p></div>
      <div className="chips">
        {driver.idVerified ? <Chip label="ID verified" /> : null}
        {driver.licenceVerified ? <Chip label="Licence verified" /> : null}
        {trip.vehicle.verified ? <Chip label="Vehicle checked" /> : null}
      </div>
    </div>
  );
}

export const PriceLines = ({ b }: { b: Pick<Booking, 'farePerSeatKobo' | 'seats' | 'fareTotalKobo' | 'feeKobo' | 'totalKobo'> }) => (
  <div className="lines">
    <Line label={`${naira(b.farePerSeatKobo)} × ${seatsLabel(b.seats)}`} value={naira(b.fareTotalKobo)} />
    <Line label="Booking fee" value={naira(b.feeKobo)} />
    <Line strong label="Total" value={naira(b.totalKobo)} />
  </div>
);

/** One line for a booking, offer or trip in the person's own lists. */
export const RowCard = ({ to, trip, chip, children }: { to: string; trip: Trip; chip: { label: string; tone: string }; children: ReactNode }) => (
  <Link to={to} className="card rowcard">
    <div className="date"><b>{dayLabel(trip.departureAt).split(' ')[1]}</b><span>{dayLabel(trip.departureAt).split(' ')[2]}</span></div>
    <div className="what"><h3>{route(trip)}</h3><p>{dayLabel(trip.departureAt)}, {timeLabel(trip.departureAt)} · {children}</p></div>
    <Chip {...chip} /><Icon name="right" size={18} />
  </Link>
);

/** Asks for a reason, then for the go-ahead. */
export function ReasonDialog({ open, onClose, title, body, children, reasons, confirm, busy, error, onConfirm }: {
  open: boolean; onClose: () => void; title: string; body?: ReactNode; children?: ReactNode; reasons: string[]; confirm: string; busy: boolean; error: unknown; onConfirm: (reason: string) => void;
}) {
  const [reason, setReason] = useState('');
  return (
    <Dialog {...{ open, onClose, title }}>
      {body ? <p>{body}</p> : null}
      <fieldset className="radios"><legend>Why?</legend>{reasons.map((r) => <label key={r}><input type="radio" name="reason" checked={r === reason} onChange={() => setReason(r)} />{r}</label>)}</fieldset>
      {children}
      <Problem of={error} />
      <Button kind="danger" wide disabled={!reason} busy={busy} onClick={() => onConfirm(reason)}>{confirm}</Button>
    </Dialog>
  );
}

type Who = 'passenger' | 'driver';
/** Around a form that takes a selfie, for when this person must take it in the app. */
export function UnlessInApp({ who, children }: { who: Who; children: ReactNode }) {
  const config = useConfig().data;
  return config && selfieBy(config, who) === 'app'
    ? <Notice tone="wait" title="Do this check in the Ride2Geda app">It includes a face check, which {who === 'driver' ? 'drivers do' : 'you do'} in the app. Log in there with the same phone number, and the result shows here too.</Notice>
    : children;
}

/** In front of the camera where that is open to this person. An ordinary photo is for when it is not, or when the server takes one too. */
export function SelfieField({ who, value, onChange, error }: { who: Who; value?: string; onChange: (id: string) => void; error?: boolean }) {
  const config = useConfig().data;
  const [plain, setPlain] = useState(false);
  if (config && selfieBy(config, who) === 'camera' && !plain) return (
    <div><FaceCheckField value={value} onChange={onChange} error={error} />{config.livenessRequired || value ? null : <Button kind="text" onClick={() => setPlain(true)}>No camera? Send a photo instead</Button>}</div>
  );
  return <FileField label="Selfie" purpose="selfie" hint="Your face, in good light, without a cap or sunglasses" value={value} onChange={onChange} error={error} />;
}

/** Uploads at once, so a slow connection shows up here and not on the last button. */
export function FileField({ label, purpose, value, onChange, hint, error }: { label: string; purpose: FilePurpose; value?: string | null; onChange: (id: string) => void; hint?: string; error?: boolean }) {
  const upload = useAction((f: File) => api.upload(f, purpose), (f) => onChange(f.id));
  return (
    <div>
      <label className={`file ${value ? 'done' : ''} ${error && !value ? 'bad' : ''}`}>
        <Icon name={value ? 'check' : 'camera'} />
        <span><b>{label}</b><small>{upload.isPending ? 'Uploading…' : value ? 'Added. Choose again to replace it.' : hint ?? 'A clear photo or PDF, up to 10 MB'}</small></span>
        <input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" disabled={upload.isPending} onChange={(e) => { const f = e.target.files?.[0]; if (f) upload.mutate(f); e.target.value = ''; }} />
      </label>
      <Problem of={upload.error} />
    </div>
  );
}

/** Visible only without a server: stands in for the other person, the bank or a reviewer. */
export function DemoControl({ title, hint, run }: { title: string; hint: string; run: (d: NonNullable<typeof demo>) => Promise<unknown> }) {
  const go = useAction(() => run(demo!));
  if (!demo) return null;
  return <div className="demo"><p><b>Demo.</b> {hint}</p><Button kind="plain" busy={go.isPending} onClick={() => go.mutate()}>{title}</Button></div>;
}

/** Stands in for the gateway's own payment page. */
export function DemoCheckout({ reference, done }: { reference: string; done: () => void }) {
  return <><DemoControl title="The payment goes through" hint="On the live site, Paystack’s secure page opens here." run={(d) => d.demoSettlePayment(reference, true).then(done)} /><Button kind="text" wide onClick={() => void demo!.demoSettlePayment(reference, false).then(done)}>The payment fails</Button></>;
}

export const useBooking = (id: string) => useQuery({ queryKey: ['booking', id], queryFn: () => api.booking(id), ...live() });

/** Sends people without a sign-in to the sign-in page, and back here afterwards. */
export function SignedIn({ children }: { children: ReactNode }) {
  const { status } = useSession();
  const at = useLocation();
  if (status === 'loading') return <Loading />;
  if (status === 'signed-out') return <Navigate to={`/login?next=${encodeURIComponent(at.pathname + at.search)}`} replace />;
  return children;
}
