const fs = require("fs/promises");
const path = require("path");
const crypto = require("crypto");
const config = require("../config");
const { pool, withTransaction } = require("../db/pool");
const stores = require("../data/stores");
const listings = require("../data/listings");
const { parseCaption } = require("../utils/captionParser");
const { encrypt, decrypt, sha256, randomToken } = require("../utils/crypto");
const { looksLikeImage, deleteUpload } = require("../middleware/upload");
const { AppError, badRequest, forbidden } = require("../utils/errors");

// Instagram API with Instagram Login:
//   1. The seller is sent to Instagram to approve access (OAuth 2.0).
//   2. The returned code becomes a short-lived token, then a 60-day token.
//   3. The 60-day token is refreshed before it expires.
//   4. Posts are read page by page and become draft listings.

// Swappable so tests can stand in for Instagram.
let fetchImpl = (...args) => globalThis.fetch(...args);
const setFetch = (fn) => (fetchImpl = fn);

const PAGE_SIZE = 25;
const MAX_IMAGES = 8; // cover + up to seven gallery photos per listing
const STATE_TTL_MS = 10 * 60 * 1000;
const graphRoot = () => new URL(config.instagram.graphUrl).origin;
const oauthConfigured = () => Boolean(config.instagram.appId && config.instagram.appSecret);

// Every call to Instagram goes through here, so failures read the same way.
async function call(url, init = {}) {
  let res;
  try {
    res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(10000) });
  } catch {
    throw new AppError(502, "instagram_unreachable", "Instagram could not be reached. Try again.");
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body?.error) {
    const code = body?.error?.code ?? body?.code;
    const invalid = code === 190;
    throw new AppError(
      invalid ? 401 : 502,
      invalid ? "instagram_token_invalid" : "instagram_error",
      invalid
        ? "The Instagram connection expired or was revoked. Reconnect your account."
        : body?.error?.message || body?.error_message || "Instagram returned an error.",
    );
  }
  return body;
}

function graph(pathname, token, params = {}) {
  const url = new URL(config.instagram.graphUrl + pathname);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  url.searchParams.set("access_token", token);
  return call(url);
}

const expiryFrom = (seconds) =>
  Number(seconds) > 0 ? new Date(Date.now() + Number(seconds) * 1000) : null;

async function storeFor(user) {
  const store = await stores.findByOwner(pool, user.id);
  if (!store) throw forbidden("This account does not have a store.");
  return store;
}

// ── Connection status and settings ──

async function status(user) {
  const store = await storeFor(user);
  const s = await stores.instagramStatus(pool, store.id);
  return { ...s, oauthAvailable: oauthConfigured(), syncEveryHours: config.instagram.syncHours };
}

async function setAutoSync(user, { autoSync }) {
  const store = await storeFor(user);
  if (autoSync && !(await stores.getInstagramToken(pool, store.id)))
    throw badRequest("Connect Instagram before turning on automatic import.");
  await stores.setInstagramAutoSync(pool, store.id, autoSync);
  return status(user);
}

// ── OAuth: step 1, send the seller to Instagram ──
// The state is random, stored hashed against the store, valid for ten
// minutes and accepted once. The same value is also set in a cookie, so the
// callback must come back to the browser that started it.
async function authorizeUrl(user) {
  if (!oauthConfigured())
    throw new AppError(503, "instagram_not_configured", "Instagram login is not set up on this server.");
  const store = await storeFor(user);
  const state = randomToken(24);
  await stores.setOAuthState(pool, store.id, sha256(state), new Date(Date.now() + STATE_TTL_MS));
  const url = new URL(config.instagram.authorizeUrl);
  url.searchParams.set("client_id", config.instagram.appId);
  url.searchParams.set("redirect_uri", config.instagram.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", config.instagram.scope);
  url.searchParams.set("state", state);
  return { url: url.toString(), state, expiresInMs: STATE_TTL_MS };
}

// ── OAuth: step 2, Instagram sends the seller back with a code ──
async function completeAuthorization({ code, state, cookieState }) {
  if (!oauthConfigured())
    throw new AppError(503, "instagram_not_configured", "Instagram login is not set up on this server.");
  if (!state || !cookieState || state.length !== cookieState.length ||
      !crypto.timingSafeEqual(Buffer.from(state), Buffer.from(cookieState)))
    throw badRequest("The Instagram sign-in could not be matched to this browser. Start again.");
  const pending = await stores.takeOAuthState(pool, sha256(state));
  if (!pending) throw badRequest("The Instagram sign-in expired. Start again.");
  if (!code) throw badRequest("Instagram did not return an authorization code.");

  const short = await call(config.instagram.tokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: config.instagram.appId,
      client_secret: config.instagram.appSecret,
      grant_type: "authorization_code",
      redirect_uri: config.instagram.redirectUri,
      code,
    }),
  });
  // Older responses are flat; newer ones wrap the token in data[0].
  const granted = Array.isArray(short.data) ? short.data[0] || {} : short;
  if (!granted.access_token) throw new AppError(502, "instagram_error", "Instagram did not return a token.");

  const longUrl = new URL(graphRoot() + "/access_token");
  longUrl.searchParams.set("grant_type", "ig_exchange_token");
  longUrl.searchParams.set("client_secret", config.instagram.appSecret);
  longUrl.searchParams.set("access_token", granted.access_token);
  const long = await call(longUrl);

  const profile = await graph("/me", long.access_token, { fields: "id,user_id,username" });
  await stores.setInstagramConnection(pool, pending.id, {
    handle: profile.username || null,
    token: encrypt(long.access_token),
    accountIds: [granted.user_id, profile.id, profile.user_id],
    expiresAt: expiryFrom(long.expires_in),
  });
  return { storeId: pending.id, handle: profile.username };
}

// Developer fallback when the server has no Instagram app configured: the
// seller pastes a token generated in the Meta app dashboard.
async function connect(user, { accessToken, handle }) {
  const store = await storeFor(user);
  const profile = await graph("/me", accessToken, { fields: "id,user_id,username" });
  const cleanHandle = handle.replace(/^@/, "");
  if (profile.username && profile.username.toLowerCase() !== cleanHandle.toLowerCase())
    throw badRequest(`That token belongs to @${profile.username}, not @${cleanHandle}.`);
  await stores.setInstagramConnection(pool, store.id, {
    handle: cleanHandle,
    token: encrypt(accessToken),
    accountIds: [profile.id, profile.user_id],
    expiresAt: null,
  });
  return { connected: true, handle: cleanHandle };
}

async function disconnect(user) {
  const store = await storeFor(user);
  await stores.clearInstagram(pool, store.id);
  return { connected: false };
}

// ── Token refresh ──
// A token that Instagram rejects is kept but flagged, so the seller is asked to
// reconnect; a network failure is simply retried on the next run.
async function refreshToken(storeId) {
  const sealed = await stores.getInstagramToken(pool, storeId);
  if (!sealed) return { storeId, refreshed: false };
  const url = new URL(graphRoot() + "/refresh_access_token");
  url.searchParams.set("grant_type", "ig_refresh_token");
  url.searchParams.set("access_token", decrypt(sealed));
  try {
    const body = await call(url);
    if (!body.access_token) throw new AppError(502, "instagram_error", "Instagram did not return a token.");
    await stores.setInstagramToken(pool, storeId, {
      token: encrypt(body.access_token),
      expiresAt: expiryFrom(body.expires_in),
    });
    return { storeId, refreshed: true };
  } catch (error) {
    if (error.code === "instagram_token_invalid") await stores.setInstagramError(pool, storeId, error.message);
    return { storeId, refreshed: false, error: error.message };
  }
}

// ── Import ──

async function downloadImage(url) {
  if (!url) return null;
  try {
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) return null;
    const type = (res.headers.get("content-type") || "").split(";")[0];
    const ext = { "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp" }[type];
    const buf = Buffer.from(await res.arrayBuffer());
    if (!ext || buf.length > config.uploads.maxBytes * 4 || !looksLikeImage(buf)) return null;
    const filename = crypto.randomUUID() + ext;
    await fs.writeFile(path.join(config.uploads.dir, filename), buf);
    return filename;
  } catch {
    return null;
  }
}

// The photos of a post: every slide of a carousel (a video slide contributes
// its cover frame), or the single image.
function imageUrls(post) {
  const slides = post.children?.data;
  if (post.media_type === "CAROUSEL_ALBUM" && slides?.length) {
    const urls = slides
      .map((c) => (c.media_type === "VIDEO" ? c.thumbnail_url : c.media_url))
      .filter(Boolean);
    if (urls.length) return urls.slice(0, MAX_IMAGES);
  }
  return post.media_url ? [post.media_url] : [];
}

// Clothes are listed from photos; reels and videos are skipped.
const importable = (m) => m.media_type === "IMAGE" || m.media_type === "CAROUSEL_ALBUM";

const MEDIA_FIELDS =
  "id,caption,media_type,media_url,permalink,timestamp,children{media_type,media_url,thumbnail_url}";

async function createDraft(store, post) {
  const parsed = parseCaption(post.caption);
  const files = [];
  for (const url of imageUrls(post)) {
    const f = await downloadImage(url);
    if (f) files.push(f);
  }
  const date = post.timestamp ? new Date(post.timestamp).toLocaleDateString("en-IN") : "";
  try {
    return await listings.create(pool, store.id, store.city, {
      title: parsed.title || `Instagram post ${date}`.trim(),
      description: (post.caption || "").slice(0, 1000),
      size: parsed.size,
      price: parsed.price,
      condition: parsed.condition,
      category: parsed.category,
      material: parsed.material,
      measurements: parsed.measurements,
      imageFilename: files[0] || null,
      gallery: files.slice(1),
      status: "draft",
      source: "instagram",
      instagramMediaId: post.id,
    });
  } catch (e) {
    files.forEach(deleteUpload);
    // Another import (manual and scheduled at once) got there first.
    if (e.code === "23505") return null;
    throw e;
  }
}

// Reads posts newest first, a page at a time. The first import goes back up
// to INSTAGRAM_MAX_PAGES pages; later imports stop at the first page that
// reaches posts seen before. Posts already imported, or whose draft the seller
// deleted, are skipped.
async function syncStore(store) {
  const sealed = await stores.getInstagramToken(pool, store.id);
  if (!sealed) throw badRequest("Connect Instagram first.");
  const token = decrypt(sealed);
  const dismissed = await stores.dismissedMedia(pool, store.id);
  const created = [];
  let skipped = 0;
  let pages = 0;
  let after = null;
  try {
    do {
      const page = await graph("/me/media", token, {
        fields: MEDIA_FIELDS,
        limit: String(PAGE_SIZE),
        ...(after && { after }),
      });
      pages += 1;
      const posts = (page.data || []).filter(importable);
      const imported = await listings.existingMediaIds(pool, posts.map((p) => p.id));
      let reachedKnown = false;
      for (const post of posts) {
        if (imported.has(post.id) || dismissed.has(post.id)) {
          skipped += 1;
          reachedKnown = true;
          continue;
        }
        const draft = await createDraft(store, post);
        if (draft) created.push(draft);
        else skipped += 1;
      }
      after = page.paging?.next ? page.paging?.cursors?.after : null;
      if (reachedKnown) break;
    } while (after && pages < config.instagram.maxPages);
  } catch (error) {
    if (error.code === "instagram_token_invalid") await stores.setInstagramError(pool, store.id, error.message);
    throw error;
  }
  await stores.markSynced(pool, store.id);
  return { imported: created.length, skipped, pages, drafts: created };
}

async function sync(user) {
  return syncStore(await storeFor(user));
}

// ── Scheduled maintenance (called by the job scheduler) ──
// Refreshes tokens that are close to expiry, then imports for stores that
// turned on automatic import. Runs at most once per INSTAGRAM_MAINTENANCE_MS.
let lastRun = 0;
let running = false;

async function maintain() {
  const report = { refreshed: 0, refreshFailed: 0, synced: 0, imported: 0, syncFailed: 0 };
  for (const id of await stores.dueForTokenRefresh(pool)) {
    const r = await refreshToken(id);
    if (r.refreshed) report.refreshed += 1;
    else report.refreshFailed += 1;
  }
  for (const due of await stores.dueForSync(pool, config.instagram.syncHours)) {
    try {
      const store = await stores.findById(pool, due.id);
      const r = await syncStore(store);
      report.synced += 1;
      report.imported += r.imported;
    } catch (error) {
      report.syncFailed += 1;
      if (!config.isTest) console.error(`[instagram] import for store ${due.id} failed:`, error.message);
    }
  }
  return report;
}

function maintainIfDue(now = Date.now()) {
  if (running || now - lastRun < config.instagram.maintenanceMs) return null;
  running = true;
  lastRun = now;
  return maintain()
    .then((r) => {
      if (!config.isTest && (r.refreshed || r.refreshFailed || r.synced || r.syncFailed))
        console.log(
          `[instagram] ${r.refreshed} token(s) refreshed, ${r.refreshFailed} failed; ` +
            `${r.synced} store(s) imported ${r.imported} draft(s), ${r.syncFailed} failed`,
        );
      return r;
    })
    .catch((error) => {
      if (!config.isTest) console.error("[instagram] maintenance failed:", error.message);
    })
    .finally(() => {
      running = false;
    });
}

// ── Meta platform callbacks ──
// Instagram calls these with a signed_request: base64url(signature) "." base64url(JSON),
// signed with HMAC-SHA256 using the app secret.
function parseSignedRequest(signedRequest) {
  if (!oauthConfigured())
    throw new AppError(503, "instagram_not_configured", "Instagram login is not set up on this server.");
  const [sig, payload] = String(signedRequest || "").split(".");
  if (!sig || !payload) throw badRequest("Malformed signed request.");
  const expected = crypto.createHmac("sha256", config.instagram.appSecret).update(payload).digest();
  const given = Buffer.from(sig, "base64url");
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected))
    throw badRequest("Invalid signature.");
  let data;
  try {
    data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    throw badRequest("Malformed signed request.");
  }
  if (String(data.algorithm || "").toUpperCase() !== "HMAC-SHA256" || !data.user_id)
    throw badRequest("Malformed signed request.");
  return data;
}

// The person removed the app on Instagram: forget the token.
async function deauthorize(signedRequest) {
  const { user_id: accountId } = parseSignedRequest(signedRequest);
  const ids = await stores.findByInstagramAccount(pool, accountId);
  for (const id of ids) await stores.clearInstagram(pool, id);
  return { stores: ids.length };
}

// Confirmation codes are signed, so the status URL can be checked without
// storing anything: deletion is complete when the response is sent.
const deletionCode = (accountId, at) =>
  `${at}.${crypto.createHmac("sha256", config.instagram.appSecret).update(`${accountId}.${at}`).digest("base64url").slice(0, 22)}.${Buffer.from(String(accountId)).toString("base64url")}`;

function deletionStatus(code) {
  if (!oauthConfigured()) return null;
  const [at, , encodedId] = String(code || "").split(".");
  if (!at || !encodedId) return null;
  const accountId = Buffer.from(encodedId, "base64url").toString("utf8");
  const expected = deletionCode(accountId, at);
  if (expected.length !== code.length || !crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(code)))
    return null;
  return { status: "completed", completedAt: new Date(Number(at)).toISOString() };
}

// The person asked for their Instagram data to be deleted: the token and
// account ids, unpublished imported drafts with their photos, and the
// Instagram media ids on pieces the store already published.
async function deleteData(signedRequest) {
  const { user_id: accountId } = parseSignedRequest(signedRequest);
  const ids = await stores.findByInstagramAccount(pool, accountId);
  const files = [];
  for (const id of ids)
    await withTransaction(async (db) => {
      files.push(...(await listings.removeInstagramImports(db, id)));
      await stores.clearDismissedMedia(db, id);
      await stores.clearInstagram(db, id);
    });
  files.forEach(deleteUpload);
  const code = deletionCode(accountId, Date.now());
  return {
    url: `${config.instagram.redirectUri.replace(/\/callback$/, "")}/data-deletion?code=${encodeURIComponent(code)}`,
    confirmation_code: code,
  };
}

module.exports = {
  status, setAutoSync, authorizeUrl, completeAuthorization, connect, disconnect,
  refreshToken, sync, syncStore, maintain, maintainIfDue,
  deauthorize, deleteData, deletionStatus, parseSignedRequest, setFetch, oauthConfigured,
};
