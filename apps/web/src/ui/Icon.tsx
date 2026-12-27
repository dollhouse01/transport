/** One line-drawn set, 24 by 24. */
const PATHS = {
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14ZM16.2 16.2 21 21',
  swap: 'M4 8h15M15 4l4 4-4 4M20 16H5M9 12l-4 4 4 4',
  to: 'M3 12h18M16 7l5 5-5 5',
  plus: 'M12 5v14M5 12h14', minus: 'M5 12h14', close: 'M6 6l12 12M18 6 6 18', check: 'm5 12.5 4.5 4.5L19 7.5',
  right: 'm9 5 7 7-7 7', left: 'm15 5-7 7 7 7', down: 'm5 9 7 7 7-7',
  user: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM4.5 20c.8-3.6 3.8-5.5 7.5-5.5s6.7 1.9 7.5 5.5',
  bell: 'M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15ZM10 21h4',
  shield: 'M12 3 5 5.5v5.5c0 4.6 2.9 8 7 10 4.1-2 7-5.4 7-10V5.5ZM9 12l2.2 2.2L15.2 10',
  car: 'M4 16.5v-4l2-5.5h12l2 5.5v4ZM4 12.5h16M6 16.5V19M18 16.5V19M7.5 14.5h1M15.5 14.5h1',
  bag: 'M5 8h14v12H5ZM9 8V5h6v3M9 12v4M15 12v4',
  chat: 'M4 5h16v11H11l-4.5 4V16H4Z', lock: 'M6 11h12v9H6ZM8.5 11V8a3.5 3.5 0 0 1 7 0v3',
  coins: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16ZM9 16V8l6 8V8M7.5 11h9M7.5 13.2h9',
  alert: 'M12 4 3 20h18ZM12 10v4.5M12 17.2v.1', calendar: 'M4 6h16v14H4ZM4 10h16M8 3.5V7M16 3.5V7', camera: 'M4 8h4l1.5-2.5h5L16 8h4v11H4ZM12 10.5a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z',
} as const;
export type IconName = keyof typeof PATHS;
export const Icon = ({ name, size = 22 }: { name: IconName; size?: number }) => (
  <svg className="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={PATHS[name]} /></svg>
);
export const Star = () => <svg className="star" width="15" height="15" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="m12 2.5 2.9 6.2 6.8.8-5 4.6 1.3 6.7-6-3.3-6 3.3 1.3-6.7-5-4.6 6.8-.8Z" /></svg>;
