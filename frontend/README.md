# Thryft frontend

React single-page application for independent thrift stores in Pune and Mumbai. The approved photos, paper texture, collages and illustrations are bundled locally. Headings, product cards, navigation, inputs and buttons are React/HTML elements. The layout adapts to smaller screens.

## Run locally

Install Node.js 22 LTS or newer. Open a terminal in this folder:

```sh
npm ci
npm run dev
```

Open the local URL printed by Vite. To build and preview the production bundle:

```sh
npm run build
npm run preview
```

## Explore

| Screen          | URL fragment | Try                                                          |
| --------------- | ------------ | ------------------------------------------------------------ |
| Homepage        | #/           | Search for denim, filter the rail, scroll to the three steps |
| Browse          | #/browse     | Combine city, size, condition, category and price            |
| Store directory | #/stores     | Open a storefront and follow it                              |
| Product         | #/item/denim | Place a local 15-minute hold                                 |
| Drops           | #/drops      | Filter by city or followed stores, open the featured store   |
| Accounts        | #/account    | Create a sample store, shopper or service provider account   |
| Inventory       | #/inventory  | Upload a product image, import a CSV, edit and save a draft  |
| Drop planner    | #/planner    | Select pieces, set a future IST time, complete a hold        |
| Provider studio | #/studio     | Edit the business profile and check its live preview         |
| Store settings  | #/storefront | Storefront details, Instagram connection, donation inbox     |
| Tailors         | #/tailors    | Alteration and upcycling studios by city                     |
| Community       | #/community  | Post a find with a photo, tag a piece, like and comment      |
| Donate          | #/donate     | Offer clothes to a participating store; track your offers    |
| My closet       | #/closet     | Holds, saved pieces, followed stores, alerts, reviews        |
| Settings        | #/settings   | Email status, signed-in devices, sign out everywhere, password |
| Password reset  | #/forgot-password | Request a reset link, then open #/reset-password?token= |
| Verify email    | #/verify-email?token= | Opened from the link emailed at sign-up             |
| Admin           | #/admin      | Verified badge and account roles (admin@thryft.example)      |

Footer links expose workspace previews for a project walkthrough. A newly created store starts with an empty catalogue. Save a listing before scheduling its first drop. The default preview store is Sunday Archive. Sample listings are already visible so the buyer experience can be explored immediately.

## Frontend scope

The app is connected to the Express API in `../backend`. Start the backend first (see its README: `npm run db:local`, `npm run db:seed`, `npm run dev`), then `npm run dev` here. The app calls `/api` and `/uploads` on its own origin; both `npm run dev` and `npm run preview` proxy them to `http://localhost:4000` (`vite.config.js`; override with `API_PROXY`), so the httpOnly refresh cookie is first-party.

Sessions: the refresh token lives only in that httpOnly cookie; the short-lived access token lives only in memory and is renewed a minute before it expires. Reloading the page restores the session from the cookie. Tabs share one session: refreshes are serialised across tabs, and signing in or out in one tab updates the others. If the session is ended elsewhere (another device used "sign out everywhere", or the password changed) the app signs out with a notice. For an API on another host, build with `VITE_API_URL` and set the backend's `CORS_ORIGINS` / `COOKIE_SAMESITE=none`.

Accounts, listings, image uploads, CSV import, followed stores, drops, holds, store insights and studio profiles all come from the API. Demo accounts use the password `thryft-demo` (e.g. `shopper@thryft.example`, `sunday@thryft.example`, `hemhouse@thryft.example`). Following a store asks for notification permission when the backend has VAPID keys. `src/api.js` holds the API client.

## Source layout

- `src/main.jsx` handles routing, navigation and shared demo state.
- `src/Shop.jsx` contains shopper screens, catalogue filters, drops and reservations.
- `src/Account.jsx` implements registration, sign-in, forgot/reset password and email verification.
- `src/Settings.jsx` contains account settings (sessions, password) and the admin desk.
- `src/Closet.jsx` is the shopper workspace.
- `src/Community.jsx` is the community feed; `src/Donate.jsx` holds the donation page and the store's donation inbox.
- `src/Studio.jsx` contains inventory, planner and service-provider forms.
- `src/ui.jsx` and `src/data.js` contain reusable controls and catalogue fixtures.
- `src/styles.css` defines the visual system and responsive layouts.
- `public/art/` contains local WebP assets.
- `public/sw.js` handles incoming browser push messages.
- `public/listings-template.csv` is a sample file for the importer.

Deploy the contents of dist at the root of a static web host. Hash routing supports direct links without rewrite rules.
