-- Thryft schema: fifteen relations. Safe to run repeatedly.

-- 1. USER: every account. Role drives access control.
CREATE TABLE IF NOT EXISTS users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL UNIQUE CHECK (email = lower(email)),
  password_hash text NOT NULL,
  role          text NOT NULL CHECK (role IN ('shopper', 'store', 'provider', 'admin')),
  display_name  text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 64),
  city          text,
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- 2. REFRESH_TOKEN: rotating refresh tokens. Only a SHA-256 hash is stored.
-- Tokens issued from one login share a family; reuse of a rotated token revokes the family.
CREATE TABLE IF NOT EXISTS refresh_tokens (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  family_id   uuid NOT NULL,
  token_hash  text NOT NULL UNIQUE,
  expires_at  timestamptz NOT NULL,
  revoked_at  timestamptz,
  replaced_by uuid REFERENCES refresh_tokens (id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS refresh_tokens_family_idx ON refresh_tokens (family_id);
-- A family is one signed-in device ("session"). Device details let people
-- review and revoke their sessions; they are copied forward on rotation.
ALTER TABLE refresh_tokens ADD COLUMN IF NOT EXISTS user_agent text;
ALTER TABLE refresh_tokens ADD COLUMN IF NOT EXISTS ip text;
CREATE INDEX IF NOT EXISTS refresh_tokens_user_idx ON refresh_tokens (user_id);

-- 3. STORE: one storefront per store-role user. kind separates thrift stores
-- from upcyclers (who resell reworked pieces and get their own discovery tab).
CREATE TABLE IF NOT EXISTS stores (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id            uuid NOT NULL UNIQUE REFERENCES users (id) ON DELETE CASCADE,
  name                text NOT NULL CHECK (length(name) BETWEEN 1 AND 64),
  slug                text NOT NULL UNIQUE,
  city                text NOT NULL,
  kind                text NOT NULL DEFAULT 'thrift' CHECK (kind IN ('thrift', 'upcycler')),
  description         text NOT NULL DEFAULT '',
  shipping_policy     text NOT NULL DEFAULT '',
  whatsapp            text, -- inquiries route here or to Instagram DMs
  offers_customization boolean NOT NULL DEFAULT false,
  instagram_handle    text,
  instagram_token     text, -- AES-256-GCM ciphertext, never returned by the API
  instagram_synced_at timestamptz,
  verified            boolean NOT NULL DEFAULT false,
  created_at          timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS stores_name_lower_idx ON stores (lower(name));

-- 4. LISTING: one garment. Drafts may be incomplete; anything public must use the full template.
CREATE TABLE IF NOT EXISTS listings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id           uuid NOT NULL REFERENCES stores (id) ON DELETE CASCADE,
  title              text NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  description        text NOT NULL DEFAULT '',
  size               text CHECK (size IN ('XS', 'S', 'M', 'L', 'XL', 'XXL', 'One Size')),
  price              integer CHECK (price > 0),
  condition          text CHECK (condition IN ('New with tags', 'Like new', 'Gently used', 'Good', 'Visible wear')),
  category           text,
  material           text,
  measurements       text,
  city               text NOT NULL,
  image_filename     text, -- file in UPLOAD_DIR, served at /uploads/<filename>
  status             text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'scheduled', 'live', 'sold')),
  source             text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'csv', 'instagram')),
  instagram_media_id text UNIQUE,
  view_count         integer NOT NULL DEFAULT 0,
  search             tsvector GENERATED ALWAYS AS (
                       to_tsvector('english'::regconfig,
                         coalesce(title, '') || ' ' || coalesce(category, '') || ' ' ||
                         coalesce(material, '') || ' ' || coalesce(city, '') || ' ' ||
                         coalesce(description, ''))
                     ) STORED,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT listing_template_complete CHECK (
    status = 'draft' OR (size IS NOT NULL AND price IS NOT NULL AND condition IS NOT NULL
      AND category IS NOT NULL AND material IS NOT NULL AND measurements IS NOT NULL)
  )
);
-- Full-text index for keyword search.
CREATE INDEX IF NOT EXISTS listings_search_idx ON listings USING GIN (search);
-- Combined index for the city / category / price filters.
CREATE INDEX IF NOT EXISTS listings_city_category_price_idx ON listings (city, category, price);
CREATE INDEX IF NOT EXISTS listings_store_idx ON listings (store_id);

-- 5. DROP: a scheduled release. The scheduler publishes it at scheduled_at.
CREATE TABLE IF NOT EXISTS drops (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id     uuid NOT NULL REFERENCES stores (id) ON DELETE CASCADE,
  name         text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  description  text NOT NULL DEFAULT '',
  scheduled_at timestamptz NOT NULL,
  published_at timestamptz,
  notified_at  timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS drops_due_idx ON drops (scheduled_at) WHERE published_at IS NULL;

-- 6. DROP_ITEM: which listings belong to a drop.
CREATE TABLE IF NOT EXISTS drop_items (
  drop_id    uuid NOT NULL REFERENCES drops (id) ON DELETE CASCADE,
  listing_id uuid NOT NULL REFERENCES listings (id) ON DELETE CASCADE,
  position   integer NOT NULL DEFAULT 0,
  PRIMARY KEY (drop_id, listing_id)
);

-- 7. FOLLOW: something a user watches. One relation, three kinds:
--   store   -> drop notifications from that store
--   listing -> wishlist / saved piece
--   search  -> saved-search alert ("size M denim jacket under 2500 in Pune")
CREATE TABLE IF NOT EXISTS follows (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('store', 'listing', 'search')),
  store_id   uuid REFERENCES stores (id) ON DELETE CASCADE,
  listing_id uuid REFERENCES listings (id) ON DELETE CASCADE,
  criteria   jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT follow_target_matches_kind CHECK (
    (kind = 'store')   = (store_id IS NOT NULL) AND
    (kind = 'listing') = (listing_id IS NOT NULL) AND
    (kind = 'search')  = (criteria IS NOT NULL)
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS follows_store_unique ON follows (user_id, store_id) WHERE kind = 'store';
CREATE UNIQUE INDEX IF NOT EXISTS follows_listing_unique ON follows (user_id, listing_id) WHERE kind = 'listing';
CREATE INDEX IF NOT EXISTS follows_store_idx ON follows (store_id) WHERE kind = 'store';
CREATE INDEX IF NOT EXISTS follows_listing_idx ON follows (listing_id) WHERE kind = 'listing';
CREATE INDEX IF NOT EXISTS follows_search_idx ON follows (kind) WHERE kind = 'search';

-- 8. RESERVATION: a timed hold on a listing. After the store completes the
-- sale, the buyer can leave one rating + review (verified-purchase reviews).
CREATE TABLE IF NOT EXISTS reservations (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id uuid NOT NULL REFERENCES listings (id) ON DELETE CASCADE,
  buyer_id   uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  status     text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'expired', 'cancelled')),
  expires_at  timestamptz NOT NULL,
  rating      smallint CHECK (rating BETWEEN 1 AND 5),
  review      text CHECK (length(review) <= 600),
  reviewed_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT review_needs_completed_sale CHECK (rating IS NULL OR status = 'completed')
);
-- At most one open hold (or completed sale) per listing, enforced by the database.
CREATE UNIQUE INDEX IF NOT EXISTS reservations_one_open_idx
  ON reservations (listing_id) WHERE status IN ('active', 'completed');
CREATE INDEX IF NOT EXISTS reservations_buyer_idx ON reservations (buyer_id);

-- 9. PUSH_SUBSCRIPTION: a browser's Web Push endpoint.
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  endpoint   text NOT NULL UNIQUE,
  p256dh     text NOT NULL,
  auth       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS push_subscriptions_user_idx ON push_subscriptions (user_id);

-- 10. SERVICE_PROVIDER: tailor / upcycler studio profile.
CREATE TABLE IF NOT EXISTS service_providers (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL UNIQUE REFERENCES users (id) ON DELETE CASCADE,
  name         text NOT NULL CHECK (length(name) BETWEEN 1 AND 64),
  city         text NOT NULL,
  service_type text NOT NULL CHECK (service_type IN ('Alterations', 'Upcycling', 'Alterations / Upcycling')),
  services     text[] NOT NULL DEFAULT '{}',
  contact      text NOT NULL DEFAULT '',
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS service_providers_city_idx ON service_providers (city, service_type);

-- ── Community feed ──────────────────────────────────────────────────────────

-- 11. POST: a note on the community feed, optionally with a photo and a tagged
-- Thryft piece (e.g. "styled my new denim jacket").
CREATE TABLE IF NOT EXISTS posts (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  author_id      uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  body           text NOT NULL CHECK (length(body) BETWEEN 1 AND 1000),
  image_filename text, -- file in UPLOAD_DIR, served at /uploads/<filename>
  listing_id     uuid REFERENCES listings (id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS posts_created_idx ON posts (created_at DESC);
CREATE INDEX IF NOT EXISTS posts_author_idx ON posts (author_id);

-- 12. POST_LIKE: one like per user per post.
CREATE TABLE IF NOT EXISTS post_likes (
  post_id    uuid NOT NULL REFERENCES posts (id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (post_id, user_id)
);

-- 13. POST_COMMENT: replies under a post.
CREATE TABLE IF NOT EXISTS post_comments (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id    uuid NOT NULL REFERENCES posts (id) ON DELETE CASCADE,
  author_id  uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  body       text NOT NULL CHECK (length(body) BETWEEN 1 AND 500),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS post_comments_post_idx ON post_comments (post_id, created_at);

-- ── Clothes donations ───────────────────────────────────────────────────────

-- Stores opt in to receiving donated clothes.
ALTER TABLE stores ADD COLUMN IF NOT EXISTS accepts_donations boolean NOT NULL DEFAULT false;

-- 14. DONATION: clothes a person gives to a store, by drop-off or pickup.
-- pending -> accepted -> received, or pending -> declined; the donor may
-- cancel until the clothes are received.
CREATE TABLE IF NOT EXISTS donations (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  donor_id       uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  store_id       uuid NOT NULL REFERENCES stores (id) ON DELETE CASCADE,
  items          text NOT NULL CHECK (length(items) BETWEEN 1 AND 500),
  item_count     integer NOT NULL CHECK (item_count BETWEEN 1 AND 100),
  method         text NOT NULL CHECK (method IN ('dropoff', 'pickup')),
  pickup_address text CHECK (length(pickup_address) <= 300),
  preferred_date date,
  status         text NOT NULL DEFAULT 'pending'
                   CHECK (status IN ('pending', 'accepted', 'declined', 'received', 'cancelled')),
  store_note     text CHECK (length(store_note) <= 300),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  received_at    timestamptz,
  CONSTRAINT donation_pickup_needs_address CHECK (method <> 'pickup' OR pickup_address IS NOT NULL),
  CONSTRAINT donation_received_at CHECK ((status = 'received') = (received_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS donations_donor_idx ON donations (donor_id, created_at DESC);
CREATE INDEX IF NOT EXISTS donations_store_idx ON donations (store_id, created_at DESC);

-- ── Email verification and password reset ───────────────────────────────────

ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified_at timestamptz;

-- 15. EMAIL_TOKEN: a single-use link sent by email, to verify an address or to
-- reset a forgotten password. Only a SHA-256 hash of the token is stored.
CREATE TABLE IF NOT EXISTS email_tokens (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  purpose    text NOT NULL CHECK (purpose IN ('verify_email', 'reset_password')),
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  used_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS email_tokens_user_idx ON email_tokens (user_id, purpose);

-- ── Instagram connection ────────────────────────────────────────────────────
-- Connected through Instagram Login (OAuth). The long-lived token is refreshed
-- before it expires, and stores may opt in to a scheduled import.
ALTER TABLE stores ADD COLUMN IF NOT EXISTS instagram_account_ids text[] NOT NULL DEFAULT '{}';
ALTER TABLE stores ADD COLUMN IF NOT EXISTS instagram_token_expires_at timestamptz;
ALTER TABLE stores ADD COLUMN IF NOT EXISTS instagram_token_refreshed_at timestamptz;
ALTER TABLE stores ADD COLUMN IF NOT EXISTS instagram_auto_sync boolean NOT NULL DEFAULT false;
ALTER TABLE stores ADD COLUMN IF NOT EXISTS instagram_error text;
-- SHA-256 of the pending OAuth state, so a callback is accepted once.
ALTER TABLE stores ADD COLUMN IF NOT EXISTS instagram_oauth_state text;
ALTER TABLE stores ADD COLUMN IF NOT EXISTS instagram_oauth_expires_at timestamptz;
-- Posts whose imported draft the seller deleted; they are not imported again.
ALTER TABLE stores ADD COLUMN IF NOT EXISTS instagram_dismissed_media text[] NOT NULL DEFAULT '{}';
CREATE INDEX IF NOT EXISTS stores_instagram_accounts_idx ON stores USING GIN (instagram_account_ids);

-- Extra photos of a listing (e.g. the other slides of an Instagram carousel).
ALTER TABLE listings ADD COLUMN IF NOT EXISTS gallery text[] NOT NULL DEFAULT '{}';
