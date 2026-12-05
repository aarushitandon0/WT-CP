const fs = require("fs/promises");
const path = require("path");
const crypto = require("crypto");
const config = require("../config");
const { pool } = require("../db/pool");
const stores = require("../data/stores");
const listings = require("../data/listings");
const { parseCaption } = require("../utils/captionParser");
const { encrypt, decrypt } = require("../utils/crypto");
const { looksLikeImage } = require("../middleware/upload");
const { AppError, badRequest, forbidden } = require("../utils/errors");

// Swappable so tests can stand in for graph.instagram.com.
let fetchImpl = (...args) => globalThis.fetch(...args);
const setFetch = (fn) => (fetchImpl = fn);

async function graph(pathname, token, params = {}) {
  const url = new URL(config.instagram.graphUrl + pathname);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  url.searchParams.set("access_token", token);
  let res;
  try {
    res = await fetchImpl(url, { signal: AbortSignal.timeout(10000) });
  } catch {
    throw new AppError(502, "instagram_unreachable", "Instagram could not be reached. Try again.");
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const expired = body?.error?.code === 190;
    throw new AppError(
      expired ? 401 : 502,
      expired ? "instagram_token_invalid" : "instagram_error",
      expired
        ? "The Instagram connection expired. Reconnect your account."
        : body?.error?.message || "Instagram returned an error.",
    );
  }
  return body;
}

async function storeFor(user) {
  const store = await stores.findByOwner(pool, user.id);
  if (!store) throw forbidden("This account does not have a store.");
  return store;
}

async function connect(user, { accessToken, handle }) {
  const store = await storeFor(user);
  const profile = await graph("/me", accessToken, { fields: "id,username" });
  const cleanHandle = handle.replace(/^@/, "");
  if (profile.username && profile.username.toLowerCase() !== cleanHandle.toLowerCase())
    throw badRequest(`That token belongs to @${profile.username}, not @${cleanHandle}.`);
  await stores.setInstagram(pool, store.id, { handle: cleanHandle, token: encrypt(accessToken) });
  return { connected: true, handle: cleanHandle };
}

async function disconnect(user) {
  const store = await storeFor(user);
  await stores.setInstagram(pool, store.id, { handle: store.instagramHandle, token: null });
  return { connected: false };
}

async function downloadImage(url) {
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

// Pull recent posts and turn new ones into draft listings. Sellers review the
// drafts, fill any gaps in the template, then publish or schedule them.
async function sync(user) {
  const store = await storeFor(user);
  const sealed = await stores.getInstagramToken(pool, store.id);
  if (!sealed) throw badRequest("Connect Instagram first.");
  const token = decrypt(sealed);
  const media = await graph("/me/media", token, {
    fields: "id,caption,media_type,media_url,permalink,timestamp",
    limit: "50",
  });
  const posts = (media.data || []).filter(
    (m) => m.media_url && (m.media_type === "IMAGE" || m.media_type === "CAROUSEL_ALBUM"),
  );
  const seen = await listings.existingMediaIds(pool, posts.map((p) => p.id));
  const created = [];
  for (const post of posts.filter((p) => !seen.has(p.id))) {
    const parsed = parseCaption(post.caption);
    const imageFilename = await downloadImage(post.media_url);
    const date = post.timestamp ? new Date(post.timestamp).toLocaleDateString("en-IN") : "";
    created.push(
      await listings.create(pool, store.id, store.city, {
        title: parsed.title || `Instagram post ${date}`.trim(),
        description: (post.caption || "").slice(0, 1000),
        size: parsed.size,
        price: parsed.price,
        condition: parsed.condition,
        category: parsed.category,
        material: parsed.material,
        measurements: parsed.measurements,
        imageFilename,
        status: "draft",
        source: "instagram",
        instagramMediaId: post.id,
      }),
    );
  }
  await stores.markSynced(pool, store.id);
  return { imported: created.length, skipped: posts.length - created.length, drafts: created };
}

module.exports = { connect, disconnect, sync, setFetch };
