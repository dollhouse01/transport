# Ride2Geda web console

The administration dashboard for Ride2Geda. Passengers and drivers use the mobile app.

| Area | What it holds |
|---|---|
| Operations | Overview, live tracker with a map, trips (long ones and short rides around one city, each with its own rules in Settings), bookings (each with a step-by-step timeline), negotiations |
| People | Customers, drivers, vehicles, the KYC desk with NIN and other register checks, papers about to expire |
| Bus companies | Companies, their buses and drivers, terminals, the timetable. Seats on buses are not sold yet. |
| Money | Payments, refunds, chargebacks, driver payouts, reconciliation, wallets and credit, approvals, promotions |
| Care and safety | Support, risk flags, reviews, announcements |
| Insight and control | Analytics, administrators and roles, audit log (who did what), change log (what each record was before), settings |

Lists can be filtered and downloaded as CSV files, and the search box finds any record.

## Run it

Needs Node 22.

```bash
cd apps/admin
npm install
npm run dev        # http://localhost:3001, on built-in sample data
```

To use the real API, create `.env.local`:

```
INTERRIDE_API_URL=http://localhost:4000/v1
```

On a server, also set these two, or every administrator shares one sign-in limit and one address in the audit log:

```
WEB_SERVER_KEY=   # the same value as in the API, at least 32 characters
TRUST_PROXY=1     # how many proxies (load balancer, nginx) stand in front of the console
```

| Command | What it does |
|---|---|
| `npm test` | Unit tests |
| `npm run typecheck` | Types |
| `npm run build && npm start` | Production build. It needs `INTERRIDE_API_URL`, and HTTPS in front of it, because the sign-in cookie is only sent over HTTPS. |

`INTERRIDE_DEMO=true` turns on sample data, where anyone can sign in without a password. Never set it on a public server. `INTERRIDE_API_URL` wins when both are set.

## How it works

- Next.js, rendered on the server. The browser never talks to the API: pages and server actions call it with the administrator's token, which stays in an HTTP-only cookie.
- `src/lib/api/contract.ts` lists every API call the console makes. `http.ts` sends them to the API; `demo/` answers them from sample data.
- `src/lib/api/interride-api.ts` is an unchanged copy of `apps/api/contract/interride-api.ts`. When the contract changes, copy it again and run `npm run typecheck`.
- `src/lib/permissions.ts` copies the role table in the contract's `API.md`. It decides what is shown; the API decides what is allowed.
- Money is whole kobo everywhere except in what people read and type, which is naira (`src/lib/format.ts`). Times are shown in Nigerian time.
- Credit, balance corrections and refunds above the limit in Settings wait on the Approvals page. Whoever asked can't approve.
- A register check records an answer and decides nothing: a person approves or refuses. Until an identity provider is connected, checks use the API's test provider and the page says so.
- The KYC case shows how the selfie was taken, what Ride2Geda's own face check doubted, and whether it was done on the website, where it is easier to fool. A passed check never approves anyone. Its photos are opened only when asked for, because each opening is written to the audit log.
- Live pages ask the server again every 20 to 30 seconds. The browser has no socket, because that would need the token. Opening the route a vehicle travelled is written to the audit log, so it is loaded only when asked for.
- The map (`src/lib/nigeria.json`) is drawn by the console from Natural Earth's public domain state outlines. No map service sees where anyone is.
- Two-step sign-in is under "Your sign-in". On sample data the code is always 123456.
- The look comes from the launch posters: colours are at the top of `src/app/globals.css`, the typeface is Bricolage Grotesque (headings and logo). Settings such as `INTERRIDE_API_URL`, the API's header names and the contract file keep the project's first name, because the API uses them too.
