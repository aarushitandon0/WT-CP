const instagram = require("../../src/services/instagramService");
const { api, pool, resetDb, signUp, createListing, PNG } = require("../helpers/api");

let seller, shopper;
beforeEach(async () => {
  await resetDb();
  seller = await signUp("store", { handle: "Sunday Archive", city: "Mumbai" });
  shopper = await signUp("shopper");
});
afterAll(() => pool.end());

describe("storefronts", () => {
  test("store profile shows shipping, contact, stats; lookup by slug or name", async () => {
    await api().patch("/api/stores/me").set(seller.auth).send({
      shippingPolicy: "Ships in 3–5 days · ₹80", whatsapp: "+91 98200 00001", offersCustomization: true,
    });
    await createListing(seller, { price: 1200, size: "S" });
    await createListing(seller, { price: 3000, size: "M" });
    for (const key of ["sunday-archive", "Sunday%20Archive"]) {
      const s = (await api().get(`/api/stores/${key}`)).body;
      expect(s).toMatchObject({ name: "Sunday Archive", shippingPolicy: "Ships in 3–5 days · ₹80", offersCustomization: true, verified: false });
      expect(s.stats).toMatchObject({ liveListings: 2, minPrice: 1200, maxPrice: 3000 });
      expect(s.stats.sizes.sort()).toEqual(["M", "S"]);
      expect(s).not.toHaveProperty("instagramToken");
    }
    expect((await api().get("/api/stores/sunday-archive/listings")).body.total).toBe(2);
  });

  test("upcyclers get their own discovery tab", async () => {
    await signUp("store", { handle: "Second Stitch", storeKind: "upcycler", city: "Pune" });
    const up = (await api().get("/api/stores?kind=upcycler")).body;
    expect(up.map((s) => s.name)).toEqual(["Second Stitch"]);
    expect((await api().get("/api/stores?city=Mumbai")).body.map((s) => s.name)).toEqual(["Sunday Archive"]);
  });

  test("follow / unfollow is idempotent and counts subscribers", async () => {
    await api().put("/api/stores/sunday-archive/follow").set(shopper.auth);
    await api().put("/api/stores/sunday-archive/follow").set(shopper.auth);
    expect((await api().get("/api/me/follows").set(shopper.auth)).body.map((s) => s.name)).toEqual(["Sunday Archive"]);
    expect((await api().get("/api/stores/sunday-archive")).body.stats.followers).toBe(1);
    await api().delete("/api/stores/sunday-archive/follow").set(shopper.auth);
    expect((await api().get("/api/me/follows").set(shopper.auth)).body).toEqual([]);
  });
});

describe("wishlist and seller analytics", () => {
  test("saving a piece shows in the wishlist, the piece and the insights", async () => {
    const l = await createListing(seller, { size: "M" });
    await api().put(`/api/me/saved/${l.id}`).set(shopper.auth);
    await api().put(`/api/stores/sunday-archive/follow`).set(shopper.auth);
    await api().post("/api/me/alerts").set(shopper.auth).send({ size: "M", city: "Mumbai" });
    await api().get(`/api/listings/${l.id}`);

    expect((await api().get("/api/me/saved").set(shopper.auth)).body.map((x) => x.id)).toEqual([l.id]);
    const detail = (await api().get(`/api/listings/${l.id}`).set(shopper.auth)).body;
    expect(detail).toMatchObject({ saved: true, saves: 1 });

    const ins = (await api().get("/api/stores/me/insights").set(seller.auth)).body;
    expect(ins).toMatchObject({ catalogueSize: 1, subscribers: 1, saves: 1 });
    expect(ins.views).toBeGreaterThanOrEqual(1);
    expect(ins.mostWantedSizes[0]).toEqual({ size: "M", demand: 2 });
    expect(ins.followerGrowth).toHaveLength(8);
    expect(ins.followerGrowth.at(-1).followers).toBe(1);
    expect(ins.impact).toEqual({ itemsGivenSecondLife: 0, kgWasteDiverted: 0, litresWaterSaved: 0, piecesDonated: 0 });

    await api().delete(`/api/me/saved/${l.id}`).set(shopper.auth);
    expect((await api().get("/api/me/saved").set(shopper.auth)).body).toEqual([]);
  });
});

describe("impact tracker", () => {
  test("counts sold pieces and estimates waste diverted", async () => {
    const l = await createListing(seller, { category: "Jackets" });
    const hold = (await api().post(`/api/listings/${l.id}/reservations`).set(shopper.auth)).body;
    await api().post(`/api/reservations/${hold.id}/complete`).set(seller.auth);
    const impact = (await api().get("/api/impact")).body;
    expect(impact).toMatchObject({ itemsGivenSecondLife: 1, kgWasteDiverted: 0.9, stores: 1 });
    expect(impact.byCity.Mumbai.itemsGivenSecondLife).toBe(1);
  });
});

describe("tailor and upcycler directory", () => {
  test("providers manage their studio; buyers filter by city and service", async () => {
    const p = await signUp("provider", { handle: "Hem House", city: "Pune" });
    const saved = await api().put("/api/providers/me").set(p.auth).send({
      name: "Hem House", city: "Pune", type: "Upcycling", services: "Alterations\nUpcycling\n", contact: "wa.me/91989",
    });
    expect(saved.body.services).toEqual(["Alterations", "Upcycling"]);
    expect((await api().get("/api/providers?city=Pune&type=Upcycling")).body).toHaveLength(1);
    expect((await api().get("/api/providers?city=Mumbai")).body).toHaveLength(0);
    expect((await api().get(`/api/providers/${saved.body.id}`)).body.name).toBe("Hem House");
  });
});

describe("web push subscriptions", () => {
  const keys = { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA", auth: "tBHItJI5svbpez7KI4CCXg" };
  test("subscribe, re-subscribe and unsubscribe", async () => {
    expect((await api().get("/api/push/public-key")).body).toHaveProperty("enabled");
    expect((await api().post("/api/push/subscriptions").set(shopper.auth).send({ endpoint: "https://push.example/1", keys })).status).toBe(201);
    await api().post("/api/push/subscriptions").set(shopper.auth).send({ endpoint: "https://push.example/1", keys });
    expect((await pool.query("SELECT count(*) FROM push_subscriptions")).rows[0].count).toBe("1");
    await api().delete("/api/push/subscriptions").set(shopper.auth).send({ endpoint: "https://push.example/1" });
    expect((await pool.query("SELECT count(*) FROM push_subscriptions")).rows[0].count).toBe("0");
  });
});

describe("Instagram Graph API ingestion", () => {
  function fakeGraph(posts, { username = "sundayarchive", fail } = {}) {
    return async (url) => {
      const u = new URL(url);
      if (u.hostname === "cdn.instagram.test")
        return new Response(PNG, { headers: { "content-type": "image/png" } });
      if (fail) return new Response(JSON.stringify({ error: { code: 190, message: "expired" } }), { status: 400 });
      if (u.pathname.endsWith("/me")) return Response.json({ id: "1", username });
      if (u.pathname.endsWith("/me/media")) return Response.json({ data: posts });
      return new Response("{}", { status: 404 });
    };
  }

  const posts = [
    { id: "m1", media_type: "IMAGE", media_url: "https://cdn.instagram.test/1.png", timestamp: "2026-11-01T10:00:00Z",
      caption: "Vintage Denim Jacket\nSize: M | Price: ₹2,950 | Condition: Gently used\nMaterial: Denim · Category: Jackets · Measurements: Chest 40" },
    { id: "m2", media_type: "CAROUSEL_ALBUM", media_url: "https://cdn.instagram.test/2.png", caption: "Silk scarf ₹900" },
    { id: "m3", media_type: "VIDEO", media_url: "https://cdn.instagram.test/3.mp4", caption: "reel" },
  ];

  test("connect verifies the handle, sync imports new posts as drafts once", async () => {
    instagram.setFetch(fakeGraph(posts));
    const wrong = await api().post("/api/stores/me/instagram").set(seller.auth).send({ accessToken: "IGQVJ-token-123", handle: "someoneelse" });
    expect(wrong.status).toBe(400);
    const ok = await api().post("/api/stores/me/instagram").set(seller.auth).send({ accessToken: "IGQVJ-token-123", handle: "@sundayarchive" });
    expect(ok.body).toEqual({ connected: true, handle: "sundayarchive" });

    const { rows } = await pool.query("SELECT instagram_token FROM stores");
    expect(rows[0].instagram_token).not.toContain("IGQVJ"); // encrypted at rest

    const sync = (await api().post("/api/stores/me/instagram/sync").set(seller.auth)).body;
    expect(sync.imported).toBe(2);
    const jacket = sync.drafts.find((d) => d.title === "Vintage Denim Jacket");
    expect(jacket).toMatchObject({ status: "draft", source: "instagram", size: "M", price: 2950, category: "Jackets" });
    expect(jacket.image).toMatch(/\.png$/);
    expect(sync.drafts.find((d) => d.price === 900)).toBeTruthy();

    const again = (await api().post("/api/stores/me/instagram/sync").set(seller.auth)).body;
    expect(again).toMatchObject({ imported: 0, skipped: 2 });

    // The seller completes the template, then publishes.
    const pub = await api().patch(`/api/listings/${jacket.id}`).set(seller.auth).send({ status: "live" });
    expect(pub.body.status).toBe("live");
  });

  test("expired tokens surface a reconnect message", async () => {
    instagram.setFetch(fakeGraph(posts));
    await api().post("/api/stores/me/instagram").set(seller.auth).send({ accessToken: "IGQVJ-token-123", handle: "sundayarchive" });
    instagram.setFetch(fakeGraph(posts, { fail: true }));
    const res = await api().post("/api/stores/me/instagram/sync").set(seller.auth);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("instagram_token_invalid");
  });

  test("sync without connecting first is a 400", async () => {
    expect((await api().post("/api/stores/me/instagram/sync").set(seller.auth)).status).toBe(400);
  });
});

test("health check reports the database is reachable", async () => {
  expect((await api().get("/api/health")).body.status).toBe("ok");
});
