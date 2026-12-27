# Ride2Geda API, v1.1

Types for every request and reply are in [`interride-api.ts`](interride-api.ts). Copy that file into your client; it has no imports and no runtime code.

- Base URL: `http://localhost:4000/v1` in development. All paths below are under `/v1`, except the realtime socket.
- Send `Authorization: Bearer <accessToken>`. App tokens and admin tokens are different and do not work on each other's endpoints.
- Bodies are JSON, except `POST /files`.
- Success is 200, or 201 for a `POST` that creates something. `—` below means 204 with no body.
- Errors are always `ApiError`. Use `error.code` in code and `error.message` on screen. Status: 400 validation, 401 sign in again (refresh first), 403 not allowed, 404 not found **or not yours**, 409 the current state does not allow it, 429 too many tries, 502 payment gateway trouble.
- Calls are limited per minute: signed-in calls by account, public ones such as sign-in by address. A web server that calls for its visitors sends `X-InterRide-Server-Key` (the API's `WEB_SERVER_KEY`) and `X-InterRide-Client-IP` (the visitor's address) on every call, or all its visitors count as one. The address must come from your own proxy, never from a header the visitor can set. Never send the key to a browser or an app.
- `POST /bookings`, `/wallet/top-ups`, `/negotiations`, `/negotiations/:id/offers`, `/negotiations/:id/accept` and `/payments/initialize` accept an `Idempotency-Key` header (any unique text up to 100 characters). Send the same key when retrying after a lost connection, and you get the first reply again instead of a second booking.

## Public

| Endpoint | Request | Reply |
|---|---|---|
| `GET /health` | | `{ status: "ok" }` |
| `GET /config` | | `PublicConfig` |
| `GET /trips/search` | `TripSearchQuery` | `Page<Trip>` |
| `GET /trips/:id` | | `Trip` (a draft or cancelled trip only for its driver and passengers) |
| `GET /users/:id/reviews` | `PageQuery` | `Page<Review>` |

`PublicConfig.cities` has cities and areas. An area such as Kubwa has `metro: "abuja"`, so you can group them; Suleja and Mararaba have it too, although they are in other states. A trip between two places around the same big city has `scope: "local"`; every other trip is `"intercity"` and must cross a state line. Local trips use the rules in `PublicConfig.local` (fee, lowest offer, times and cancellation), intercity trips the ones at the top level. Choose by `Trip.scope` when you show a total or a refund rule before a booking.

Search takes any two places. A big city also finds trips from or to its areas, so Abuja to Makurdi finds a trip that starts in Kubwa. On an intercity search an area also finds trips that only name its city.

## Sign-in

| Endpoint | Request | Reply |
|---|---|---|
| `POST /auth/register` | `RegisterRequest` | `OtpSentResponse` |
| `POST /auth/resend-otp` | `{ phone }` | `OtpSentResponse` |
| `POST /auth/verify-otp` | `VerifyOtpRequest` | `Session` |
| `POST /auth/login` | `LoginRequest` | `Session`, or 403 `PHONE_NOT_VERIFIED`: call resend-otp |
| `POST /auth/refresh` | `RefreshRequest` | `Session` |
| `POST /auth/logout` | `RefreshRequest` | — |
| `POST /auth/forgot-password` | `{ phone }` | `OtpSentResponse` (the same reply whether or not the number is known) |
| `POST /auth/reset-password` | `ResetPasswordRequest` | `Session`; signs out every other device |

An access token lasts 15 minutes and a refresh token 30 days. A refresh token works once. If the reply is lost, send the same token again within a minute: it works until the new token has been used, and only the last reply counts. Any other reuse closes the whole sign-in, so make sure only one refresh runs at a time.

## Profile, files, notifications, support

| Endpoint | Request | Reply |
|---|---|---|
| `GET /me` | | `Me` |
| `PATCH /me` | `UpdateMeRequest` | `Me` |
| `POST /files` | multipart `file`, `purpose` | `FileRef` |
| `GET /files/:id` | | the file. Owner only, except profile photos. Admins use `/admin/files/:id` |
| `POST /devices` | `RegisterDeviceRequest` | — |
| `DELETE /devices/:token` | | — |
| `GET /notifications` | `PageQuery` | `NotificationList` |
| `POST /notifications/read` | `{ ids?: Id[] }`, all when left out | — |
| `POST /support/tickets` | `CreateTicketRequest` | `Ticket` |
| `GET /support/tickets` | `PageQuery` | `Page<Ticket>` |
| `GET /support/tickets/:id` | | `Ticket` |

## Liveness check for passengers and drivers

| Endpoint | Request | Reply |
|---|---|---|
| `POST /liveness-checks` | `StartLivenessRequest` | `LivenessCheck` with the steps to show; 429 `LIVENESS_LIMIT` after 5 failed tries in 24 hours |
| `POST /liveness-checks/:id/photos` | multipart: one `photos` file for each step, in order (JPEG, PNG or WebP, at most 3 MB each) | `LivenessCheck` with the result |
| `GET /liveness-checks/:id` | | `LivenessCheck`; for when the reply above was lost |

1. Ask for consent on its own screen, before the camera opens, then start the check.
2. Show each step, and take the photo while the movement is held. Send all photos together within 5 minutes. The answer usually takes about 5 seconds, and at most a minute or so when many people check at once.
3. On `passed` or `unavailable`, send `selfieFileId` with `POST /kyc` or `POST /drivers/verification`, within 7 days. `unavailable` means an admin will look. On `failed`, show why and start a new check.

Sending the photos again returns the first result. When `PublicConfig.livenessRequired` is on, any other selfie is refused with 409 `LIVENESS_REQUIRED`. The photos are encrypted and deleted after 30 days; the selfie stays with the verification.

What a photo needs: the shorter side at least 480 pixels (768 × 1024 is good), the face at least 100 pixels wide and sharp, nobody else close by, and not mirrored. Compared with the first photo, which looks straight ahead:

| Step | Clear | Goes to an admin | Fails |
|---|---|---|---|
| `turn_left`, `turn_right` | 18° or more | 10° to 18° | less, or the other way |
| `nod` | 11° lower or more | 6° to 11° | less |
| `blink` | eyes shut | half shut | open |
| `smile` | a plain smile, when the first photo has none | a slight smile, or smiling in both | none |

Ask for a little more than "clear": a turn of about 25°, a nod of about 15°. Past 45° the face gets hard to compare. The first photo should have open eyes and no smile.

A check started from a browser (its request has an `Origin` or `Sec-Fetch-Site` header) or passed on by a server that knows `WEB_SERVER_KEY` is marked as done on the website. The app must not send those headers. Somebody with a program of their own can leave them out, so `app` is a hint and no proof. `PublicConfig.webLiveness` says who may: `nobody` (starting one answers 409 `LIVENESS_REQUIRED`), `passengers` (the default; a driver's does not count when the check is required) or `everyone`.

While `LivenessCheck.test` is true, the test provider answers: a check passes, except: the same photo sent twice fails with `steps_not_followed`, and accounts whose phone number ends in 1111 fail with `not_live` and in 9999 get `unavailable`.

## Identity check (KYC) for passengers

| Endpoint | Request | Reply |
|---|---|---|
| `GET /kyc` | | `CustomerKyc` |
| `POST /kyc` | `SubmitKycRequest` | `CustomerKyc`; resubmitting sends it back to `pending` |

Optional unless `PublicConfig.customerKycRequired` is on. Then offers and bookings answer 403 `KYC_REQUIRED` until it is approved. An approved driver counts as approved here too.

## Wallet

| Endpoint | Request | Reply |
|---|---|---|
| `GET /wallet` | `PageQuery` | `MyWallet` |
| `POST /wallet/redeem` | `RedeemRequest` | `MyWallet`; a promotion code, once per customer |
| `POST /wallet/top-ups` | `TopUpRequest` | `TopUpResponse`; 409 `WALLET_TOP_UPS_OFF` unless `walletTopUpsEnabled` |
| `GET /wallet/top-ups/:reference` | | `TopUp`; asks the gateway when still pending |

Send `useWallet: true` to `POST /payments/initialize` to spend credit first, then balance. When that covers everything the booking is confirmed at once and `checkoutUrl` is empty. Otherwise the card pays the rest, and if the booking lapses unpaid the wallet gets its part back. A refund gives back the card's part first and the wallet's part last, each to where it came from, unless the passenger asks for `refundTo: "wallet"`.

## Drivers and vehicles

| Endpoint | Request | Reply |
|---|---|---|
| `GET /drivers/verification` | | `DriverVerification` |
| `POST /drivers/verification` | `SubmitDriverVerificationRequest` | `DriverVerification`; resubmitting sends it back to `pending` |
| `GET /vehicles` | | `Vehicle[]` |
| `POST /vehicles` | `VehicleRequest` | `Vehicle` |
| `GET /vehicles/:id` | | `Vehicle` |
| `PATCH /vehicles/:id` | `UpdateVehicleRequest` | `Vehicle` |
| `GET /banks` | | `Bank[]` |
| `GET /drivers/bank-account` | | `BankAccount \| null` |
| `PUT /drivers/bank-account` | `BankAccountRequest` | `BankAccount`; the account name comes from the bank |
| `GET /drivers/earnings` | `PageQuery` | `DriverEarnings` |

## Trips

| Endpoint | Request | Reply |
|---|---|---|
| `GET /trips/mine` | `PageQuery` + `status?` | `Page<Trip>`, the driver's own |
| `POST /trips` | `CreateTripRequest` | `Trip` |
| `PATCH /trips/:id` | `UpdateTripRequest` | `Trip` |
| `POST /trips/:id/publish` | | `Trip` |
| `POST /trips/:id/cancel` | `ReasonRequest` | `Trip`; paid passengers get everything back |
| `GET /trips/:id/bookings` | | `Booking[]`, for the driver |
| `POST /trips/:id/start` | `StartTripRequest` | `Trip` |
| `POST /trips/:id/complete` | | `Trip` |
| `POST /trips/:id/location` | `LocationInput` | —; driver, only while in progress |
| `GET /trips/:id/location` | | `TripLocation \| null`; driver and boarded passengers, only while in progress |
| `POST /trips/:id/sos` | `SosRequest` | `Ticket`; driver and booked passengers, from check-in until completion |

Rules: origin and destination are in different states; an approved driver and an approved vehicle; seats at most the vehicle's capacity; a driver's trips may not overlap in time. A trip can start from 2 hours before its departure.

## Negotiation

| Endpoint | Request | Reply |
|---|---|---|
| `GET /negotiations` | `PageQuery` + `role?: Party`, `tripId?`, `open?: boolean` | `Page<Negotiation>` |
| `POST /negotiations` | `CreateNegotiationRequest` | `Negotiation` |
| `GET /negotiations/:id` | | `Negotiation` |
| `POST /negotiations/:id/offers` | `OfferRequest` | `Negotiation` |
| `POST /negotiations/:id/accept` | | `AcceptNegotiationResponse` |
| `POST /negotiations/:id/decline` | | `Negotiation` |

The passenger makes the opening offer (round 0). After that there are at most `maxCounterOffers` (3) counteroffers, counting both sides: driver, passenger, driver. The last one can only be accepted or declined.

Amounts are per seat, in whole naira. The opening offer is from `minOfferPercent` of the listed fare up to the listed fare. The driver's first counter is above the passenger's offer and at most the listed fare. Every later counter must land strictly between the two latest offers. `can.counter` gives the exact range, so clients never work it out.

Each offer expires after `offerExpiryMinutes`, or at departure if that is sooner. An offer holds no seats; accepting does. Nothing is ever accepted automatically. A passenger can have one open negotiation per trip and `maxNegotiationsPerTrip` in total.

## Bookings

| Endpoint | Request | Reply |
|---|---|---|
| `GET /bookings` | `PageQuery` + `role?: Party`, `status?` | `Page<Booking>` |
| `POST /bookings` | `CreateBookingRequest` | `Booking`, at the listed fare |
| `GET /bookings/:id` | | `Booking` |
| `GET /bookings/:id/cancellation` | | `CancellationPreview` |
| `POST /bookings/:id/cancel` | `CancelBookingRequest` | `Booking`; passenger, before the trip starts |
| `POST /bookings/:id/check-in` | `CheckInRequest` | `Booking`; driver |
| `POST /bookings/:id/no-show` | | `Booking`; driver, after departure plus the grace period |
| `POST /bookings/:id/confirm-arrival` | | `Booking`; passenger |
| `POST /bookings/:id/dispute` | `DisputeRequest` | `Booking` |
| `GET /bookings/:id/receipt` | | `Receipt` |
| `GET /bookings/:id/messages` | `PageQuery` | `Page<Message>`, newest first |
| `POST /bookings/:id/messages` | `{ body }` | `Message` |
| `POST /bookings/:id/review` | `ReviewRequest` | `Review`; each side once, after completion |

```
awaiting_payment → payment_processing → confirmed → checked_in → in_progress → completed
       └──────────────┴→ expired / cancelled      └→ no_show        └→ disputed
                         confirmed → cancelled, or refund_pending → refunded
```

Seats are held from acceptance until `payBefore`. A payment that arrives after that still confirms the booking if the seats are free; otherwise it is refunded in full.

The journey is completed when the driver has completed the trip and the passenger has confirmed arrival, or has stayed silent for `completionTimeoutHours`. A passenger who disagrees opens a dispute, which holds the driver's money until an admin decides.

## Payments

| Endpoint | Request | Reply |
|---|---|---|
| `POST /payments/initialize` | `InitializePaymentRequest` | `InitializePaymentResponse` |
| `GET /payments/:reference` | | `Payment`; asks the gateway when still pending |
| `POST /payments/webhook` | from the gateway | |

After checkout the browser goes to `PAYMENT_RETURN_URL?reference=…` (default `ride2geda://payment`), or with `client: "web"` to `WEB_PAYMENT_RETURN_URL?reference=…` (default `http://localhost:3000/payment`). Then poll `GET /payments/:reference`, or wait for `booking.updated`. Without Paystack keys, development uses the `sandbox` gateway: the same flow with a local page that has Pay and Fail buttons.

## Realtime

Socket.IO on the API's host, namespace `/realtime`, `auth: { token }`. Events and payloads: `RealtimeEvents`. An event says what changed; fetch the record for the details. Missed events are not replayed, so refetch after a reconnect.

## Admin

All under `/admin`, with an admin token. **R** reads and **W** changes; `super_admin` has everything.

| Area | verifier | support | finance |
|---|---|---|---|
| Overview, analytics, search, trips, tracker, negotiations, bookings | R | R | R |
| Users, customer and driver lists, record notes | R | R W | R |
| KYC, driver and vehicle decisions, companies, buses, terminals, schedules, expiring documents, risk flags, files | R W | R | |
| Cancel trip, resolve dispute, tickets, hide reviews, announcements | reviews R | R W | tickets R |
| Payments, refunds, chargebacks, settlements, ledger, wallets, approvals, promotions | | R; may ask for a wallet change | R W |
| Settings | R | R | R |
| Admins, sessions, audit log, change log, settings changes | | | |

`GET /admin/roles` gives the same as data. Exports need the right to read the list.

### Signing in and administrators

| Endpoint | Request | Reply |
|---|---|---|
| `POST /admin/auth/login` | `AdminLoginRequest` | `AdminSession`; 403 `TWO_STEP_REQUIRED` or `TWO_STEP_INVALID` when the admin uses two-step sign-in |
| `POST /admin/auth/logout` | | —; ends this sign-in only |
| `GET /admin/me` | | `Admin` |
| `POST /admin/me/two-step` | | `TwoStepSetup`; not on until confirmed |
| `POST /admin/me/two-step/confirm` | `{ code }` | `Admin` |
| `POST /admin/me/two-step/off` | `{ code }` | `Admin` |
| `GET /admin/roles` | | `RoleInfo[]` |
| `GET /admin/admins` | `PageQuery` | `Page<Admin>` |
| `POST /admin/admins` | `CreateAdminRequest` | `Admin` |
| `PATCH /admin/admins/:id` | `UpdateAdminRequest` | `Admin` |
| `GET /admin/admins/:id/sessions` | | `AdminSessionRow[]`, the live ones |
| `POST /admin/admins/:id/sign-out` | | —; ends every sign-in of that admin |
| `GET /admin/audit` | `AdminListQuery` + `adminId?`, `targetId?`, `action?`, `from?`, `to?` | `Page<AuditEntry>`: what admins did, and private documents they opened |
| `GET /admin/changes` | `PageQuery` + `recordType?`, `recordId?`, `actorId?`, `from?`, `to?` | `Page<ChangeEntry>`: what records changed, by anyone |
| `GET /admin/settings` | | `Settings` |
| `PATCH /admin/settings` | `Partial<Settings>` | `Settings` |

### Overview and analytics

| Endpoint | Request | Reply |
|---|---|---|
| `GET /admin/overview` | | `AdminOverview` |
| `GET /admin/search` | `q` | `SearchHit[]`, at most 20 |
| `GET /admin/analytics` | `from`, `to` (dates) | `Analytics` |
| `GET /admin/analytics/advanced` | `from`, `to` | `AdvancedAnalytics` |
| `GET /admin/exports/:list` | the list's own filters | a CSV file of up to 10,000 rows. `list`: `customers`, `drivers`, `bookings`, `trips`, `payments`, `settlements`, `ledger`, `wallet-entries`. Written to the audit log |

### People

| Endpoint | Request | Reply |
|---|---|---|
| `GET /admin/customers` | `AdminListQuery` + `kycStatus?`, `sort?: "newest" \| "spent" \| "bookings" \| "last_booking"` | `Page<CustomerRow>`; everyone who is not only a driver |
| `GET /admin/drivers` | `AdminListQuery` + `driverStatus?`, `companyId?`, `sort?: "newest" \| "trips" \| "rating" \| "earned"` | `Page<DriverRow>`; everyone who applied to drive |
| `GET /admin/users` | `AdminListQuery` + `driverStatus?`, `drivers?: boolean` (true: everyone who ever applied to drive) | `Page<AdminUserRow>`; `status` is active or suspended |
| `GET /admin/users/:id` | | `AdminUserDetail` |
| `POST /admin/users/:id/suspend` | `ReasonRequest` | `AdminUserDetail` |
| `POST /admin/users/:id/reactivate` | | `AdminUserDetail` |
| `POST /admin/users/:id/driver-decision` | `VerificationDecisionRequest` | `AdminUserDetail` |
| `GET /admin/users/:id/notes` | | `RecordNote[]`, newest first |
| `POST /admin/users/:id/notes` | `{ body }` | `RecordNote[]` |
| `GET /admin/vehicles` | `AdminListQuery` | `Page<AdminVehicle>`; private cars. Buses are below |
| `GET /admin/vehicles/:id` | | `AdminVehicle` |
| `POST /admin/vehicles/:id/decision` | `VerificationDecisionRequest` | `AdminVehicle` |
| `GET /admin/risk-flags` | `AdminListQuery` + `kind?`, `userId?` | `Page<RiskFlag>` |
| `POST /admin/risk-flags/:id/decision` | `{ status: "cleared" \| "confirmed", note }` | `RiskFlag` |

### KYC

| Endpoint | Request | Reply |
|---|---|---|
| `GET /admin/kyc` | `AdminListQuery` + `subjectType?`, `assignedTo?` (an admin's id or `none`) | `Page<KycCase>`, longest waiting first |
| `GET /admin/kyc/:id` | | `KycCaseDetail` |
| `POST /admin/kyc/:id/checks` | `RunCheckRequest` | `KycCaseDetail`; 409 `CONSENT_REQUIRED` when the person has not agreed |
| `POST /admin/kyc/:id/assign` | `AssignRequest` | `KycCaseDetail` |
| `POST /admin/kyc/:id/decision` | `VerificationDecisionRequest` | `KycCaseDetail`; a driver's is the same as `driver-decision` |
| `POST /admin/files` | multipart `file` | `FileRef`; for company papers |
| `GET /admin/files/:id` | | the file; every view is written to the audit log |

`KycCaseDetail.liveness` has the photos of the liveness check, what our check doubted (`doubts`) and whether it was done in the app or on the website. It cannot be run from the console. After a submission `id_photo` runs by itself: it compares the selfie with the photo on the ID the person sent (`unavailable` when it finds no face there, as in a PDF). `face_match`, against the photo held for the NIN, runs after a NIN check that passed.

A check never decides anything: an admin does. `unavailable` means there is no clear answer. The full NIN is never shown to anyone. Until a real provider is connected the `test` one answers by the last four digits of the number: 0000 not found, 1111 mismatch, 9999 unavailable, anything else passed.

### Companies, buses and terminals

| Endpoint | Request | Reply |
|---|---|---|
| `GET /admin/companies` | `AdminListQuery` + `cityId?` | `Page<Company>` |
| `POST /admin/companies` | `CompanyRequest` | `CompanyDetail`, `pending` |
| `GET /admin/companies/:id` | | `CompanyDetail` |
| `PATCH /admin/companies/:id` | `Partial<CompanyRequest>` | `CompanyDetail`; a new name, RC number or paper sends it back to `pending` |
| `POST /admin/companies/:id/drivers` | `{ userId }` | `CompanyDetail`; the person must have applied to drive |
| `DELETE /admin/companies/:id/drivers/:userId` | | `CompanyDetail` |
| `GET /admin/buses` | `AdminListQuery` + `companyId?`, `service?` | `Page<Bus>`; `status` is the verification |
| `POST /admin/buses` | `BusRequest` | `Bus` |
| `GET /admin/buses/:id` | | `Bus` |
| `PATCH /admin/buses/:id` | `UpdateBusRequest` | `Bus` |
| `POST /admin/buses/:id/decision` | `VerificationDecisionRequest` | `Bus` |
| `GET /admin/terminals` | `AdminListQuery` + `cityId?`, `companyId?` | `Page<Terminal>`; `status` is active or closed |
| `POST /admin/terminals` | `TerminalRequest` | `Terminal` |
| `GET /admin/terminals/:id` | | `Terminal` |
| `PATCH /admin/terminals/:id` | `Partial<TerminalRequest>` | `Terminal` |
| `GET /admin/schedules` | `AdminListQuery` + `companyId?`, `terminalId?`, `day?` | `Page<Schedule>`; `status` is active or paused |
| `POST /admin/schedules` | `ScheduleRequest` | `Schedule` |
| `PATCH /admin/schedules/:id` | `Partial<ScheduleRequest>` | `Schedule` |
| `DELETE /admin/schedules/:id` | | — |
| `GET /admin/expiring` | `PageQuery` + `days?` (30), `kind?` | `Page<ExpiringDocument>` |

These are records and timetables. No bus seat is sold through them yet.

### Trips, tracking and bookings

| Endpoint | Request | Reply |
|---|---|---|
| `GET /admin/tracker` | | `TrackedTrip[]`: under way, or due to leave within 2 hours or late |
| `GET /admin/tracker/:tripId/trail` | | `Trail`; every view is written to the audit log |
| `GET /admin/trips` | `AdminListQuery` + `driverId?`, `from?`, `to?` | `Page<AdminTrip>` |
| `GET /admin/trips/:id` | | `AdminTripDetail` |
| `GET /admin/trips/:id/timeline` | | `TimelineEntry[]` |
| `POST /admin/trips/:id/cancel` | `ReasonRequest` | `AdminTripDetail` |
| `GET /admin/negotiations` | `AdminListQuery` + `tripId?`, `userId?` | `Page<AdminNegotiation>` |
| `GET /admin/negotiations/:id` | | `AdminNegotiation` |
| `GET /admin/bookings` | `AdminListQuery` + `tripId?`, `userId?` | `Page<AdminBooking>` |
| `GET /admin/bookings/:id` | | `AdminBookingDetail` |
| `GET /admin/bookings/:id/timeline` | | `TimelineEntry[]`: offers, payments, journey, refunds, payout, tickets, reviews |
| `POST /admin/bookings/:id/resolve-dispute` | `ResolveDisputeRequest` | `AdminBookingDetail`; for `disputed` and `no_show` |
| `GET /admin/reviews` | `AdminListQuery` + `userId?`, `maxRating?` | `Page<AdminReview>`; `status` is visible or hidden |
| `POST /admin/reviews/:id/hide` | `ReasonRequest` | `AdminReview` |
| `POST /admin/reviews/:id/show` | | `AdminReview` |

Live updates: Socket.IO namespace `/admin-realtime`, events in `AdminRealtimeEvents`.

### Money

| Endpoint | Request | Reply |
|---|---|---|
| `GET /admin/payments` | `AdminListQuery` | `Page<AdminPayment>` |
| `GET /admin/payments/summary` | `from`, `to` | `PaymentsSummary` |
| `GET /admin/payments/:id` | | `AdminPaymentDetail` |
| `POST /admin/payments/:id/refund` | `AdminRefundRequest` | `AdminPaymentDetail`; above `refundApprovalAboveKobo` it waits as `waitingApproval` |
| `GET /admin/refunds` | `AdminListQuery` | `Page<Refund>` |
| `POST /admin/refunds/:id/resolve` | `ResolveRefundRequest` | `Refund` |
| `GET /admin/chargebacks` | `AdminListQuery` | `Page<Chargeback>`, soonest deadline first |
| `PATCH /admin/chargebacks/:id` | `UpdateChargebackRequest` | `Chargeback` |
| `GET /admin/settlements` | `AdminListQuery` + `driverId?` | `Page<AdminSettlement>` |
| `POST /admin/settlements/release-many` | `ReleaseManyRequest` | `ReleaseManyResponse`; one failure does not stop the rest |
| `POST /admin/settlements/:id/release` | | `AdminSettlement`; from `ready` or `failed` |
| `POST /admin/settlements/:id/hold` | `ReasonRequest` | `AdminSettlement` |
| `POST /admin/settlements/:id/unhold` | | `AdminSettlement` |
| `GET /admin/ledger` | `AdminListQuery` + `bookingId?`, `from?`, `to?` | `Page<LedgerEntry>` |
| `GET /admin/reconciliation` | `from`, `to` | `Reconciliation` |
| `GET /admin/wallets` | `AdminListQuery` | `Page<Wallet>` |
| `GET /admin/wallets/summary` | | `WalletsSummary` |
| `GET /admin/wallets/:id` | | `Wallet` |
| `GET /admin/users/:id/wallet` | | `Wallet`; made empty if there was none |
| `GET /admin/wallets/:id/entries` | `PageQuery` | `Page<WalletEntry>` |
| `POST /admin/wallets/:id/changes` | `WalletChangeRequest` | `Approval`, `waiting` |
| `POST /admin/wallets/:id/freeze` | `ReasonRequest` | `Wallet`; it cannot be spent, refunds still arrive |
| `POST /admin/wallets/:id/unfreeze` | | `Wallet` |
| `GET /admin/approvals` | `AdminListQuery` + `type?` | `Page<Approval>` |
| `POST /admin/approvals/:id/approve` | `{ note? }` | `Approval`; 403 `OWN_REQUEST` for the admin who asked |
| `POST /admin/approvals/:id/decline` | `{ note }` | `Approval` |
| `GET /admin/promotions` | `AdminListQuery` | `Page<Promotion>` |
| `POST /admin/promotions` | `PromotionRequest` | `Promotion` |
| `PATCH /admin/promotions/:id` | `UpdatePromotionRequest` | `Promotion` |

### Support

| Endpoint | Request | Reply |
|---|---|---|
| `GET /admin/tickets` | `AdminListQuery` + `category?`, `priority?`, `userId?` | `Page<AdminTicket>`, urgent first |
| `GET /admin/tickets/:id` | | `AdminTicketDetail` |
| `PATCH /admin/tickets/:id` | `UpdateTicketRequest` | `AdminTicketDetail` |
| `POST /admin/tickets/:id/notes` | `TicketNoteRequest` | `AdminTicketDetail` |
| `GET /admin/announcements` | `PageQuery` | `Page<Announcement>` |
| `POST /admin/announcements` | `AnnouncementRequest` | `Announcement`; an in-app notification, sent at once |
