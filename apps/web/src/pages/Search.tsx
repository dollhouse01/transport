import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import type { TripSearchQuery } from '@/api/contract';
import { addDays, dayLabel, naira, parseNaira, watDate, watInstant } from '@/lib/format';
import { api, useConfig } from '@/state/session';
import { Icon } from '@/ui/Icon';
import { Button, ButtonLink, Empty, Loaded, Select, useTitle } from '@/ui/kit';
import { TripCard } from '@/ui/parts';
import { SearchBar } from '@/ui/SearchBar';

const TIMES = [['', '', 'Any time'], ['00:00', '08:00', 'Before 08:00'], ['08:00', '12:00', '08:00 to 12:00'], ['12:00', '17:00', '12:00 to 17:00'], ['17:00', '23:59', 'After 17:00']];
const isDate = (d: string | null): d is string => !!d && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d));

export function SearchPage() {
  const [q, setQ] = useSearchParams();
  const config = useConfig();
  const today = watDate();
  const asked = q.get('date');
  const date = isDate(asked) && asked >= today ? asked : addDays(today, 1);
  const from = q.get('from') ?? '', to = q.get('to') ?? '';
  const seats = Math.min(14, Math.max(1, Math.trunc(Number(q.get('seats'))) || 1));
  const page = Math.max(1, Math.trunc(Number(q.get('page'))) || 1);
  const name = (id: string) => config.data?.cities.find((c) => c.id === id)?.name ?? id;
  const set = (patch: Record<string, string>) => setQ((old) => {
    const next = new URLSearchParams(old);
    for (const [k, v] of Object.entries({ page: '', ...patch })) if (v) next.set(k, v); else next.delete(k);
    return next;
  }, { replace: true, preventScrollReset: true });

  const sort = (['fare', 'rating'] as const).find((s) => s === q.get('sort')) ?? 'departure';
  const time = TIMES.find((t) => t[0] === (q.get('after') ?? '')) ?? TIMES[0];
  const rating = ['4', '4.5'].find((r) => r === q.get('rating')) ?? '';
  const max = parseNaira(q.get('max') ?? '');
  const query: TripSearchQuery = {
    from, to, date, seats, sort, page, pageSize: 20, departAfter: time[0] || undefined, departBefore: time[1] || undefined, minRating: rating ? Number(rating) : undefined,
    maxFareKobo: max || undefined, vehicle: q.get('car')?.slice(0, 50) || undefined,
  };
  const ready = !!from && !!to && from !== to;
  const trips = useQuery({ queryKey: ['search', query], queryFn: () => api.searchTrips(query), enabled: ready });
  const filtered = !!(time[0] || rating || max || query.vehicle);
  useTitle(ready ? `${name(from)} to ${name(to)}` : 'Find a ride');

  if (!ready) return (
    <>
      <section className="top lime"><div className="in"><h1>Where are you going?</h1></div></section>
      <div className="in lift"><SearchBar start={{ from, to, date, seats }} /></div>
      <section className="in band center"><p className="muted">Choose where you’re leaving from and going to, and we’ll show the rides. Or see <Link to="/routes">popular rides</Link>.</p></section>
    </>
  );
  const near = [-1, 0, 1, 2, 3].map((n) => addDays(date, n)).filter((d) => d >= today);
  return (
    <>
      <div className="searchtop"><div className="in"><SearchBar key={`${from}${to}${date}${seats}`} start={{ from, to, date, seats }} keep={q} /></div></div>
      <div className="in results">
        <details className="filters" open={typeof window !== 'undefined' && window.innerWidth > 900}>
          <summary>Sort and filter{filtered ? ' (on)' : ''}<Icon name="down" size={18} /></summary>
          <fieldset className="radios"><legend>Sort by</legend>{([['departure', 'Earliest departure'], ['fare', 'Lowest fare'], ['rating', 'Best rated driver']] as const).map(([v, l]) => <label key={v}><input type="radio" name="sort" checked={sort === v} onChange={() => set({ sort: v === 'departure' ? '' : v })} />{l}</label>)}</fieldset>
          <fieldset className="radios"><legend>Leaving</legend>{TIMES.map((t) => <label key={t[2]}><input type="radio" name="time" checked={time === t} onChange={() => set({ after: t[0] })} />{t[2]}</label>)}</fieldset>
          <Select label="Highest fare" value={q.get('max') ?? ''} onChange={(e) => set({ max: e.target.value })} options={[{ value: '', label: 'Any fare' }, ...[1000, 2000, 3000, 5000, 8000, 10000, 12000, 15000, 20000, 30000].map((n) => ({ value: String(n), label: `Up to ${naira(n * 100)}` }))]} />
          <Select label="Driver rating" value={rating} onChange={(e) => set({ rating: e.target.value })} options={[{ value: '', label: 'Any rating' }, { value: '4', label: '4.0 and up' }, { value: '4.5', label: '4.5 and up' }]} />
          {filtered ? <Button kind="text" onClick={() => set({ after: '', max: '', rating: '', car: '' })}>Clear filters</Button> : null}
        </details>
        <div>
          <nav className="days" aria-label="Nearby dates">{near.map((d) => <button type="button" key={d} aria-current={d === date ? 'date' : undefined} onClick={() => set({ date: d })}>{d === today ? 'Today' : dayLabel(watInstant(d, '12:00'))}</button>)}</nav>
          <Loaded q={trips}>{(found) => (
            <>
              <h1 className="count">{name(from)} to {name(to)}<span>{found.total} {found.total === 1 ? 'ride' : 'rides'}</span></h1>
              {found.items.length ? <div className="stack">{found.items.map((t) => <TripCard key={t.id} trip={t} seats={seats} />)}</div>
                : filtered ? <Empty title="No ride fits those filters" body="Loosen them to see the other rides that day."><Button kind="plain" onClick={() => set({ after: '', max: '', rating: '', car: '' })}>Clear filters</Button></Empty>
                  : <Empty title="No rides that day yet" body="Drivers often publish a day or two ahead. Try a date nearby, or look again later."><Button kind="plain" onClick={() => set({ date: addDays(date, 1) })}>Try the next day</Button><ButtonLink to="/publish" kind="text">Driving this way? Offer a ride</ButtonLink></Empty>}
              {found.total > found.pageSize ? <div className="row center"><Button kind="plain" disabled={page === 1} onClick={() => set({ page: String(page - 1) })}>Earlier results</Button><Button kind="plain" disabled={page * found.pageSize >= found.total} onClick={() => set({ page: String(page + 1) })}>More results</Button></div> : null}
            </>
          )}</Loaded>
        </div>
      </div>
    </>
  );
}
