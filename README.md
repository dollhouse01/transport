# InterRide

Interstate private-car seat sharing in Nigeria, with negotiated fares.

- `apps/api`: the backend (NestJS and PostgreSQL), described below.
- `apps/admin`: the admin web console.
- The mobile app is in [transport_app](https://github.com/dollhouse01/transport_app).

The console and the mobile app build against the [API contract](apps/api/contract/API.md).

## Run the backend

With Docker:

```bash
docker compose up --build -d
docker compose exec api node dist/src/db/seed.js   # demo data
```

Or with Node 22 and a PostgreSQL that has a user, password and database all named `interride`:

```bash
cd apps/api
npm ci
npm run build && npm run db:migrate && npm run db:seed
npm start          # http://localhost:4000/v1/health
npm run dev        # the same, restarting on changes
npm test           # needs a database named interride_test and a user allowed to create databases
```

The demo data has one admin for each role, passengers, drivers, trips for two weeks, offers in every state, a trip
under way and a dispute to decide. It prints the sign-ins when it is done. Text messages are printed in the API's log.

## How it is built

- **One lock.** Every change to a trip, or to the negotiations, bookings, payments, refunds and payouts under it, runs
  in `Db.withTrip`, which locks the trip's row. That is what stops overbooking and double payments. Keep new code inside it.
- **`bookings/lifecycle.ts`** has the state changes several parts share. `bookingActions` in `booking.view.ts` decides
  what each side can do, for the endpoints and for the buttons in the apps.
- **Payments** confirm only after asking the gateway, whatever a webhook or browser says. The ledger records money that
  really moved, and `/admin/reconciliation` compares it with the records.
- **`jobs.ts`** ends unpaid holds and old offers, sends refunds, and closes journeys nobody closed. It works from the
  database, so nothing is lost in a restart.
- **Rules** such as the fee, payment window and refund percentages are settings an admin can change. Defaults are in
  `common/settings.ts`.

After changing `db/schema.ts`, run `npm run db:generate` and commit the migration.

## Before real users

`apps/api/.env.example` lists the settings. Create the first admin with
`ADMIN_PASSWORD=… npm run admin:create -- "Name" name@example.com`.

Not connected yet:

- **Text messages.** Nobody can receive a sign-up code until an SMS provider is added to `Sms` in `common/notify.ts`. The API
  refuses to start in production without one.
- **Push notifications.** Phones register their tokens and notifications are stored and sent to open apps, but nothing
  goes to Firebase yet.
- **Object storage.** Documents are encrypted on the server's own disk, so back up that disk, and run one server.
- **Several servers.** Live updates and rate limits are kept in memory. Both need Redis before there is a second server.

For Paystack, set `PAYMENT_GATEWAY=paystack` and the keys, point the dashboard's webhook at
`https://<api>/v1/payments/webhook`, and turn off "Confirm transfers before sending" if payouts should not need a code.
