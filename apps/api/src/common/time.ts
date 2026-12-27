export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export const inFuture = (ms: number) => new Date(Date.now() + ms);
export const ago = (ms: number) => new Date(Date.now() - ms);
export const iso = (value: Date) => value.toISOString();
export const isoOrNull = (value: Date | null) => value?.toISOString() ?? null;
export const earliest = (a: Date, b: Date) => (a < b ? a : b);

/** Nigeria is UTC+1 all year. */
export const lagosTime = (date: string, time = '00:00') => new Date(`${date}T${time}:00+01:00`);
export const lagosDate = (value = new Date()) => new Date(value.getTime() + HOUR).toISOString().slice(0, 10);

/** The first moment of `from` and the first moment after `to`. */
export const lagosRange = (from: string, to: string) => ({
  start: lagosTime(from),
  end: new Date(lagosTime(to).getTime() + DAY),
});
