import { renderToString } from 'react-dom/server';
import { StaticRouter } from 'react-router';
import { App } from './App';
import { findRoute } from './lib/routes';
import { makeClient } from './state/session';

export { STATIC_PATHS } from './lib/routes';
export const render = (path: string) => renderToString(<StaticRouter location={path}><App client={makeClient()} /></StaticRouter>);

const PAGES: Record<string, [string, string]> = {
  '/': ['InterRide: share a ride between Nigerian cities', 'Book a seat in a verified driver’s private car between Nigerian cities, and agree the fare between you.'],
  '/how-it-works': ['How InterRide works', 'How to book a seat, agree a fare with the driver, pay online, and offer your own empty seats.'],
  '/safety': ['Trust and safety on InterRide', 'What InterRide checks about drivers and cars, and what to do before you travel.'],
  '/help': ['InterRide help', 'Answers about booking, offers, payment, cancelling and driving with InterRide.'],
  '/routes': ['Popular rides on InterRide', 'Shared rides between Abuja, Lagos, Kaduna, Jos, Enugu, Port Harcourt and more.'],
  '/publish': ['Offer a ride on InterRide', 'Driving to another city? Offer your empty seats and share the cost of fuel.'],
  '/legal': ['InterRide terms and privacy', 'InterRide’s terms of service and privacy policy.'],
};
export function describe(path: string): [title: string, description: string] {
  const r = findRoute(path.split('/')[2]);
  return r ? [`${r.fromName} to ${r.toName} rides | InterRide`, `Share a ride from ${r.fromName} to ${r.toName}, ${r.hours} by road. Book a seat with a verified driver, or offer your own price.`] : PAGES[path];
}
