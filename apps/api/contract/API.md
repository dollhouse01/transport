# InterRide API, v1

Types for every request and reply are in [`interride-api.ts`](interride-api.ts). Copy that file into your client; it has no imports and no runtime code.

- Base URL: `http://localhost:4000/v1` in development. All paths below are under `/v1`, except the realtime socket.
- Send `Authorization: Bearer <accessToken>`. App tokens and admin tokens are different and do not work on each other's endpoints.
- Bodies are JSON, except `POST /files`.
- Success is 200, or 201 for a `POST` that creates something. `—` below means 204 with no body.
- Errors are always `ApiError`. Use `error.code` in code and `error.message` on screen. Status: 400 validation, 401 sign in again (refresh first), 403 not allowed, 404 not found **or not yours**, 409 the current state does not allow it, 429 too many tries, 502 payment gateway trouble.
- `POST /bookings`, `/negotiations`, `/negotiations/:id/offers`, `/negotiations/:id/accept` and `/payments/initialize` accept an `Idempotency-Key` header (any unique text up to 100 characters). Send the same key when retrying after a lost connection, and you get the first reply again instead of a second booking.

## Public

| Endpoint | Request | Reply |
|---|---|---|
| `GET /health` | | `{ status: "ok" }` |
| `GET /config` | | `PublicConfig` |
| `GET /trips/search` | `TripSearchQuery` | `Page<Trip>` |
| `GET /trips/:id` | | `Trip` (a draft or cancelled trip only for its driver and passengers) |
| `GET /users/:id/reviews` | `PageQuery` | `Page<Review>` |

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

An access token lasts 15 minutes and a refresh token 30 days. A refresh token works once. If an old one is used again, that whole sign-in is closed, so make sure only one refresh runs at a time.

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
| `POST /bookings/:id/cancel` | `ReasonRequest` | `Booking`; passenger, before the trip starts |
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

After checkout the browser goes to `PAYMENT_RETURN_URL?reference=…` (default `interride://payment`). Then poll `GET /payments/:reference`, or wait for `booking.updated`. Without Paystack keys, development uses the `sandbox` gateway: the same flow with a local page that has Pay and Fail buttons.

## Realtime

Socket.IO on the API's host, namespace `/realtime`, `auth: { token }`. Events and payloads: `RealtimeEvents`. An event says what changed; fetch the record for the details. Missed events are not replayed, so refetch after a reconnect.

## Admin

All under `/admin`, with an admin token. **R** reads and **W** changes; `super_admin` has everything.

| Area | verifier | support | finance |
|---|---|---|---|
| Overview, analytics, trips, negotiations, bookings | R | R | R |
| Users | R | R W | R |
| Driver and vehicle verification, files | R W | R | |
| Cancel trip, resolve dispute, tickets | | R W | tickets R |
| Payments, refunds, settlements, ledger | | R | R W |
| Settings | R | R | R |
| Admins, audit log, settings changes | | | |

| Endpoint | Request | Reply |
|---|---|---|
| `POST /admin/auth/login` | `AdminLoginRequest` | `AdminSession` |
| `GET /admin/me` | | `Admin` |
| `GET /admin/overview` | | `AdminOverview` |
| `GET /admin/analytics` | `from`, `to` (dates) | `Analytics` |
| `GET /admin/users` | `AdminListQuery` + `driverStatus?`, `drivers?: boolean` (true: everyone who ever applied to drive) | `Page<AdminUserRow>`; `status` is active or suspended |
| `GET /admin/users/:id` | | `AdminUserDetail` |
| `POST /admin/users/:id/suspend` | `ReasonRequest` | `AdminUserDetail` |
| `POST /admin/users/:id/reactivate` | | `AdminUserDetail` |
| `POST /admin/users/:id/driver-decision` | `VerificationDecisionRequest` | `AdminUserDetail` |
| `GET /admin/vehicles` | `AdminListQuery` | `Page<AdminVehicle>` |
| `GET /admin/vehicles/:id` | | `AdminVehicle` |
| `POST /admin/vehicles/:id/decision` | `VerificationDecisionRequest` | `AdminVehicle` |
| `GET /admin/files/:id` | | the file; every view is written to the audit log |
| `GET /admin/trips` | `AdminListQuery` + `driverId?`, `from?`, `to?` | `Page<AdminTrip>` |
| `GET /admin/trips/:id` | | `AdminTripDetail` |
| `POST /admin/trips/:id/cancel` | `ReasonRequest` | `AdminTripDetail` |
| `GET /admin/negotiations` | `AdminListQuery` + `tripId?`, `userId?` | `Page<AdminNegotiation>` |
| `GET /admin/negotiations/:id` | | `AdminNegotiation` |
| `GET /admin/bookings` | `AdminListQuery` + `tripId?`, `userId?` | `Page<AdminBooking>` |
| `GET /admin/bookings/:id` | | `AdminBookingDetail` |
| `POST /admin/bookings/:id/resolve-dispute` | `ResolveDisputeRequest` | `AdminBookingDetail`; for `disputed` and `no_show` |
| `GET /admin/payments` | `AdminListQuery` | `Page<AdminPayment>` |
| `GET /admin/payments/:id` | | `AdminPaymentDetail` |
| `POST /admin/payments/:id/refund` | `AdminRefundRequest` | `AdminPaymentDetail` |
| `GET /admin/refunds` | `AdminListQuery` | `Page<Refund>` |
| `POST /admin/refunds/:id/resolve` | `ResolveRefundRequest` | `Refund` |
| `GET /admin/settlements` | `AdminListQuery` + `driverId?` | `Page<AdminSettlement>` |
| `POST /admin/settlements/:id/release` | | `AdminSettlement`; from `ready` or `failed` |
| `POST /admin/settlements/:id/hold` | `ReasonRequest` | `AdminSettlement` |
| `POST /admin/settlements/:id/unhold` | | `AdminSettlement` |
| `GET /admin/ledger` | `AdminListQuery` + `bookingId?`, `from?`, `to?` | `Page<LedgerEntry>` |
| `GET /admin/reconciliation` | `from`, `to` | `Reconciliation` |
| `GET /admin/tickets` | `AdminListQuery` + `category?`, `priority?`, `userId?` | `Page<AdminTicket>`, urgent first |
| `GET /admin/tickets/:id` | | `AdminTicketDetail` |
| `PATCH /admin/tickets/:id` | `UpdateTicketRequest` | `AdminTicketDetail` |
| `POST /admin/tickets/:id/notes` | `TicketNoteRequest` | `AdminTicketDetail` |
| `GET /admin/settings` | | `Settings` |
| `PATCH /admin/settings` | `Partial<Settings>` | `Settings` |
| `GET /admin/audit` | `AdminListQuery` + `adminId?`, `targetId?` | `Page<AuditEntry>` |
| `GET /admin/admins` | `PageQuery` | `Page<Admin>` |
| `POST /admin/admins` | `CreateAdminRequest` | `Admin` |
| `PATCH /admin/admins/:id` | `UpdateAdminRequest` | `Admin` |
