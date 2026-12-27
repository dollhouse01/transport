# Ride2Geda website

The public site for passengers and drivers: search rides, agree a fare, book and pay, publish a ride, run a trip, driver verification and payouts. The admin console is in `apps/admin`, the backend in `apps/api`.

## Run it

Node 22.12 or newer.

```bash
npm install
npm run dev      # http://localhost:3000
npm test
npm run build    # checks types, then writes dist/
```

Without settings the site is a **demo**: made-up trips and drivers in the browser, no server and no money. "Use the sample account" on the log in page can ride and drive; the sign-up code is 123456. Dashed boxes play the other side.

For the real backend copy `.env.example` to `.env`, and start the API. It allows http://localhost:3000 and sends people back to http://localhost:3000/payment after checkout by default. For a deployed site, set its `CORS_ORIGINS` and `WEB_PAYMENT_RETURN_URL`.

## Put it online

`dist/` is plain files for any web host or CDN. Set `VITE_API_URL` and `VITE_SITE_URL` when building, and serve:

1. the file at the address, or that address with `.html` added (`/help` is `help.html`);
2. otherwise `app.html`, with status 200.

With nginx: `try_files $uri $uri.html /app.html;` and `index index.html;` for `/`.

The build writes finished HTML for the home page, the help pages and each popular route, so search engines can read them. The routes are listed in `src/lib/routes.ts`.

## Face check

Passengers take their selfie in front of the camera: the API picks the steps, the site takes one photo for each, and the API judges them. The admin setting `webLiveness` says who may do it here. By default that is passengers; drivers use the app, because a browser is easier to feed a recording.

- The camera only opens on https (or localhost). Serve `.wasm` files as `application/wasm`.
- `src/lib/faceFinder.ts` finds the face, to know when to take a photo. It loads about 7 MB on first use, all from this site. If it does not load, the person takes the photos by button.
- Keep `@mediapipe/tasks-vision` at 0.10.21. Newer versions report their use to Google (seen in 1.5.0).
- `src/assets/face_landmarker.task` is Google's MediaPipe Face Landmarker (float16, version 1), Apache 2.0.

## Where things are

| Path | What |
|---|---|
| `src/api/contract.ts` | The backend's types, copied from `apps/api/contract/interride-api.ts`. Never edit it here |
| `src/api/http.ts` | The live API: sign-in renewal, safe repeats of payments and offers |
| `src/api/demo.ts` | The demo backend, with the same rules |
| `src/lib/rules.ts` | Short rides around a city and long trips have different fees and refund rules; this picks the right one |
| `src/pages`, `src/ui` | Pages and shared pieces. All styling is in `src/styles.css` |

`http.ts` and `demo.ts` started as copies of the mobile app's.

## Rules the code keeps

- Lime is a background, never text on white (contrast 1.4). Text on lime is navy.
- The server decides. Buttons come from the `can` part of each record, and a payment counts only when `GET /payments/:reference` says so.
- Money is whole kobo. Times are Nigerian time whatever the computer says.
- A refresh token works once, so browser tabs take turns to renew the sign-in (`navigator.locks`) and share the result. Renew only when the access token runs out: a page closed before the answer arrives loses the sign-in.

## Before real users

- The face check was tried with still photos fed in as a camera, not yet with people. Try it on real phones, in the light and with the skin tones of the people who will use it, before `livenessRequired` is switched on.
- Terms of Service and Privacy Policy: `/legal` says they are not published yet.
- The sign-in tokens are in `localStorage`. An httpOnly cookie would protect them better, and needs a change in the API.
- Adding money to the wallet, and requiring an identity check before booking, are settings in the admin console. Both start switched off.
