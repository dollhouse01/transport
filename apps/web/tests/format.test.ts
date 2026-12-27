import { expect, test } from 'vitest';
import { addDays, countdown, dateTimeLabel, naira, parseNaira, watDate, watInstant } from '@/lib/format';
import { linkFor, safeNext } from '@/lib/links';
import { matchCities } from '@/ui/SearchBar';
import { normalisePhone } from '@/lib/validate';

test('money is shown in naira and read back as kobo', () => {
  expect(naira(1200000)).toBe('₦12,000');
  expect(naira(123456789)).toBe('₦1,234,567.89');
  expect(naira(0)).toBe('₦0');
  expect(parseNaira('₦12,000')).toBe(1200000);
  expect(parseNaira('12.5')).toBeNull();
  expect(parseNaira('-5')).toBeNull();
  expect(parseNaira('')).toBeNull();
});

test('times are Nigerian whatever the phone says', () => {
  expect(watInstant('2026-12-28', '07:00')).toBe('2026-12-28T06:00:00.000Z');
  expect(dateTimeLabel('2026-12-28T06:00:00Z')).toBe('Mon 28 Dec, 07:00');
  expect(watDate('2026-12-28T23:30:00Z')).toBe('2026-12-29');
  expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  expect(countdown(14 * 60000 + 5000)).toBe('14:05');
  expect(countdown(-5)).toBe('0:00');
});

test('phone numbers', () => {
  for (const n of ['0803 123 4567', '+2348031234567', '234-803-123-4567', '8031234567']) expect(normalisePhone(n)).toBe('+2348031234567');
  for (const n of ['', '12345', '0603 123 4567', '+44 7700 900123', '080312345678']) expect(normalisePhone(n)).toBeNull();
});

test('notifications open the right page', () => {
  expect(linkFor({ type: 'offer_countered', data: { negotiationId: 'n' } })).toBe('/offers/n');
  expect(linkFor({ type: 'offer_accepted', data: { negotiationId: 'n', bookingId: 'b' } })).toBe('/bookings/b');
  expect(linkFor({ type: 'message_received', data: { bookingId: 'b' } })).toBe('/bookings/b#messages');
  expect(linkFor({ type: 'trip_updated', data: {} })).toBeNull();
});

test('signing in only leads to a page of this site', () => {
  expect(safeNext('/trips/1?seats=2')).toBe('/trips/1?seats=2');
  for (const bad of [null, '', 'https://bad.test', '//bad.test', '/\\bad.test', 'javascript:alert(1)']) expect(safeNext(bad)).toBe('/');
});

test('cities are found by name or state, best match first', () => {
  const c = (name: string, state: string) => ({ id: name, name, state, metro: null, lat: 0, lng: 0 });
  const all = [c('Abuja', 'FCT'), c('Ado-Ekiti', 'Ekiti'), c('Benin City', 'Edo'), c('Ikere-Ekiti', 'Ekiti')];
  expect(matchCities(all, 'be').map((x) => x.name)).toEqual(['Benin City']);
  expect(matchCities(all, 'ekiti')).toHaveLength(2);
  expect(matchCities(all, 'edo')[0].name).toBe('Benin City');
});
