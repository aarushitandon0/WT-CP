# Thryft backend

REST API for Thryft — a discovery, storefront and drop-notification layer for Instagram thrift stores in Pune and Mumbai. Node.js + Express, PostgreSQL, JSON over HTTPS.

## Run locally

Requires Node.js 22+ (tested on 24). No PostgreSQL install needed.

```sh
npm install
cp .env.example .env        # optional; the defaults already work locally
npm run db:local            # terminal 1: real PostgreSQL 18 on port 54328 (data in .pgdata/)
npm run db:seed             # terminal 2: schema + demo data
npm run dev                 # API on http://localhost:4000
```

Prefer Docker? `docker compose up -d` starts PostgreSQL on the same port instead of `db:local`.

Demo accounts (password `thryft-demo`):

| Email                       | Role                         |
| --------------------------- | ---------------------------- |
| `admin@thryft.example`      | admin                        |
| `sunday@thryft.example`     | store — Sunday Archive (Mumbai, verified) |
| `hemandhaw@thryft.example`  | store — Hem & Haw (Pune)     |
| `loop@thryft.example`       | store — Second Stitch (upcycler) |
| `shopper@thryft.example`    | shopper                      |
| `hemhouse@thryft.example`   | provider — Hem House (tailor) |

Optional: `npm run vapid` prints Web Push keys for `.env`; set `SMTP_*` to send real email (otherwise emails are logged).

## Architecture

```
Browser (React SPA + sw.js push handler)
        │  HTTPS · JSON · Bearer access token · httpOnly refresh cookie
        ▼
┌─ Request layer ── src/app.js, src/routes/, src/middleware/
│    helmet headers · CORS allow-list · JSON parsing · rate limiting
│    JWT check (auth.js) · role guard (requireRole) · zod validation · multer uploads
├─ Service layer ── src/services/
│    business rules + transactions (withTransaction): holds, drops, rotation, alerts…
├─ Data layer ───── src/data/
│    parameterised SQL only ($1, $2 …); whitelisted columns for updates
└─ PostgreSQL ───── src/db/schema.sql
     ▲
     └─ Scheduler (src/jobs/scheduler.js, every 30 s): publish due drops → notify
        followers (Web Push, email fallback) → match saved-search alerts → expire holds

External: Instagram API with Instagram Login (OAuth, ingestion) · browser push service (web-push / VAPID) · SMTP (nodemailer)
File storage: uploads/<uuid>.<ext>, referenced by LISTING.image_filename, served at /uploads/
```

## Database: fifteen relations

| # | Relation            | Purpose |
|---|---------------------|---------|
| 1 | `users`             | Accounts; `role` ∈ shopper, store, provider, admin; bcrypt hash |
| 2 | `refresh_tokens`    | SHA-256 of each refresh token, grouped by login `family_id` for rotation / reuse detection |
| 3 | `stores`            | Storefront: city, `kind` (thrift / upcycler), shipping policy, WhatsApp, verified badge, encrypted Instagram token |
| 4 | `listings`          | Standardized listing template; `status` draft → scheduled → live → sold; `image_filename`; generated `search` tsvector |
| 5 | `drops`             | Scheduled releases; `published_at`, `notified_at` |
| 6 | `drop_items`        | Listings in each drop |
| 7 | `follows`           | What a user watches: a **store** (drop alerts), a **listing** (wishlist) or a **search** (saved-search alert, criteria in JSONB) |
| 8 | `reservations`      | 15-minute holds; after a completed sale the buyer can leave a **rating + review** (verified-purchase reviews) |
| 9 | `push_subscriptions`| Browser Web Push endpoints |
| 10| `service_providers` | Tailor / upcycler studio profiles |
| 11| `posts`             | Community feed posts: body, optional photo, optional tagged listing |
| 12| `post_likes`        | One like per user per post |
| 13| `post_comments`     | Comments on posts |
| 14| `donations`         | Clothes donation offers: donor, store, pieces, drop-off or pickup, status (pending, accepted, declined, received, cancelled) |

| 15| `email_tokens`      | Single-use emailed links (verify email, reset password): SHA-256 of the token, purpose, expiry, used time |

`stores.accepts_donations` marks stores that take donations. `users.email_verified_at` records email verification. The Instagram columns on `stores` hold the encrypted token, its expiry and last renewal, the Instagram account ids, the auto-import flag, a reconnect message, the hashed pending OAuth state, and media whose imported draft was deleted. `listings.gallery` holds extra photos (carousel slides).

Indexes: GIN full-text index `listings_search_idx` on the generated tsvector (title, category, material, city, description); combined B-tree `listings_city_category_price_idx (city, category, price)`. Integrity rules live in the database too: a CHECK stops incomplete listings from going public, a partial unique index allows only one open hold per listing, and a CHECK only allows reviews on completed sales.

## Feature coverage

| Feature (from the project brief)                     | Where |
|------------------------------------------------------|-------|
| Unified catalogue, keyword search, filters by city / size / category / condition / price | `GET /api/listings` |
| Store profile: shipping policy, price range, size range, rating, sales count | `GET /api/stores/:key` |
| Credibility: verified badge, verified-purchase reviews, transaction count | `PATCH /api/admin/stores/:id`, `POST /api/reservations/:id/review`, `GET /api/stores/:key/reviews` |
| **Drop notifications** (headline feature): follow, schedule, server-timed publish, Web Push + email fallback | `PUT /api/stores/:key/follow`, `POST /api/drops`, scheduler |
| One-tap drop announcement                            | `POST /api/drops` with `publishNow: true` |
| Wishlist                                             | `PUT/DELETE /api/me/saved/:id`, `GET /api/me/saved` |
| Alerts: "size M denim jacket under ₹X anywhere"      | `POST /api/me/alerts` — fired when matching pieces go live |
| Standardized listing template                        | zod schemas + DB CHECK constraint |
| Structured reservation that routes to Instagram / WhatsApp | `POST /api/listings/:id/reservations` returns contact links |
| Instagram Login (OAuth), 60-day token auto-renewal, paginated import, every carousel photo, scheduled auto-import, Meta deauthorize and data-deletion callbacks | `/api/stores/me/instagram/*`, `/api/instagram/*` |
| Email verification and password reset (single-use hashed links, every session ended on reset) | `/api/auth/verify-email`, `/api/auth/password/forgot`, `/api/auth/password/reset` |
| CSV bulk upload fallback                             | `POST /api/listings/import` |
| Seller analytics: views, saves, most-wanted sizes & categories, follower growth | `GET /api/stores/me/insights` |
| Tailor directory + "Need this altered?" after a hold | `GET /api/providers`, `suggestedProviders` on reservations |
| Stores that also do customization                    | `stores.offers_customization` |
| Upcycler storefronts with their own discovery tab   | `stores.kind`, `GET /api/stores?kind=upcycler` |
| Impact tracker (items given a second life, kg diverted, water saved) | `GET /api/impact`, also per store in insights |
| Heritage / vintage category                          | categories are free text (e.g. "Heritage") |
| Auth: JWT access, rotating refresh, bcrypt, RBAC over four roles | `src/routes/auth.js`, `src/middleware/auth.js` |
| Community feed: posts with photos and tagged pieces, likes, comments, author/admin moderation | `/api/posts` |
| Clothes donations: opt-in stores, drop-off or pickup offers, accept/decline, received, donor cancel, notifications, counted in impact | `/api/donations`, `GET /api/me/donations`, `GET /api/stores/me/donations` |

## API reference

All bodies are JSON. Errors look like `{ "error": { "code", "message", "details?" } }`.
🔓 public · 👤 any signed-in user · 🏪 store · ✂️ provider · 🛡 admin.

**Auth** — `POST /api/auth/register` 🔓 · `POST /api/auth/login` 🔓 · `POST /api/auth/refresh` 🔓 (cookie or `{refreshToken}`) · `POST /api/auth/logout` · `GET /api/auth/me` 👤

**Sessions** 👤 — `GET /api/auth/sessions` (one per signed-in device, `current` marks this one) · `DELETE /api/auth/sessions/:id` · `POST /api/auth/logout-all {keepCurrent?}` · `POST /api/auth/password {currentPassword, newPassword}` (ends every other session)

**Email links**: `POST /api/auth/verify-email {token}` (public) · `POST /api/auth/verify-email/resend` (signed in) · `POST /api/auth/password/forgot {email}` (public, always 202) · `POST /api/auth/password/reset {token, newPassword}` (public, ends every session)

**Discovery** 🔓 — `GET /api/listings?q&city&size&category&condition&minPrice&maxPrice&store&limit&offset` · `GET /api/listings/facets` · `GET /api/listings/:id` · `GET /api/stores?city&kind&verified&q` · `GET /api/stores/:slugOrName` · `GET /api/stores/:key/listings` · `GET /api/stores/:key/reviews` · `GET /api/drops?city&store&following&upcoming` · `GET /api/drops/:id` · `GET /api/providers?city&type` · `GET /api/providers/:id` · `GET /api/impact` · `GET /api/push/public-key` · `GET /api/health`

**Shopper** 👤 — `PUT|DELETE /api/stores/:key/follow` · `GET /api/me/follows` · `GET /api/me/saved` · `PUT|DELETE /api/me/saved/:listingId` · `GET|POST /api/me/alerts` · `DELETE /api/me/alerts/:id` · `POST /api/listings/:id/reservations` · `GET /api/me/reservations` · `POST /api/reservations/:id/cancel` · `POST /api/reservations/:id/review` · `POST|DELETE /api/push/subscriptions`

**Store** 🏪 — `GET|PATCH /api/stores/me` · `GET /api/stores/me/insights` · `GET /api/stores/me/listings?status` · `POST /api/listings` (JSON or multipart with `image`) · `PATCH|DELETE /api/listings/:id` · `POST /api/listings/import` · `POST /api/drops` · `DELETE /api/drops/:id` · `GET /api/stores/me/drops` · `GET /api/stores/me/reservations` · `POST /api/reservations/:id/complete` · `GET|PATCH|DELETE /api/stores/me/instagram` (status, `{autoSync}`, disconnect) · `POST /api/stores/me/instagram/authorize` (Instagram Login URL) · `POST /api/stores/me/instagram/sync` · `POST /api/stores/me/instagram` (developer token fallback)

**Instagram callbacks** (called by Instagram): `GET /api/instagram/callback` · `POST /api/instagram/deauthorize` · `POST /api/instagram/data-deletion` · `GET /api/instagram/data-deletion?code`

**Provider** ✂️ — `GET|PUT /api/providers/me`

**Admin** 🛡 — `GET /api/admin/stores` · `PATCH /api/admin/stores/:id {verified}` · `GET /api/admin/users?role` · `PATCH /api/admin/users/:id {role}`

**Community feed**: `GET /api/posts?author&limit&offset` (public) · `GET /api/posts/:id` (public) · `POST /api/posts` (JSON or multipart with `image`; `{body, listingId?}`) · `DELETE /api/posts/:id` (author or admin) · `PUT|DELETE /api/posts/:id/like` · `GET|POST /api/posts/:id/comments` · `DELETE /api/posts/:id/comments/:commentId` (comment author, post author or admin)

**Clothes donations**: `GET /api/stores?acceptsDonations=true` (public) · `POST /api/donations {store, items, itemCount, method, pickupAddress?, preferredDate?}` · `GET /api/me/donations` · `POST /api/donations/:id/cancel` (donor) · `GET /api/stores/me/donations?status` (store) · `POST /api/donations/:id/respond {decision, note?}` (store) · `POST /api/donations/:id/received` (store)

### Instagram caption format

Sync turns each new image post into a draft. Sellers caption posts like:

```
Vintage Cropped Denim Jacket
Size: M | Price: ₹2,950 | Condition: Gently used
Material: Denim · Category: Jackets · Measurements: Chest 40 in
```

Missing fields stay blank in the draft; the seller completes them before publishing. Instagram's API requires a Business/Creator account and app review, so the CSV import is the fallback.

## Testing

```sh
npm test                 # all Jest suites (unit + integration), 159 tests
npm run test:unit        # pure logic, no database
npm run test:integration # Supertest against a real PostgreSQL
npm run coverage         # ≈91% statements
npm run test:postman     # Postman collection via Newman (needs `npm run db:seed` + running API)
```

- **Unit (Jest)** — caption parser, token encryption, JWT verification, RBAC middleware, image sniffing, validation schemas, slug / impact / message helpers.
- **Integration (Supertest)** — a throwaway embedded PostgreSQL starts automatically on port 54329 (or set `TEST_DATABASE_URL`). Covers registration, login, refresh rotation and reuse detection, RBAC, listing CRUD and ownership, uploads, full-text search and filters, CSV import, exclusive holds (5 concurrent buyers → exactly 1 wins), sale completion and reviews, drop scheduling and publication, push → email fallback, saved-search alerts, wishlist, analytics, impact, providers, push subscriptions, Instagram Login, token renewal, paginated and carousel import, scheduled import and the Meta callbacks against a fake Instagram, and email verification and password reset.
- **Interface (Postman)** — `postman/thryft.postman_collection.json`, 98 requests with 119 assertions, run in order on freshly seeded data. Import into Postman, or regenerate with `npm run postman`. The auth rate limit (20 per 15 min) means back-to-back runs need an API restart.

## Security notes

- Passwords: bcrypt, 12 rounds. Login gives the same error for unknown email and wrong password, and compares against a dummy hash so timing does not reveal accounts.
- Sessions: each login is a session (a refresh-token family) with its device (user agent, IP). Sessions last 30 days from sign-in; rotation does not extend them.
- Access tokens: HS256 JWT, 15 minutes, algorithm pinned, carrying the session id (`sid`). Every authenticated request checks that the session is still live and reads the role from the database, so logout, "sign out everywhere", a revoked device, a password change or an admin role change take effect immediately, not when the token expires.
- Refresh tokens: random 48 bytes, stored as SHA-256, httpOnly `SameSite=Strict` cookie scoped to `/api/auth`, rotated on every use. Replaying a rotated token revokes the whole session, except within 30 seconds of rotation while the session is still live (two tabs refreshing at once is a race, not theft).
- CSRF: the cookie endpoints (`register`, `login`, `refresh`, `logout`) refuse requests whose `Origin` is not on the allow-list. Auth responses are `Cache-Control: no-store`.
- The SPA keeps the access token in memory only (never in web storage), serialises refreshes across tabs with the Web Locks API, and broadcasts sign-in/sign-out to other tabs.
- SQL: parameterised everywhere; search input is reduced to letters/digits before becoming a tsquery.
- Uploads: JPEG/PNG/WebP only, 2 MB, magic-byte check, random filenames.
- Instagram tokens: AES-256-GCM at rest, never returned by the API.
- Rate limits: 300 requests / 15 min per IP; 20 for auth endpoints. Helmet headers, CORS allow-list.

## Deploying

Free tiers work: Render / Railway for the API, Neon / Supabase for PostgreSQL (`DATABASE_SSL=true`), Vercel / Netlify for the frontend. In production set `NODE_ENV=production`, strong `JWT_SECRET` and `TOKEN_ENCRYPTION_KEY`, `CORS_ORIGINS`, `APP_URL`, `TRUST_PROXY=1`, VAPID keys and SMTP. If the frontend and API are on different domains, set `COOKIE_SAMESITE=none`. To serve HTTPS directly, set `HTTPS_KEY_FILE` and `HTTPS_CERT_FILE`. Uploaded images live on local disk; on hosts with ephemeral disks, mount a persistent volume at `UPLOAD_DIR`.

## Frontend

The frontend in `../frontend` is connected to this API. Run it with `npm run dev` in that folder while this API runs; Vite proxies `/api` and `/uploads` here. Its service worker (`public/sw.js`) accepts the push payload this API sends (`{ title, body, dropId }`).
