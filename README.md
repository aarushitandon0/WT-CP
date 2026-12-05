# Thryft: A Discovery and Drop-Notification Platform for Independent Thrift Stores

## Abstract

Thryft is a full-stack web application that aggregates the inventories of independent thrift stores operating through Instagram in Pune and Mumbai. Independent resellers currently publish their stock as social media posts, which makes cross-store search impractical and causes buyers to miss time-limited releases ("drops"). Thryft addresses these problems with:

- a unified, searchable catalogue built on a standardized listing template;
- a subscription mechanism that notifies followers when a drop is published, using Web Push with an email fallback;
- a time-limited reservation protocol that prevents two buyers from claiming the same garment;
- a set of credibility signals (verification badges and verified-purchase reviews);
- a community feed on which shoppers and stores share finds, outfits and news;
- a clothes-donation workflow through which individuals offer unwanted garments to participating stores.

The system also supports secondary stakeholders, namely tailors and upcyclers, and estimates the environmental impact of garments resold or donated through the platform. This document describes the system's functionality, architecture, data model, authentication and session design, configuration, testing strategy and deployment.

---

## Table of Contents

1. [System Overview](#1-system-overview)
2. [Functional Scope](#2-functional-scope)
3. [System Architecture](#3-system-architecture)
4. [Repository Structure](#4-repository-structure)
5. [Installation and Execution](#5-installation-and-execution)
6. [Demonstration Accounts and Data](#6-demonstration-accounts-and-data)
7. [User Interface Guide](#7-user-interface-guide)
8. [Authentication, Cookies and Session Management](#8-authentication-cookies-and-session-management)
9. [Configuration](#9-configuration)
10. [Data Model](#10-data-model)
11. [API Specification](#11-api-specification)
12. [Background Processing and Notifications](#12-background-processing-and-notifications)
13. [Testing and Verification](#13-testing-and-verification)
14. [Security Considerations](#14-security-considerations)
15. [Deployment](#15-deployment)
16. [Troubleshooting](#16-troubleshooting)
17. [Limitations and Future Work](#17-limitations-and-future-work)

---

## 1. System Overview

The application is organised as a client, a server and a relational database.

| Layer | Technology |
| ----- | ---------- |
| Client | React 18 single-page application, built with Vite 6 (`frontend/`) |
| Server | Node.js with Express 5, exposing a JSON REST API (`backend/`) |
| Database | PostgreSQL (embedded for local development; Docker or any hosted instance otherwise) |
| Authentication | bcrypt password hashing, JSON Web Token access tokens, rotating refresh tokens in an httpOnly cookie, server-side sessions |
| Integrations | Web Push (VAPID), email via SMTP (nodemailer), Instagram Graph API, CSV import |

The platform recognises four roles, each with distinct permissions:

- **Shopper:** discovers, follows, saves and reserves garments.
- **Store:** lists inventory, schedules drops and completes sales.
- **Service provider:** a tailor or upcycler who maintains a studio profile.
- **Administrator:** moderates stores and accounts.

---

## 2. Functional Scope

### 2.1 Shopper Functions

- **Unified catalogue.** Full-text keyword search across all stores, with filters for city, size, category, condition and price.
- **Store directory.** Lists all stores, with a separate view for upcyclers and a city filter. Each storefront reports:
  - verification status, average rating and number of completed sales;
  - price range and available sizes;
  - shipping policy and Instagram account.
- **Store subscriptions.** Following a store registers the user for drop notifications, delivered by browser push or, where push is unavailable, by email.
- **Drop listings.** Upcoming releases, filterable by city or restricted to followed stores.
- **Wishlist.** Individual garments can be saved to the user's closet.
- **Saved-search alerts.** A stored query (for example, size M denim jackets under ₹2,000 in Pune) triggers a notification when a matching garment is published.
- **Reservations.** A garment can be held exclusively for 15 minutes. The response provides the seller's WhatsApp and Instagram contact links, through which the transaction is completed.
- **Alteration referrals.** After a reservation, nearby tailors are suggested. A complete directory of tailors and upcyclers is also available.
- **Verified-purchase reviews.** A rating and review may be submitted only after the store has marked the sale as completed.

### 2.2 Store Functions

- **Standardized listing template.** Each listing records:
  - title, size, price and condition;
  - category, material and measurements;
  - a photograph (JPEG, PNG or WebP, at most 2 MB).
- **Draft and publication workflow.** Listings may be saved as drafts, published, edited or deleted.
- **Bulk import.** Listings can be imported from a CSV file (template provided at `frontend/public/listings-template.csv`) or synchronised from Instagram, where post captions are parsed into drafts.
- **Drop planner.** Selected garments can be scheduled for release at a specified time in Indian Standard Time, published immediately, or withdrawn before release.
- **Reservation management.** Holds on the store's garments are listed and can be marked as completed sales.
- **Analytics.** The store dashboard reports:
  - catalogue size, drafts, items sold, views and saves;
  - follower count and reservation counts by status;
  - average rating;
  - most-requested sizes and categories;
  - estimated environmental impact.
- **Storefront settings.** Name, city, store type (thrift or upcycler), description, shipping policy, WhatsApp number, Instagram handle and availability of customisation services.

### 2.3 Service Provider Functions

- **Studio profile.** Name, city, service type, list of services and contact details, with a preview of the public presentation.

### 2.4 Administrative Functions

- **Moderation.** Granting or withdrawing a store's verification badge, and changing the role of any account.

### 2.5 Account Functions (All Roles)

- **Session management.** Users can view each signed-in device, terminate any session, sign out of all other devices or of all devices, and change their password.

### 2.6 Community Feed

- **Posts.** Any account holder may publish a short post (up to 1,000 characters) with an optional photograph. A post may tag a garment listed on Thryft, which is displayed as a linked card showing its title, store and price.
- **Interaction.** Account holders may like a post (once per user) and comment on it (up to 500 characters per comment).
- **Moderation.**
  - An author may delete their own posts and comments.
  - The author of a post may delete comments made on it.
  - Administrators may delete any post or comment.
- **Privacy.** Authors are identified by display name (or store name) and role. Email addresses are never shown.
- **Sharing from an item.** Each item page offers a "Share to community" action that opens the composer with that garment already tagged.

### 2.7 Clothes Donations

- **Participation.** A store opts in to receiving donations in its storefront settings. Participating stores are listed on the Donate page, with a city filter.
- **Offer.** A signed-in user selects a store and describes the garments (number of pieces and a description). The user chooses either drop-off at the store or pickup, in which case an address is required, and may propose a preferred date.
- **Workflow.**
  - The store accepts or declines a pending offer, optionally with a note to the donor.
  - After the hand-over, the store marks an accepted offer as received.
  - The donor may cancel an offer that has not yet been received.
- **Notifications.** The store is notified of new and cancelled offers. The donor is notified when an offer is accepted, declined or received. Notifications use Web Push with an email fallback.
- **Privacy.** The donor's name, email address and (for pickups) address are visible only to the receiving store. A pickup address is discarded for drop-off offers.
- **Impact.** Garments from received donations are reported as "pieces donated", both platform-wide and per store.

### 2.8 Platform Functions

- **Impact estimation.** The platform reports:
  - the number of garments resold, the mass of textile waste diverted from landfill and the volume of water saved, estimated from completed sales using an average garment mass per category;
  - the number of garments received through donations, which is counted but not weighed, because donated garments carry no category.

---

## 3. System Architecture

### 3.1 Layered Design

```
Browser: React single-page application and service worker (sw.js)
   |   Same origin: /api and /uploads are proxied to the API by Vite
   |   JSON over HTTP(S); bearer access token held in memory; httpOnly refresh cookie
   v
Express API (backend/src)
   |-- Request layer: app.js, routes/, middleware/
   |     security headers (helmet), CORS allow-list, JSON parsing, rate limiting,
   |     authentication (JWT plus live session check), role guard,
   |     schema validation (zod), file uploads (multer)
   |-- Service layer: services/   (business rules and transactions)
   |-- Data layer:    data/       (parameterised SQL only)
   `-- PostgreSQL:    db/schema.sql
        ^
        `-- Scheduler (jobs/scheduler.js, every 30 seconds): publishes due drops,
            notifies followers (push, then email), matches saved-search alerts,
            expires lapsed holds and removes long-expired refresh tokens

External services: Instagram Graph API, browser push services, SMTP server
File storage: uploaded images in backend/uploads/, served at /uploads/<file>
```

The separation of request handling, business logic and data access confines SQL to a single layer and keeps transaction boundaries within the service layer.

### 3.2 Example Request: Reserving a Garment

1. The client sends `POST /api/listings/:id/reservations` with the header `Authorization: Bearer <access token>`.
2. The `authenticate` middleware verifies the token signature and expiry. It then confirms in the database that the session identified by the token is still active, and loads the user's current role.
3. The `validate` middleware checks the path parameter against a zod schema.
4. `reservationService.reserve` runs inside a transaction:
   1. It locks the listing row.
   2. It expires any lapsed holds.
   3. It inserts the new reservation. A partial unique index guarantees that at most one open hold exists per listing, even under concurrent requests.
5. The response contains the seller's contact links and nearby tailors.

---

## 4. Repository Structure

```
thryft-frontend/
|-- README.md                 This document
|-- backend/
|   |-- src/
|   |   |-- server.js         HTTP/HTTPS server; applies schema; starts scheduler
|   |   |-- app.js            Express application: middleware and route mounting
|   |   |-- config.js         Settings derived from environment variables
|   |   |-- constants.js      Shared vocabulary (roles, sizes, conditions)
|   |   |-- db/               pool.js (connections, transactions), schema.sql
|   |   |-- routes/           auth, listings, stores, drops, me, push, providers, admin,
|   |   |                     posts, donations
|   |   |-- middleware/       auth, validate, rateLimit, upload, error
|   |   |-- services/         auth, token, listing, store, drop, reservation, watch,
|   |   |                     notification, instagram, provider, impact, post, donation
|   |   |-- data/             SQL for each relation
|   |   |-- jobs/             scheduler.js
|   |   |-- utils/            crypto, errors, origin allow-list, slug, caption parser
|   |   `-- validation/       zod schemas for every request
|   |-- scripts/              local-db, migrate, seed, vapid, build-postman
|   |-- tests/                Jest unit tests and Supertest integration tests
|   |-- postman/              Postman collection (83 requests)
|   |-- uploads/              Uploaded listing images
|   |-- docker-compose.yml    Optional PostgreSQL container
|   `-- .env.example          Documented configuration template
`-- frontend/
    |-- src/
    |   |-- main.jsx          Routing, header and footer, session wiring
    |   |-- api.js            API client, session handling, push subscription
    |   |-- Shop.jsx          Home, browse, stores, drops, item page, tailors
    |   |-- Closet.jsx        Shopper workspace
    |   |-- Studio.jsx        Inventory, drop planner, store settings, provider studio
    |   |-- Account.jsx       Registration and sign-in
    |   |-- Settings.jsx      Account settings (sessions, password) and administration
    |   |-- Community.jsx     Community feed: posts, likes, comments
    |   |-- Donate.jsx        Donation offers and the store's donation inbox
    |   |-- ui.jsx            Shared components and role workspaces
    |   |-- data.js           Formatting helpers and asset paths
    |   `-- styles.css        Visual system and responsive layout
    |-- public/               Illustrations (WebP), sw.js, CSV template
    `-- vite.config.js        Development and preview server with API proxy
```

---

## 5. Installation and Execution

### 5.1 Prerequisites

- Node.js version 22 or later (tested with version 24).
- No separate database installation is required. PostgreSQL is provisioned by the `embedded-postgres` package. Docker is optional.

### 5.2 Installing Dependencies

```sh
cd backend  && npm install
cd ../frontend && npm install
```

### 5.3 Configuration

```sh
cd backend
cp .env.example .env
```

The default values are sufficient for local development, so this step is optional. All variables are described in Section 9.

### 5.4 Running the System

Three processes are required, each in its own terminal.

```sh
# Terminal 1: database (PostgreSQL on port 54328, data stored in backend/.pgdata)
cd backend
npm run db:local

# Terminal 2: schema and demonstration data, then the API on http://localhost:4000
cd backend
npm run db:seed
npm run dev

# Terminal 3: web client on http://localhost:5173
cd frontend
npm run dev
```

The application is then available at http://localhost:5173.

- `npm run db:seed` resets the demonstration data. It may be rerun at any time to restore a known state.
- The API applies `schema.sql` at start-up. All statements are idempotent (`IF NOT EXISTS`), so existing databases are migrated without data loss.
- As an alternative to `npm run db:local`, `docker compose up -d` in `backend/` starts PostgreSQL in a container on the same port.

### 5.5 Production Build of the Client

```sh
cd frontend
npm run build     # writes the optimised bundle to dist/
npm run preview   # serves dist/ on http://localhost:4173 and proxies /api to the API
```

---

## 6. Demonstration Accounts and Data

All demonstration accounts use the password `thryft-demo`.

| Email | Role | Suggested activities |
| ----- | ---- | -------------------- |
| `shopper@thryft.example` | Shopper | Follow stores, save garments, create alerts, reserve, review |
| `sunday@thryft.example` | Store: Sunday Archive (Mumbai, verified) | Inventory, drop planner, analytics, storefront settings |
| `hemandhaw@thryft.example` | Store: Hem & Haw (Pune) | As above |
| `loop@thryft.example` | Store: Second Stitch (upcycler) | Appears in the upcycler view; receives donations |
| `kabir@thryft.example` | Shopper | A second shopper, for likes, comments and reviews |
| `hemhouse@thryft.example` | Service provider: Hem House (tailor) | Studio profile |
| `admin@thryft.example` | Administrator | Store verification and role management |

The seed script also creates:

- published listings with photographs;
- scheduled drops;
- a tailor profile;
- three community posts with likes and comments;
- three donation offers (pending, accepted and received), with Sunday Archive and Second Stitch accepting donations.

Every screen therefore contains representative data on first use.

---

## 7. User Interface Guide

The client uses hash-based routing (`#/...`), which allows direct links to function on any static host without server-side rewrite rules.

| Screen | Route | Audience | Purpose |
| ------ | ----- | -------- | ------- |
| Home | `#/` | All visitors | Search, recent garments, next drop, impact figures |
| Browse | `#/browse?q=denim` | All visitors | Search with filters; the current query can be saved as an alert |
| Stores | `#/stores` | All visitors | Directory with all, thrift and upcycler views and a city filter |
| Storefront | `#/store/Sunday%20Archive` | All visitors | Store details, garments, follow control, reviews |
| Item | `#/item/<id>` | All visitors | Details, save, reserve, seller contact, nearby tailors |
| Drops | `#/drops` | All visitors | Upcoming drops, followed stores, city filter |
| Tailors | `#/tailors` | All visitors | Alteration and upcycling studios |
| Community | `#/community` | All visitors (posting requires an account) | Feed of posts; composer, likes and comments |
| Donate | `#/donate` | All visitors (offering requires an account) | Stores accepting donations; offer form; the user's donations |
| Sign in and registration | `#/signin`, `#/account` | Visitors | Creation of shopper, store or provider accounts |
| Closet | `#/closet` | Shoppers | Reservations, saved garments, followed stores, alerts, reviews |
| Inventory | `#/inventory` | Stores | Creation, editing and deletion of listings; CSV and Instagram import |
| Drop planner | `#/planner` | Stores | Scheduling and immediate publication of drops; holds; analytics |
| Store settings | `#/storefront` | Stores | Public storefront details, donation opt-in and the donation inbox |
| Studio profile | `#/studio` | Service providers | Studio details with preview |
| Administration | `#/admin` | Administrators | Verification badges and roles |
| Settings | `#/settings` | All account holders | Sessions and devices, global sign-out, password change |

After sign-in, each role is directed to its own workspace, and the corresponding navigation tabs appear in the header. Workspace pages visited without an appropriate account display a preview together with a sign-in prompt.

### 7.1 End-to-End Scenario

The following sequence exercises the principal workflow:

1. Sign in as `sunday@thryft.example`.
   - In **Inventory**, publish a listing with a photograph.
   - In the **Drop planner**, select it and choose **Publish now**.
2. Sign out, then sign in as `shopper@thryft.example`.
   - Follow Sunday Archive.
   - Open the new garment, save it to the closet, and reserve it.
3. Sign in as the store again, and mark the reservation as completed under **Reservations**.
4. As the shopper, open **Closet**, then **Reservations**, and submit a review. The review then appears on the storefront as a verified-purchase review.
5. From the item page, choose **Share to community**, write a short post and publish it.
6. On the **Donate** page, offer two garments to Second Stitch for pickup.
7. Sign in as `loop@thryft.example`. Under **Store settings**, accept the offer, then mark it as received. The platform's "pieces donated" figure increases accordingly.

---

## 8. Authentication, Cookies and Session Management

Authentication is the most security-sensitive component of the system, so its design is described in detail.

### 8.1 Token Model

| Property | Access token | Refresh token |
| -------- | ------------ | ------------- |
| Format | JWT (HS256, algorithm pinned) containing `sub` (user), `role` and `sid` (session identifier) | 48 random bytes, base64url-encoded |
| Lifetime | 15 minutes (`JWT_ACCESS_TTL`) | Remainder of the session: 30 days from sign-in (`REFRESH_TTL_DAYS`) |
| Client-side storage | JavaScript memory only; never written to localStorage or sessionStorage | httpOnly cookie `thryft_rt`, inaccessible to page scripts |
| Transmission | `Authorization: Bearer` header | Sent automatically by the browser, and only to `/api/auth/*` (cookie path `/api/auth`) |
| Server-side storage | Not stored | SHA-256 digest only, in `refresh_tokens` |

**Cookie attributes:**
- Always set: `HttpOnly; SameSite=Strict; Path=/api/auth; Expires=<end of session>`.
- Added when running in production, or when `COOKIE_SAMESITE=none`: `Secure`.

### 8.2 Definition of a Session

Each successful sign-in creates a session, represented as a family of refresh tokens sharing a `family_id`. The session records the user agent and IP address of the device, which are presented to the user on the Settings page. The session identifier is embedded in every access token as the `sid` claim.

### 8.3 Session Lifecycle

```
Sign-in or registration
  Server: creates a session (token family) and a refresh token record
          (digest, device, expiry)
  Response: Set-Cookie: thryft_rt=...; body contains { accessToken, user, sessionId }
  Client: retains the access token in memory

Each API request
  Client: Authorization: Bearer <access token>
  Server: verifies signature and expiry, then looks up session sid:
            active     -> request proceeds with the user's current role
            terminated -> 401 "Session ended"

Shortly before access token expiry (one minute), or on any 401 response
  Client: POST /api/auth/refresh (cookie attached by the browser)
  Server: rotation; the presented token is marked as used, and a new token is
          issued in the same family with the same expiry, together with a new
          access token

Page reload
  Client: memory is empty, so POST /api/auth/refresh restores the session from
          the cookie

Sign-out
  Client: POST /api/auth/logout
  Server: revokes the session and clears the cookie; outstanding access tokens
          are rejected immediately
```

### 8.4 Properties Guaranteed by the Design

1. **Immediate revocation.** Because every authenticated request verifies that its session is active, the following take effect on the next request rather than when the access token expires:
   - sign-out;
   - termination of a specific device;
   - global sign-out;
   - a password change;
   - an administrative role change.
2. **Refresh token reuse detection.** Each refresh token is valid for a single use. If a token that was rotated more than 30 seconds earlier is presented again, it is presumed compromised and the entire session is revoked.
3. **Concurrency across browser tabs.** All tabs share one cookie and therefore one session. Three mechanisms prevent spurious sign-outs:
   - The client serialises refresh operations across tabs with the Web Locks API.
   - The server accepts a token rotated within the preceding 30 seconds, provided its session is still active. This treats the event as a race between tabs rather than as theft.
   - Sign-in and sign-out events are broadcast to all tabs through a `BroadcastChannel`. When a session is terminated elsewhere, every tab signs out and informs the user.
4. **Absolute session lifetime.** Rotation does not extend a session. Re-authentication is required 30 days after sign-in.
5. **Cross-site request forgery protection.** Two measures apply:
   - In addition to `SameSite=Strict`, the endpoints that act on the cookie (`register`, `login`, `refresh` and `logout`) reject requests whose `Origin` header is not on the configured allow-list (`CORS_ORIGINS`, plus any localhost port during development).
   - All other endpoints require the bearer header, which a third-party site cannot supply.
6. **Non-cacheable credentials.** All responses under `/api/auth` carry `Cache-Control: no-store`.
7. **Password change.** The current password is required. On success, all other sessions are terminated while the current device remains signed in.
8. **Resistance to account enumeration and brute force.** Unknown email addresses and incorrect passwords produce identical error messages. A comparison against a dummy hash equalises response timing. Authentication endpoints are rate-limited to 20 requests per 15 minutes per IP address.

### 8.5 Same-Origin Deployment

The browser communicates only with the client's own origin. During development and preview, Vite proxies `/api` and `/uploads` to the API, so the refresh cookie is treated as first-party. Configuration for an API hosted on a separate domain is described in Section 15.

### 8.6 Non-Browser Clients

Clients that do not retain cookies, such as Postman, may use the `refreshToken` value returned in the response body. They submit it as `{ "refreshToken": "..." }` to `/api/auth/refresh` or `/api/auth/logout`. Such clients do not send an `Origin` header, so the origin check does not apply to them.

---

## 9. Configuration

Server configuration is read from environment variables in `backend/src/config.js`. A documented template is provided in `backend/.env.example`.

| Variable | Default | Purpose |
| -------- | ------- | ------- |
| `NODE_ENV` | `development` | `production` enforces required secrets, HTTPS redirection and secure cookies |
| `PORT` | `4000` | API port |
| `DATABASE_URL` | `postgres://postgres:postgres@localhost:54328/thryft` | PostgreSQL connection string |
| `DATABASE_SSL` | Not set | `true` for hosted PostgreSQL providers |
| `CORS_ORIGINS` | `http://localhost:5173` | Comma-separated client origins permitted to call the API; also used as the CSRF allow-list |
| `APP_URL` | `http://localhost:5173` | Base URL used in email links |
| `JWT_SECRET` | Development value | Signing key; a long random value is mandatory in production |
| `JWT_ACCESS_TTL` | `15m` | Access token lifetime |
| `REFRESH_TTL_DAYS` | `30` | Session lifetime |
| `BCRYPT_ROUNDS` | `12` | Password hashing cost factor |
| `TOKEN_ENCRYPTION_KEY` | 64 zeros | 32-byte hexadecimal key for encrypting stored Instagram tokens; mandatory in production |
| `COOKIE_SAMESITE` | `strict` | `none` only when client and API are on different sites (requires HTTPS) |
| `TRUST_PROXY` | `0` in development, `1` in production | Required behind a load balancer for correct client IP and protocol detection |
| `HTTPS_KEY_FILE`, `HTTPS_CERT_FILE` | Not set | Enables direct TLS termination |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Not set | Web Push credentials, generated with `npm run vapid` |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | Not set | Email delivery; without `SMTP_HOST`, messages are written to the server log |
| `INSTAGRAM_GRAPH_URL` | `https://graph.instagram.com/v21.0` | Instagram API base URL |
| `HOLD_MINUTES` | `15` | Reservation duration |
| `SCHEDULER_INTERVAL_MS` | `30000` | Scheduler interval |
| `RATE_LIMIT_MAX`, `AUTH_RATE_LIMIT_MAX` | `300`, `20` | Requests per 15 minutes per IP address (entire API; authentication endpoints) |
| `UPLOAD_MAX_BYTES`, `UPLOAD_DIR` | 2 MB, `backend/uploads` | Image upload limit and storage location |

Client variables are applied at build time:

| Variable | Purpose |
| -------- | ------- |
| `VITE_API_URL` | Absolute API URL when the API is hosted separately; when unset, the same-origin proxy is used |
| `API_PROXY` | Target of the Vite development and preview proxy (default `http://localhost:4000`) |

Secrets may be generated as follows:

```sh
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"   # JWT_SECRET
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"   # TOKEN_ENCRYPTION_KEY
```

---

## 10. Data Model

The schema, defined in `backend/src/db/schema.sql`, comprises fourteen relations.

| No. | Relation | Description |
| --- | -------- | ----------- |
| 1 | `users` | Accounts; `role` is one of shopper, store, provider or admin; bcrypt hash; email stored in lower case |
| 2 | `refresh_tokens` | SHA-256 digest of each refresh token, grouped by `family_id` (one family per session); records `user_agent`, `ip`, `expires_at`, `revoked_at` and `replaced_by` to support rotation and reuse detection |
| 3 | `stores` | Storefronts: city, type (thrift or upcycler), shipping policy, WhatsApp number, verification status, encrypted Instagram token |
| 4 | `listings` | Garments; `status` progresses from draft to scheduled, live and sold; image filename; generated full-text `search` column |
| 5 | `drops` | Scheduled releases, with `published_at` and `notified_at` |
| 6 | `drop_items` | Association between drops and listings |
| 7 | `follows` | Subscriptions of three kinds: a store (drop notifications), a listing (wishlist) or a search (alert criteria stored as JSONB) |
| 8 | `reservations` | Fifteen-minute holds, their completion, and the buyer's rating and review |
| 9 | `push_subscriptions` | Browser push endpoints |
| 10 | `service_providers` | Tailor and upcycler studios |
| 11 | `posts` | Community posts: author, body, optional photograph, optional tagged listing |
| 12 | `post_likes` | One row per user per liked post (composite primary key) |
| 13 | `post_comments` | Comments on posts |
| 14 | `donations` | Donation offers: donor, receiving store, description, number of pieces, method, pickup address, preferred date, status, store note, time of receipt |

In addition, `stores.accepts_donations` records whether a store participates in the donation programme.

### 10.1 Integrity Constraints

Integrity is enforced in the database itself rather than relying solely on application code:

- A CHECK constraint prevents an incomplete listing from leaving draft status.
- A partial unique index permits at most one open hold per listing.
- A CHECK constraint permits a rating only on a completed sale.
- A CHECK constraint on `follows` ensures that each row references exactly the target appropriate to its kind.
- A CHECK constraint requires a pickup address for every pickup donation.
- A CHECK constraint requires `received_at` to be set exactly when a donation's status is `received`.
- A post's tagged listing is set to NULL if the listing is deleted, and a tagged listing that returns to draft status is not exposed through the post.

### 10.2 Indexing

- A GIN index on the generated full-text column of `listings`.
- A composite B-tree index on `(city, category, price)` to support filtering.
- Indexes on the refresh token family and user identifier, so that the per-request session check remains efficient.
- Indexes supporting the feed (posts by creation time and by author), comment retrieval, and donation lists for donors and stores.

---

## 11. API Specification

All endpoints are prefixed with `/api`. Request and response bodies are JSON; listing creation additionally accepts `multipart/form-data` with an `image` field. Errors follow a uniform structure:

```json
{ "error": { "code": "bad_request", "message": "Some fields need attention.", "details": [{ "field": "price", "message": "..." }] } }
```

Access levels are abbreviated as follows. Administrators satisfy every role requirement.

| Abbreviation | Meaning |
| ------------ | ------- |
| P | Public |
| U | Any authenticated user |
| S | Store |
| SP | Service provider |
| A | Administrator |

### 11.1 Authentication and Sessions

| Method | Path | Access | Description |
| ------ | ---- | ------ | ----------- |
| POST | `/auth/register` | P | `{email, password, role, handle, city, description?, storeKind?}`; sets the refresh cookie |
| POST | `/auth/login` | P | `{email, password}`; sets the refresh cookie |
| POST | `/auth/refresh` | P | Cookie or `{refreshToken}`; performs rotation |
| POST | `/auth/logout` | P | Cookie or `{refreshToken}`; terminates the session and clears the cookie |
| GET | `/auth/me` | U | Current user, including store or provider profile |
| GET | `/auth/sessions` | U | Active sessions; `current: true` identifies the requesting device |
| DELETE | `/auth/sessions/:id` | U | Terminates one session (clears the cookie if it is the current session) |
| POST | `/auth/logout-all` | U | `{keepCurrent?: boolean}`; terminates all sessions, or all except the current one |
| POST | `/auth/password` | U | `{currentPassword, newPassword}`; terminates all other sessions |

### 11.2 Discovery

| Method | Path | Access |
| ------ | ---- | ------ |
| GET | `/listings?q&city&size&category&condition&minPrice&maxPrice&store&limit&offset` | P |
| GET | `/listings/facets` | P |
| GET | `/listings/:id` (includes `saved` and `hold.mine` for authenticated viewers) | P |
| GET | `/stores?city&kind&verified&q` | P |
| GET | `/stores/:slugOrName`, `/stores/:key/listings`, `/stores/:key/reviews` | P |
| GET | `/drops?city&store&following&upcoming`, `/drops/:id` | P |
| GET | `/providers?city&type`, `/providers/:id` | P |
| GET | `/impact`, `/push/public-key`, `/health` | P |

### 11.3 Shopper Operations

| Method | Path | Access |
| ------ | ---- | ------ |
| PUT, DELETE | `/stores/:key/follow` | U |
| GET | `/me/follows` | U |
| GET; PUT, DELETE | `/me/saved`; `/me/saved/:listingId` | U |
| GET, POST; DELETE | `/me/alerts`; `/me/alerts/:id` | U |
| POST | `/listings/:id/reservations` | U |
| GET | `/me/reservations` | U |
| POST | `/reservations/:id/cancel`, `/reservations/:id/review` | U |
| POST, DELETE | `/push/subscriptions` | U |

### 11.4 Store Operations

| Method | Path | Access |
| ------ | ---- | ------ |
| GET, PATCH | `/stores/me` | S |
| GET | `/stores/me/insights`, `/stores/me/listings?status`, `/stores/me/drops`, `/stores/me/reservations` | S |
| POST | `/listings` (JSON or multipart) | S |
| PATCH, DELETE | `/listings/:id` | S (owner only) |
| POST | `/listings/import` with `{rows: [...]}` | S |
| POST; DELETE | `/drops` (with `scheduledAt` or `publishNow: true`); `/drops/:id` | S |
| POST | `/reservations/:id/complete` | S |
| POST, DELETE; POST | `/stores/me/instagram`; `/stores/me/instagram/sync` | S |

### 11.5 Service Provider and Administrative Operations

| Method | Path | Access |
| ------ | ---- | ------ |
| GET, PUT | `/providers/me` | SP |
| GET; PATCH | `/admin/stores`; `/admin/stores/:id` with `{verified}` | A |
| GET; PATCH | `/admin/users?role`; `/admin/users/:id` with `{role}` | A |

### 11.6 Community Feed

| Method | Path | Access | Description |
| ------ | ---- | ------ | ----------- |
| GET | `/posts?author&limit&offset` | P | Feed, newest first; `likedByMe` is reported for authenticated viewers |
| GET | `/posts/:id` | P | A single post |
| POST | `/posts` | U | JSON or multipart: `{body, listingId?}` with an optional `image` |
| DELETE | `/posts/:id` | U | Author or administrator |
| PUT, DELETE | `/posts/:id/like` | U | Like or unlike; idempotent |
| GET | `/posts/:id/comments?limit&offset` | P | Comments in chronological order |
| POST | `/posts/:id/comments` | U | `{body}` |
| DELETE | `/posts/:id/comments/:commentId` | U | Comment author, post author or administrator |

### 11.7 Clothes Donations

| Method | Path | Access | Description |
| ------ | ---- | ------ | ----------- |
| GET | `/stores?acceptsDonations=true` | P | Stores accepting donations |
| POST | `/donations` | U | `{store, items, itemCount, method, pickupAddress?, preferredDate?}`; `store` may be an id, slug or name |
| GET | `/me/donations` | U | The caller's donation offers |
| POST | `/donations/:id/cancel` | U (donor) | From `pending` or `accepted` |
| GET | `/stores/me/donations?status` | S | The store's donation inbox |
| POST | `/donations/:id/respond` | S (receiving store) | `{decision: "accept" or "decline", note?}`, from `pending` |
| POST | `/donations/:id/received` | S (receiving store) | From `accepted` |

Status transitions are performed inside a transaction with a row lock, so that concurrent actions on the same offer cannot both succeed. Users other than the donor and the receiving store receive a 404 response, which does not reveal that the offer exists.

### 11.8 Instagram Caption Format

During synchronisation, each new image post becomes a draft listing. Captions of the following form are parsed into structured fields:

```
Vintage Cropped Denim Jacket
Size: M | Price: ₹2,950 | Condition: Gently used
Material: Denim, Category: Jackets, Measurements: Chest 40 in
```

Fields that cannot be parsed remain empty in the draft and must be completed by the seller before publication. Because the Instagram API requires a Business or Creator account and an access token, CSV import is provided as an alternative.

### 11.9 CSV Import Format

The header row is `title,size,price,condition,category,material,measurements[,description]`. Each row is validated independently: valid rows become drafts, and invalid rows are reported with their row numbers.

---

## 12. Background Processing and Notifications

The scheduler (`backend/src/jobs/scheduler.js`) runs within the API process at 30-second intervals. On each cycle it:

1. publishes drops whose scheduled time has passed, moving their listings to live status;
2. notifies each drop's followers exactly once, attempting Web Push first and falling back to email for recipients without a working push subscription;
3. evaluates saved-search alerts against newly published listings;
4. expires reservations whose hold period has elapsed;
5. deletes refresh tokens that expired more than one day earlier.

To enable push notifications, generate VAPID keys, add them to `.env` and restart the API:

```sh
cd backend
npm run vapid
```

When a shopper follows a store, the browser requests notification permission, and the service worker (`public/sw.js`) displays incoming drop notifications. If SMTP is not configured, outgoing emails are written to the server log so that the behaviour can still be observed.

---

## 13. Testing and Verification

### 13.1 Commands

```sh
cd backend
npm test                 # complete Jest suite: 134 unit and integration tests
npm run test:unit        # logic tests without a database
npm run test:integration # HTTP-level tests (Supertest) against a real PostgreSQL instance
npm run coverage         # coverage report written to backend/coverage/
npm run test:postman     # Postman collection via Newman (requires seeded data and a running API)
```

### 13.2 Unit Tests

Unit tests cover:
- the caption parser;
- token encryption and JWT verification;
- role-based access middleware;
- image type detection;
- validation schemas;
- helper functions.

### 13.3 Integration Tests

Integration tests start a temporary embedded PostgreSQL server on port 54329, or use `TEST_DATABASE_URL` if it is set.

**Session management:**
- refresh token rotation and reuse detection;
- concurrent refresh from two tabs;
- immediate invalidation of access tokens after sign-out;
- listing and termination of sessions;
- global sign-out, with and without retaining the current device;
- termination of other sessions after a password change;
- immediate effect of role changes;
- rejection of cross-origin requests;
- cookie attributes and cache headers.

**Application domain:**
- registration and input validation;
- role-based access control;
- listing creation and modification, with ownership checks;
- image uploads;
- full-text search and filtering;
- CSV import;
- exclusive holds under contention (five concurrent buyers, exactly one succeeds);
- sale completion and reviews;
- drop scheduling and publication;
- push-to-email fallback;
- alerts and the wishlist;
- analytics, impact estimation and service providers;
- Instagram synchronisation against a simulated Graph API.

**Community feed and donations:**
- posting with and without photographs, and with tagged listings;
- removal of uploaded files when a post is rejected or deleted;
- likes (per user, idempotent) and comments;
- moderation rights of authors, post owners and administrators;
- absence of email addresses in public responses;
- the donation opt-in and input validation;
- every permitted and forbidden status transition, and the access rights of donor, store and third parties;
- concurrent responses to one offer (exactly one succeeds);
- notifications to store and donor;
- the donated-pieces figure in the impact report.

### 13.4 Interface Tests

The Postman collection (`backend/postman/thryft.postman_collection.json`) contains 83 requests with 99 assertions, intended to run in sequence. It may be imported into Postman or regenerated with `npm run postman`. Because authentication endpoints are rate-limited, consecutive runs require the API to be restarted.

---

## 14. Security Considerations

| Concern | Mitigation |
| ------- | ---------- |
| Password storage | bcrypt with 12 rounds; uniform error messages and constant-time comparison against a dummy hash to resist account enumeration |
| Session integrity | Described in Section 8 |
| Authorisation | Role checks on every protected route; ownership checks on listings, drops, reservations and sessions |
| Input validation | Every request body, query string and path parameter is validated with zod |
| SQL injection | Exclusively parameterised queries; search terms are reduced to letters and digits before conversion to a text-search query |
| File uploads | Restricted to JPEG, PNG and WebP up to 2 MB; content verified by magic bytes rather than the declared MIME type; random filenames |
| Secrets at rest | Instagram tokens encrypted with AES-256-GCM and never returned by the API; refresh tokens stored only as digests |
| Transport | Security headers (helmet), CORS allow-list, HTTPS redirection and `Secure` cookies in production |
| Abuse prevention | 300 requests per 15 minutes per IP address across the API; 20 for authentication endpoints |
| Error disclosure | Unexpected errors are reported as a generic server error; stack traces are never returned to clients |

---

## 15. Deployment

The system can be deployed on free service tiers:

- **API:** Render or Railway.
- **Database:** Neon or Supabase.
- **Client:** Vercel or Netlify.

### 15.1 API Environment

The following variables should be set in production:

- `NODE_ENV=production`;
- strong values for `JWT_SECRET` and `TOKEN_ENCRYPTION_KEY`;
- `DATABASE_URL`, with `DATABASE_SSL=true` for hosted databases;
- `CORS_ORIGINS` set to the client's origin;
- `APP_URL` and `TRUST_PROXY=1`;
- VAPID keys and SMTP settings.

### 15.2 Client Hosting

Two configurations are supported:

- **Same site (recommended).** The client and API are served under one domain, with a reverse proxy routing `/api` and `/uploads` to the API. The refresh cookie remains first-party, and `SameSite=Strict` applies unchanged.
- **Separate sites.** The client is built with `VITE_API_URL` set to the API's address, and the API is configured with `COOKIE_SAMESITE=none`. HTTPS is mandatory in this configuration. The cookie is then transmitted cross-site and protected by the `Origin` allow-list.

### 15.3 Storage

Uploaded images are written to local disk. On platforms with ephemeral file systems, a persistent volume should be mounted at `UPLOAD_DIR`.

### 15.4 Static Assets

`npm run build` produces `frontend/dist/`, which can be deployed at the root of any static host. Hash-based routing requires no rewrite rules.

---

## 16. Troubleshooting

| Symptom | Resolution |
| ------- | ---------- |
| "Could not reach the Thryft API" | Start the API (`npm run dev` in `backend/`) and confirm that http://localhost:4000/api/health responds. |
| `EADDRINUSE` on port 4000, 5173 or 54328 | A previous process is still running. On Windows, identify it with `Get-NetTCPConnection -LocalPort 4000` and terminate it with `Stop-Process -Id <pid>`. |
| The database fails to start after an unclean shutdown | Confirm that no `postgres.exe` process remains, delete `backend/.pgdata/postmaster.pid`, and run `npm run db:local` again. |
| "Too many requests" during sign-in | The authentication rate limit (20 requests per 15 minutes) has been reached. Wait, or restart the API. For local testing only, `AUTH_RATE_LIMIT_MAX` may be increased. |
| The session is lost after a page reload | The refresh cookie is absent. Access the application through http://localhost:5173 (the proxy) rather than by opening `index.html` directly, and make sure cookies are permitted for localhost. |
| "Your session ended" | The session was terminated elsewhere: by a global sign-out, a password change, or expiry of the 30-day lifetime. Sign in again. |
| Push notifications are not received | Generate VAPID keys with `npm run vapid`, add them to `.env`, restart the API, and grant notification permission in the browser. Push requires `localhost` or HTTPS. |
| Images are missing after reseeding | The seed script copies images from `frontend/public/art/` into `backend/uploads/`. Confirm that the source directory exists. |
| A clean state is required | Run `npm run db:seed` while the database is running. |

---

## 17. Limitations and Future Work

- **Instagram synchronisation** is implemented, and has been tested only against a simulated Graph API. It has the following limitations:
  - Stores must paste an access token. The OAuth flow ("Connect with Instagram") is not implemented, and would require a Meta application identifier and secret.
  - Long-lived tokens expire after 60 days and are not refreshed automatically.
  - Only the 50 most recent posts are imported, because result pages are not followed.
  - For carousel posts, only the cover image is imported.
  - Synchronisation runs only on request; there is no scheduled synchronisation and no webhook subscription.
  - Production use requires each store to hold a Business or Creator account, and the Meta application to pass review for the `instagram_business_basic` permission.
- **Payments are deliberately outside the system's scope.** Transactions are completed through WhatsApp or Instagram after a reservation.
- **WhatsApp number and Instagram handle** can be changed through the storefront settings form, but cannot be removed.
- **Uploaded images are stored on local disk.** Object storage, such as Amazon S3, would be preferable for horizontally scaled deployments.
- **Community moderation** relies on authors and administrators deleting content. There is no reporting mechanism and no automated content filtering.
- **Donations** record the number of pieces but not their category, so they are not included in the estimates of textile mass and water.
- **Unimplemented features.** Email address verification and email-based password reset have not been implemented.
