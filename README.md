# Ride2Geda

Private-car seat sharing in Nigeria, with negotiated fares: trips between states, and daily rides in and around Abuja.

- `apps/api`: the backend (NestJS and PostgreSQL), described below.
- `apps/admin`: the admin web console.
- `apps/web`: the public website.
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
under way and a dispute to decide. It also has identity checks with each outcome, bus companies, wallets, a refund
waiting for approval and a chargeback. It prints the sign-ins when it is done. Text messages are printed in the API's log.

To put everything on a test server on the internet, see [deploy/azure](deploy/azure/README.md).

## How it is built

- **One lock.** Every change to a trip, or to the negotiations, bookings, payments, refunds and payouts under it, runs
  in `Db.withTrip`, which locks the trip's row. That is what stops overbooking and double payments. Keep new code inside it.
- **`bookings/lifecycle.ts`** has the state changes several parts share. `bookingActions` in `booking.view.ts` decides
  what each side can do, for the endpoints and for the buttons in the apps.
- **Payments** confirm only after asking the gateway, whatever a webhook or browser says. The ledger records money that
  really moved, and `/admin/reconciliation` compares it with the records.
- **Wallets.** `wallet_entries` is the record, and the totals on `wallets` are kept in step with it. Credit is Ride2Geda's
  gift and expires; balance is the customer's own money. Change either only through `WalletsService`. Reconciliation
  compares the two.
- **Two people** are needed for a wallet change and for a refund above the limit in the settings (`approvals`).
- **Two logs.** `audit_log` says what an admin did and why. `changes` says which fields changed, whoever changed
  them. Database triggers write it, so new code cannot forget it. A new table needs a trigger in a migration
  (`0002_change_log.sql` shows how, and which fields are hidden).
- **Face photos** from a liveness check are encrypted, opened only by the owner and by admins who may see KYC cases (every
  view is logged), and deleted after 30 days. The selfie stays with the verification.
- **`jobs.ts`** ends unpaid holds and old offers, sends refunds, and closes journeys nobody closed. It works from the
  database, so nothing is lost in a restart.
- **Places.** `common/cities.ts` lists cities and the areas around the big ones (`AREAS`). To open short rides around
  another city, add its areas there. Short rides have their own rules, the `local…` settings, so read a rule about a
  trip through `rulesFor`.
- **Rules** such as the fee, payment window and refund percentages are settings an admin can change. Defaults are in
  `common/settings.ts`.

After changing `db/schema.ts`, run `npm run db:generate` and commit the migration.

The tests use databases of their own. In a test file, import the app's own code only after `harness.ts`.

## Before real users

`apps/api/.env.example` lists the settings. Create the first admin with
`ADMIN_PASSWORD=… npm run admin:create -- "Name" name@example.com`.

Not connected yet:

- **Text messages.** Nobody can receive a sign-up code until an SMS provider is added to `Sms` in `common/notify.ts`. The API
  refuses to start in production without one.
- **Push notifications.** Phones register their tokens and notifications are stored and sent to open apps, but nothing
  goes to Firebase yet.
- **Identity checks.** A test provider answers by the number's last four digits: 0000 not found, 1111 no match, 9999
  unavailable, anything else a match. Production refuses it. To connect a real one, extend `IdentityProvider` in
  `identity/provider.ts`. NINs are stored encrypted and only the last four digits are ever shown.
- **Liveness checks** are our own (`LIVENESS_PROVIDER=own`, the default in production). The app takes a photo for each
  movement the server asks for. The server looks for one face, the movements, the same person in every photo and signs of
  a print or a screen, and compares the face with the photo on the ID (`identity/own.provider.ts`, models in
  `models/README.md`). What is plainly wrong fails, what is doubtful goes to an admin, and an admin still approves every
  person. **It cannot catch** somebody who changes the app and feeds it a prepared video or a computer-made face, and a
  good screen may get past the models. Paid services protect the camera itself; to use one, extend `LivenessProvider`.
  Try it with real people before turning on "required". It needs about 350 MB of memory more than the API alone.
- **Adding money to wallets** is off (`walletTopUpsEnabled`) until the licensed partner is settled. Credit and
  promotions work without it.
- **Bus seats** cannot be booked. Companies, buses, terminals and timetables are records for the console only.
- **Object storage.** Documents are encrypted on the server's own disk, so back up that disk, and run one server.
- **Several servers.** Live updates and rate limits are kept in memory. Both need Redis before there is a second server.

For Paystack, set `PAYMENT_GATEWAY=paystack` and the keys, point the dashboard's webhook at
`https://<api>/v1/payments/webhook`, and turn off "Confirm transfers before sending" if payouts should not need a code.
