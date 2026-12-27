# InterRide web console

The administration dashboard for InterRide (section 4.8 of the requirements document): verification, users, trips, negotiations, bookings, payments, support, analytics, settings and the audit log. Passengers and drivers use the mobile app.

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
