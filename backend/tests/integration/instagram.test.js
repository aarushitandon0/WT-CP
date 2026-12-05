const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const config = require("../../src/config");
const instagram = require("../../src/services/instagramService");
const { decrypt } = require("../../src/utils/crypto");
const { api, pool, resetDb, signUp, PNG } = require("../helpers/api");

const ACCOUNT = "17841400000000001";
const CDN = "https://cdn.instagram.test/";
const JACKET =
  "Vintage Denim Jacket\nSize: M | Price: ₹2,950 | Condition: Gently used\nMaterial: Denim · Category: Jackets · Measurements: Chest 40";

const image = (id, caption = `Piece ${id} ₹900`) => ({
  id, media_type: "IMAGE", media_url: CDN + id + ".png", caption, timestamp: "2026-11-01T10:00:00Z",
});
const carousel = (id) => ({
  id,
  media_type: "CAROUSEL_ALBUM",
  media_url: CDN + id + "-a.png",
  caption: "Silk scarf, three ways ₹900",
  children: {
    data: [
      { media_type: "IMAGE", media_url: CDN + id + "-a.png" },
      { media_type: "VIDEO", media_url: CDN + id + "-b.mp4", thumbnail_url: CDN + id + "-b.png" },
      { media_type: "IMAGE", media_url: CDN + id + "-c.png" },
    ],
  },
});
const video = (id) => ({ id, media_type: "VIDEO", media_url: CDN + id + ".mp4", caption: "reel" });

// A stand-in for instagram.com, api.instagram.com and graph.instagram.com.
function fakeInstagram() {
  const state = {
    pages: [[image("p5", JACKET), carousel("p4"), video("p3")], [image("p2"), image("p1")]],
    refreshFails: false,
    mediaCalls: 0,
    tokenUsed: null,
  };
  const fn = async (input, init = {}) => {
    const u = new URL(String(input));
    if (u.hostname === "cdn.instagram.test")
      return new Response(PNG, { headers: { "content-type": "image/png" } });
    if (u.hostname === "api.instagram.com" && u.pathname === "/oauth/access_token") {
      const body = new URLSearchParams(String(init.body));
      const ok =
        init.method === "POST" &&
        body.get("code") === "good-code" &&
        body.get("grant_type") === "authorization_code" &&
        body.get("client_id") === "test-app-id" &&
        body.get("client_secret") === "test-app-secret" &&
        body.get("redirect_uri") === "http://localhost:5173/api/instagram/callback";
      return ok
        ? Response.json({ data: [{ access_token: "IG-short", user_id: ACCOUNT, permissions: "instagram_business_basic" }] })
        : Response.json({ error_type: "OAuthException", code: 400, error_message: "Invalid authorization code" }, { status: 400 });
    }
    if (u.pathname === "/access_token") {
      const ok =
        u.searchParams.get("grant_type") === "ig_exchange_token" &&
        u.searchParams.get("client_secret") === "test-app-secret" &&
        u.searchParams.get("access_token") === "IG-short";
      return ok
        ? Response.json({ access_token: "IG-long-1", token_type: "bearer", expires_in: 5184000 })
        : Response.json({ error: { code: 100, message: "bad exchange" } }, { status: 400 });
    }
    if (u.pathname === "/refresh_access_token") {
      if (state.refreshFails)
        return Response.json({ error: { code: 190, message: "Session has expired" } }, { status: 400 });
      return Response.json({ access_token: "IG-long-2", token_type: "bearer", expires_in: 5184000 });
    }
    if (u.pathname.endsWith("/me"))
      return Response.json({ id: "app-scoped-9", user_id: ACCOUNT, username: "sundayarchive" });
    if (u.pathname.endsWith("/me/media")) {
      state.mediaCalls += 1;
      state.tokenUsed = u.searchParams.get("access_token");
      expect(u.searchParams.get("fields")).toContain("children{");
      const i = Number(u.searchParams.get("after") || 0);
      const more = i + 1 < state.pages.length;
      return Response.json({
        data: state.pages[i] || [],
        paging: { cursors: { before: "b", after: String(i + 1) }, ...(more && { next: "https://graph.instagram.com/next" }) },
      });
    }
    return new Response("{}", { status: 404 });
  };
  return { fn, state };
}

function signedRequest(payload, secret = "test-app-secret") {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(body).digest("base64url");
  return `${sig}.${body}`;
}

async function startOAuth(person) {
  const res = await api().post("/api/stores/me/instagram/authorize").set(person.auth);
  expect(res.status).toBe(200);
  return { res, state: new URL(res.body.url).searchParams.get("state") };
}

async function connect(person, code = "good-code") {
  const { state } = await startOAuth(person);
  return api()
    .get(`/api/instagram/callback?code=${code}&state=${state}`)
    .set("Cookie", `thryft_igs=${state}`);
}

const landing = (res) => new URLSearchParams(res.headers.location.split("?")[1]);
const status = async (person) => (await api().get("/api/stores/me/instagram").set(person.auth)).body;
const uploadExists = (url) => fs.existsSync(path.join(config.uploads.dir, path.basename(url)));

let seller, fake;
beforeEach(async () => {
  await resetDb();
  fake = fakeInstagram();
  instagram.setFetch(fake.fn);
  seller = await signUp("store", { handle: "Sunday Archive", city: "Mumbai" });
});
afterAll(() => pool.end());

describe("connecting with Instagram Login (OAuth)", () => {
  test("authorize returns the Instagram consent URL and binds the state to this browser", async () => {
    const { res, state } = await startOAuth(seller);
    const url = new URL(res.body.url);
    expect(url.origin + url.pathname).toBe("https://www.instagram.com/oauth/authorize");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: "test-app-id",
      redirect_uri: "http://localhost:5173/api/instagram/callback",
      response_type: "code",
      scope: "instagram_business_basic",
    });
    expect(state.length).toBeGreaterThanOrEqual(32);
    const cookie = res.headers["set-cookie"].find((c) => c.startsWith("thryft_igs="));
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Lax/);
    expect(cookie).toMatch(/Path=\/api\/instagram/);
    // Stored hashed, never in clear.
    const { rows } = await pool.query("SELECT instagram_oauth_state FROM stores");
    expect(rows[0].instagram_oauth_state).not.toBe(state);
  });

  test("the callback exchanges the code for a 60-day token and lands on store settings", async () => {
    const res = await connect(seller);
    expect(res.status).toBe(303);
    expect(res.headers.location).toMatch(/^http:\/\/localhost:5173\/#\/storefront\?/);
    expect(Object.fromEntries(landing(res))).toEqual({ instagram: "connected", handle: "sundayarchive" });

    const s = await status(seller);
    expect(s).toMatchObject({ connected: true, handle: "sundayarchive", oauthAvailable: true, autoSync: false, error: null });
    const days = (new Date(s.tokenExpiresAt) - Date.now()) / 86400000;
    expect(days).toBeGreaterThan(59);
    expect(days).toBeLessThanOrEqual(60);

    const { rows } = await pool.query("SELECT instagram_token, instagram_account_ids FROM stores");
    expect(rows[0].instagram_token).not.toContain("IG-long");
    expect(decrypt(rows[0].instagram_token)).toBe("IG-long-1");
    expect(rows[0].instagram_account_ids.sort()).toEqual([ACCOUNT, "app-scoped-9"].sort());
    // The public storefront shows only that Instagram is connected.
    const pub = (await api().get("/api/stores/sunday-archive")).body;
    expect(pub.instagramConnected).toBe(true);
    expect(JSON.stringify(pub)).not.toMatch(/IG-long|instagram_token|tokenExpiresAt/);
  });

  test("a state is accepted once, only with its cookie, and only in time", async () => {
    const { state } = await startOAuth(seller);
    const noCookie = await api().get(`/api/instagram/callback?code=good-code&state=${state}`);
    expect(landing(noCookie).get("instagram")).toBe("error");
    expect(landing(noCookie).get("message")).toMatch(/could not be matched/);

    const other = await api()
      .get(`/api/instagram/callback?code=good-code&state=${state}`)
      .set("Cookie", `thryft_igs=${"x".repeat(state.length)}`);
    expect(landing(other).get("instagram")).toBe("error");

    const ok = await api()
      .get(`/api/instagram/callback?code=good-code&state=${state}`)
      .set("Cookie", `thryft_igs=${state}`);
    expect(landing(ok).get("instagram")).toBe("connected");

    const replay = await api()
      .get(`/api/instagram/callback?code=good-code&state=${state}`)
      .set("Cookie", `thryft_igs=${state}`);
    expect(landing(replay).get("message")).toMatch(/expired/);

    const late = await startOAuth(seller);
    await pool.query("UPDATE stores SET instagram_oauth_expires_at = now() - interval '1 second'");
    const expired = await api()
      .get(`/api/instagram/callback?code=good-code&state=${late.state}`)
      .set("Cookie", `thryft_igs=${late.state}`);
    expect(landing(expired).get("message")).toMatch(/expired/);
  });

  test("a refused code or a cancelled consent leaves the store unconnected", async () => {
    const bad = await connect(seller, "bad-code");
    expect(landing(bad).get("instagram")).toBe("error");
    expect(landing(bad).get("message")).toBe("Invalid authorization code");

    const cancelled = await api().get(
      "/api/instagram/callback?error=access_denied&error_reason=user_denied&error_description=The+user+denied+your+request.",
    );
    expect(Object.fromEntries(landing(cancelled))).toEqual({
      instagram: "error",
      message: "The user denied your request.",
    });
    expect((await status(seller)).connected).toBe(false);
  });

  test("only stores can connect, and only when the server has an Instagram app", async () => {
    const shopper = await signUp("shopper");
    expect((await api().post("/api/stores/me/instagram/authorize").set(shopper.auth)).status).toBe(403);
    const saved = config.instagram.appId;
    config.instagram.appId = "";
    try {
      const res = await api().post("/api/stores/me/instagram/authorize").set(seller.auth);
      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe("instagram_not_configured");
      expect((await status(seller)).oauthAvailable).toBe(false);
    } finally {
      config.instagram.appId = saved;
    }
  });

  test("disconnecting forgets the token but keeps the public handle", async () => {
    await connect(seller);
    await api().patch("/api/stores/me/instagram").set(seller.auth).send({ autoSync: true });
    expect((await api().delete("/api/stores/me/instagram").set(seller.auth)).body).toEqual({ connected: false });
    expect(await status(seller)).toMatchObject({ connected: false, handle: "sundayarchive", autoSync: false });
    const { rows } = await pool.query("SELECT instagram_token, instagram_account_ids FROM stores");
    expect(rows[0]).toEqual({ instagram_token: null, instagram_account_ids: [] });
  });
});

describe("importing posts", () => {
  test("reads every page on the first import and keeps all carousel photos", async () => {
    await connect(seller);
    const r = (await api().post("/api/stores/me/instagram/sync").set(seller.auth)).body;
    expect(r).toMatchObject({ imported: 4, skipped: 0, pages: 2 });
    expect(fake.state.tokenUsed).toBe("IG-long-1");
    const scarf = r.drafts.find((d) => d.title.startsWith("Silk scarf"));
    expect(scarf.image).toMatch(/\.png$/);
    expect(scarf.gallery).toHaveLength(2); // a photo slide and a video slide's cover
    for (const url of [scarf.image, ...scarf.gallery]) expect(uploadExists(url)).toBe(true);
    expect(r.drafts.every((d) => d.status === "draft" && d.source === "instagram")).toBe(true);

    // The gallery is part of the listing everywhere it is read.
    const detail = (await api().get(`/api/listings/${scarf.id}`).set(seller.auth)).body;
    expect(detail.gallery).toEqual(scarf.gallery);
  });

  test("later imports stop at posts seen before and pick up only new ones", async () => {
    await connect(seller);
    await api().post("/api/stores/me/instagram/sync").set(seller.auth);
    const again = (await api().post("/api/stores/me/instagram/sync").set(seller.auth)).body;
    expect(again).toMatchObject({ imported: 0, pages: 1 });

    fake.state.pages[0].unshift(image("p6", "Linen shirt ₹1,200"));
    const fresh = (await api().post("/api/stores/me/instagram/sync").set(seller.auth)).body;
    expect(fresh).toMatchObject({ imported: 1, pages: 1 });
    expect(fresh.drafts[0].title).toMatch(/Linen shirt/);
  });

  test("a deleted import is not brought back, and its photos are removed", async () => {
    await connect(seller);
    const { drafts } = (await api().post("/api/stores/me/instagram/sync").set(seller.auth)).body;
    const scarf = drafts.find((d) => d.title.startsWith("Silk scarf"));
    expect((await api().delete(`/api/listings/${scarf.id}`).set(seller.auth)).status).toBe(204);
    await new Promise((r) => setTimeout(r, 50)); // file removal is asynchronous
    for (const url of [scarf.image, ...scarf.gallery]) expect(uploadExists(url)).toBe(false);

    await pool.query("DELETE FROM listings WHERE source = 'instagram' AND title LIKE 'Vintage%'");
    // p5 was removed outside the app, so it returns; p4 was deleted by the seller, so it does not.
    const r = (await api().post("/api/stores/me/instagram/sync").set(seller.auth)).body;
    expect(r.drafts.map((d) => d.title)).toEqual(["Vintage Denim Jacket"]);
  });

  test("a revoked token is flagged so the seller is asked to reconnect", async () => {
    await connect(seller);
    await pool.query("UPDATE stores SET instagram_token = $1", [require("../../src/utils/crypto").encrypt("revoked")]);
    instagram.setFetch(async (input) => {
      const u = new URL(String(input));
      if (u.pathname.endsWith("/me/media"))
        return Response.json({ error: { code: 190, message: "Error validating access token" } }, { status: 400 });
      return fake.fn(input);
    });
    const res = await api().post("/api/stores/me/instagram/sync").set(seller.auth);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("instagram_token_invalid");
    expect((await status(seller)).error).toMatch(/Reconnect/);
    // Reconnecting clears the flag.
    instagram.setFetch(fake.fn);
    await connect(seller);
    expect((await status(seller)).error).toBeNull();
  });
});

describe("scheduled maintenance", () => {
  test("refreshes tokens close to expiry, and flags ones Instagram rejects", async () => {
    await connect(seller);
    // Fresh tokens are left alone.
    expect(await instagram.maintain()).toMatchObject({ refreshed: 0, refreshFailed: 0 });

    await pool.query(`UPDATE stores SET instagram_token_refreshed_at = now() - interval '50 days',
                        instagram_token_expires_at = now() + interval '5 days'`);
    expect(await instagram.maintain()).toMatchObject({ refreshed: 1 });
    const { rows } = await pool.query("SELECT instagram_token FROM stores");
    expect(decrypt(rows[0].instagram_token)).toBe("IG-long-2");
    const s = await status(seller);
    expect((new Date(s.tokenExpiresAt) - Date.now()) / 86400000).toBeGreaterThan(59);

    fake.state.refreshFails = true;
    await pool.query(`UPDATE stores SET instagram_token_refreshed_at = now() - interval '50 days',
                        instagram_token_expires_at = now() + interval '5 days'`);
    expect(await instagram.maintain()).toMatchObject({ refreshed: 0, refreshFailed: 1 });
    expect((await status(seller)).error).toMatch(/Reconnect/);
    // A flagged store is not retried until the seller reconnects.
    expect(await instagram.maintain()).toMatchObject({ refreshed: 0, refreshFailed: 0 });
  });

  test("imports on a schedule for stores that turn it on", async () => {
    const before = await api().patch("/api/stores/me/instagram").set(seller.auth).send({ autoSync: true });
    expect(before.status).toBe(400); // not connected yet
    await connect(seller);
    expect((await api().patch("/api/stores/me/instagram").set(seller.auth).send({ autoSync: "yes" })).status).toBe(400);
    const on = await api().patch("/api/stores/me/instagram").set(seller.auth).send({ autoSync: true });
    expect(on.body).toMatchObject({ autoSync: true, syncEveryHours: 6 });

    expect(await instagram.maintain()).toMatchObject({ synced: 1, imported: 4 });
    expect(await instagram.maintain()).toMatchObject({ synced: 0 }); // not due again yet
    await pool.query("UPDATE stores SET instagram_synced_at = now() - interval '7 hours'");
    fake.state.pages[0].unshift(image("p6"));
    expect(await instagram.maintain()).toMatchObject({ synced: 1, imported: 1 });

    await api().patch("/api/stores/me/instagram").set(seller.auth).send({ autoSync: false });
    await pool.query("UPDATE stores SET instagram_synced_at = now() - interval '7 hours'");
    expect(await instagram.maintain()).toMatchObject({ synced: 0 });
  });

  test("runs at most once per interval", async () => {
    const t = Date.now() + 10 * config.instagram.maintenanceMs;
    const first = instagram.maintainIfDue(t);
    expect(first).not.toBeNull();
    expect(instagram.maintainIfDue(t + 1000)).toBeNull();
    await first;
    expect(instagram.maintainIfDue(t + 2000)).toBeNull();
  });
});

describe("Meta platform callbacks", () => {
  test("deauthorize forgets the connection; forged requests are refused", async () => {
    await connect(seller);
    const forged = await api()
      .post("/api/instagram/deauthorize")
      .type("form")
      .send({ signed_request: signedRequest({ algorithm: "HMAC-SHA256", user_id: ACCOUNT }, "wrong-secret") });
    expect(forged.status).toBe(400);
    expect((await status(seller)).connected).toBe(true);

    const res = await api()
      .post("/api/instagram/deauthorize")
      .type("form")
      .send({ signed_request: signedRequest({ algorithm: "HMAC-SHA256", user_id: ACCOUNT, issued_at: 1 }) });
    expect(res.status).toBe(200);
    expect((await status(seller)).connected).toBe(false);
  });

  test("data deletion removes unpublished imports and returns a checkable code", async () => {
    await connect(seller);
    const { drafts } = (await api().post("/api/stores/me/instagram/sync").set(seller.auth)).body;
    const jacket = drafts.find((d) => d.title === "Vintage Denim Jacket");
    expect((await api().patch(`/api/listings/${jacket.id}`).set(seller.auth).send({ status: "live" })).status).toBe(200);
    const scarf = drafts.find((d) => d.title.startsWith("Silk scarf"));

    const res = await api()
      .post("/api/instagram/data-deletion")
      .type("form")
      .send({ signed_request: signedRequest({ algorithm: "HMAC-SHA256", user_id: "app-scoped-9" }) });
    expect(res.status).toBe(200);
    expect(res.body.url).toBe(
      "http://localhost:5173/api/instagram/data-deletion?code=" + encodeURIComponent(res.body.confirmation_code),
    );

    const { rows } = await pool.query("SELECT title, status, instagram_media_id FROM listings");
    expect(rows).toEqual([{ title: "Vintage Denim Jacket", status: "live", instagram_media_id: null }]);
    expect((await status(seller)).connected).toBe(false);
    await new Promise((r) => setTimeout(r, 50));
    expect(uploadExists(scarf.image)).toBe(false);

    const check = await api().get("/api/instagram/data-deletion").query({ code: res.body.confirmation_code });
    expect(check.status).toBe(200);
    expect(check.body.status).toBe("completed");
    const tampered = res.body.confirmation_code.replace(/^\d/, (d) => String((Number(d) + 1) % 10));
    expect((await api().get("/api/instagram/data-deletion").query({ code: tampered })).status).toBe(404);
    expect((await api().get("/api/instagram/data-deletion").query({ code: "nonsense" })).status).toBe(404);
  });

  test("malformed signed requests are refused", async () => {
    for (const signed_request of ["", "abc", "a.b", signedRequest({ algorithm: "HMAC-SHA256" })]) {
      const res = await api().post("/api/instagram/data-deletion").type("form").send({ signed_request });
      expect(res.status).toBe(400);
    }
  });
});

describe("developer token fallback", () => {
  test("a pasted token still connects and imports", async () => {
    const res = await api()
      .post("/api/stores/me/instagram")
      .set(seller.auth)
      .send({ accessToken: "IG-developer-token", handle: "@sundayarchive" });
    expect(res.body).toEqual({ connected: true, handle: "sundayarchive" });
    expect((await status(seller)).tokenExpiresAt).toBeNull();
    expect((await api().post("/api/stores/me/instagram/sync").set(seller.auth)).body.imported).toBe(4);
    expect(fake.state.tokenUsed).toBe("IG-developer-token");
  });
});
