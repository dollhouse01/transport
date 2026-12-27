import { useEffect, useId, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useNavigate } from 'react-router';
import type { City } from '@/api/contract';
import { addDays, watDate } from '@/lib/format';
import { ROUTES } from '@/lib/routes';
import { useConfig } from '@/state/session';
import { Icon } from './Icon';

const plain = (s: string) => s.toLowerCase().replace(/[^a-z ]/g, ' ').trim();
const LAUNCH = new Set(ROUTES.flatMap((r) => [r.from, r.to]));
export function matchCities(cities: City[], text: string) {
  const q = plain(text);
  // Nothing typed yet: the places we feature come first.
  if (!q) return [...cities.filter((c) => LAUNCH.has(c.id)), ...cities.filter((c) => !LAUNCH.has(c.id))];
  const starts = cities.filter((c) => plain(c.name).startsWith(q));
  return [...starts, ...cities.filter((c) => !starts.includes(c) && (plain(c.name).includes(q) || plain(c.state).startsWith(q) || plain(c.metro ?? '').startsWith(q)))];
}

/** A text box that only ends on a city from the list. `value` is the city's id. */
export function CityField({ label, value, onChange, error, placeholder = 'Area or city' }: { label: string; value: string; onChange: (id: string) => void; error?: string | null; placeholder?: string }) {
  const id = useId();
  const config = useConfig();
  const cities = config.data?.cities ?? [];
  const chosen = cities.find((c) => c.id === value);
  /** What is being typed; null while the box just shows the choice. */
  const [text, setText] = useState<string | null>(null);
  const [at, setAt] = useState(0);
  const list = matchCities(cities, text ?? '').slice(0, 60);
  const open = text !== null;
  const pick = (c?: City) => { if (c) onChange(c.id); setText(null); };
  const keys = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (!open) setText(''); setAt((i) => Math.max(0, Math.min(list.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))); }
    else if (e.key === 'Enter' && open) { e.preventDefault(); pick(list[at]); }
    else if (e.key === 'Escape') setText(null);
  };
  useEffect(() => { if (open) document.getElementById(`${id}-${at}`)?.scrollIntoView({ block: 'nearest' }); }, [at, open, id]);
  return (
    <div className={`field city ${error ? 'bad' : ''}`}>
      <label htmlFor={id}>{label}</label>
      <input id={id} role="combobox" aria-expanded={open} aria-controls={`${id}-l`} aria-autocomplete="list" aria-activedescendant={open && list.length ? `${id}-${at}` : undefined} aria-invalid={!!error || undefined}
        autoComplete="off" placeholder={chosen && open ? chosen.name : placeholder} value={text ?? chosen?.name ?? ''} onFocus={() => { setText(''); setAt(0); }} onClick={() => setText((t) => t ?? '')}
        onChange={(e) => { setText(e.target.value); setAt(0); }} onKeyDown={keys}
        onBlur={() => { const exact = text ? cities.find((c) => plain(c.name) === plain(text)) : undefined; pick(exact); }} />
      {open ? (
        <ul id={`${id}-l`} role="listbox" aria-label={label}>
          {list.map((c, i) => <li key={c.id} id={`${id}-${i}`} role="option" aria-selected={i === at} onPointerDown={(e) => e.preventDefault()} onClick={() => { pick(c); (document.activeElement as HTMLElement | null)?.blur(); }}><b>{c.name}</b><span>{c.metro ? `${cities.find((m) => m.id === c.metro)?.name ?? c.state} area` : c.state}</span></li>)}
          {!list.length ? <li className="none">{config.isPending ? 'Loading places…' : config.isError ? 'The places could not be loaded.' : 'We don’t go there yet'}</li> : null}
        </ul>
      ) : null}
      {error ? <p className="err">{error}</p> : null}
    </div>
  );
}

export interface Search { from: string; to: string; date: string; seats: number }
export function SearchBar({ start, keep }: { start?: Partial<Search>; keep?: URLSearchParams }) {
  const go = useNavigate();
  const today = watDate();
  const [s, setS] = useState<Search>({ from: '', to: '', date: addDays(today, 1), seats: 1, ...start });
  const [tried, setTried] = useState(false);
  const same = !!s.from && s.from === s.to;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (!s.from || !s.to || same) return;
    const q = new URLSearchParams(keep);
    Object.entries({ ...s, date: s.date || today }).forEach(([k, v]) => q.set(k, String(v)));
    void go(`/search?${q}`);
  };
  return (
    <form className="searchbar" role="search" aria-label="Find a ride" onSubmit={submit} noValidate>
      <CityField label="Leaving from" value={s.from} onChange={(from) => setS({ ...s, from })} error={tried && !s.from ? 'Choose a place.' : null} />
      <button type="button" className="round swap" aria-label="Swap places" onClick={() => setS({ ...s, from: s.to, to: s.from })}><Icon name="swap" size={18} /></button>
      <CityField label="Going to" value={s.to} onChange={(to) => setS({ ...s, to })} error={tried && !s.to ? 'Choose a place.' : tried && same ? 'Choose a different place.' : null} />
      <div className="field"><label htmlFor="when">Date</label><input id="when" type="date" min={today} value={s.date} onChange={(e) => setS({ ...s, date: e.target.value })} /></div>
      <div className="field"><label htmlFor="who">Passengers</label><span className="select"><select id="who" value={s.seats} onChange={(e) => setS({ ...s, seats: Number(e.target.value) })}>{[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n} {n === 1 ? 'passenger' : 'passengers'}</option>)}</select><Icon name="down" size={16} /></span></div>
      <button className="btn main go"><Icon name="search" size={20} />Search</button>
    </form>
  );
}
