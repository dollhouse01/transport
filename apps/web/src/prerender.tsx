import { renderToString } from 'react-dom/server';
import { StaticRouter } from 'react-router';
import { App } from './App';
import { findRoute } from './lib/routes';
import { makeClient } from './state/session';

export { STATIC_PATHS } from './lib/routes';
export const render = (path: string) => renderToString(<StaticRouter location={path}><App client={makeClient()} /></StaticRouter>);

const PAGES: Record<string, [string, string]> = {
  '/': ['Ride2Geda: ride together, split the cost', 'Shared rides within Abuja, and between Abuja and Makurdi, Gboko and Otukpo. Book a seat with a verified driver, or offer your own fare.'],
  '/how-it-works': ['How Ride2Geda works', 'How to book a seat, agree a fare with the driver, pay online, and offer your own empty seats.'],
  '/safety': ['Trust and safety on Ride2Geda', 'What Ride2Geda checks about drivers and cars, and what to do before you travel.'],
  '/help': ['Ride2Geda help', 'Answers about booking, offers, payment, cancelling and driving with Ride2Geda.'],
  '/routes': ['Popular rides on Ride2Geda', 'Shared rides around Kubwa, Nyanya, Lugbe, Wuse and more, and between Abuja and Benue.'],
  '/publish': ['Offer a ride on Ride2Geda', 'Driving to work or going home to Benue? Offer your empty seats and share the cost of fuel.'],
  '/legal': ['Ride2Geda terms and privacy', 'Ride2Geda’s terms of service and privacy policy.'],
};
export function describe(path: string): [title: string, description: string] {
  const r = findRoute(path.split('/')[2]);
  return r ? [`${r.fromName} to ${r.toName} rides | Ride2Geda`, `Share a ride from ${r.fromName} to ${r.toName}, ${r.hours} by road. Book a seat with a verified driver, or offer your own price.`] : PAGES[path];
}
