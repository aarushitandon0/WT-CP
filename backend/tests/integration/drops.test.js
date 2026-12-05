const { api, pool, resetDb, signUp, createListing } = require("../helpers/api");
const notifications = require("../../src/services/notificationService");
const { tick } = require("../../src/jobs/scheduler");

let seller, fan, pushed, mailed;
const inAnHour = () => new Date(Date.now() + 3600000).toISOString();

beforeEach(async () => {
  await resetDb();
  pushed = [];
  mailed = [];
  notifications.setTransports({
    push: async (sub, payload) => {
      if (sub.endpoint.includes("gone")) throw Object.assign(new Error("gone"), { statusCode: 410 });
      pushed.push({ endpoint: sub.endpoint, payload: JSON.parse(payload) });
    },
    // Only notification email is under test here; sign-up also sends a
    // verification email, which is covered in account-email.test.js.
    mail: async (msg) => {
      if (!msg.subject.startsWith("Confirm your email")) mailed.push(msg);
    },
  });
  seller = await signUp("store", { handle: "Sunday Archive", city: "Mumbai" });
  fan = await signUp("shopper");
});
afterAll(() => pool.end());

async function draft(title) {
  const res = await api().post("/api/listings").set(seller.auth).send({
    title, size: "M", price: 1650, condition: "Gently used", category: "Shirts", material: "Cotton", measurements: "Chest 40", status: "draft",
  });
  return res.body;
}

const dueNow = () => pool.query(`UPDATE drops SET scheduled_at = now() - interval '1 second'`);

describe("scheduling", () => {
  test("drafts in a drop are held back until it publishes", async () => {
    const a = await draft("Gingham Check Shirt");
    const live = await createListing(seller);
    const res = await api().post("/api/drops").set(seller.auth).send({ name: "Saturday drop", scheduledAt: inAnHour(), listingIds: [a.id, live.id] });
    expect(res.status).toBe(201);
    expect(res.body.live).toBe(false);
    expect(res.body.listings.map((l) => l.id)).toEqual([a.id, live.id]);

    // Previewable, but not searchable or reservable yet.
    expect((await api().get(`/api/listings/${a.id}`)).body.status).toBe("scheduled");
    expect((await api().get("/api/listings?q=gingham")).body.items).toHaveLength(0);
    expect((await api().post(`/api/listings/${a.id}/reservations`).set(fan.auth)).status).toBe(409);

    const upcoming = (await api().get("/api/drops?city=Mumbai")).body;
    expect(upcoming.map((d) => d.name)).toEqual(["Saturday drop"]);
  });

  test("rejects past times, foreign pieces, incomplete drafts and double-booking", async () => {
    const a = await draft("A");
    const past = await api().post("/api/drops").set(seller.auth).send({ name: "x", scheduledAt: "2020-01-01T00:00:00Z", listingIds: [a.id] });
    expect(past.status).toBe(400);
    const rival = await signUp("store", { handle: "Rival" });
    const foreign = await api().post("/api/drops").set(rival.auth).send({ name: "x", scheduledAt: inAnHour(), listingIds: [a.id] });
    expect(foreign.status).toBe(400);
    const partial = (await api().post("/api/listings").set(seller.auth).send({ title: "half", status: "draft" })).body;
    expect((await api().post("/api/drops").set(seller.auth).send({ name: "x", scheduledAt: inAnHour(), listingIds: [partial.id] })).status).toBe(400);
    await api().post("/api/drops").set(seller.auth).send({ name: "one", scheduledAt: inAnHour(), listingIds: [a.id] });
    expect((await api().post("/api/drops").set(seller.auth).send({ name: "two", scheduledAt: inAnHour(), listingIds: [a.id] })).status).toBe(409);
  });

  test("cancelling a drop returns its pieces to drafts", async () => {
    const a = await draft("A");
    const drop = (await api().post("/api/drops").set(seller.auth).send({ name: "x", scheduledAt: inAnHour(), listingIds: [a.id] })).body;
    expect((await api().delete(`/api/drops/${drop.id}`).set(seller.auth)).status).toBe(204);
    expect((await api().get(`/api/listings/${a.id}`).set(seller.auth)).body.status).toBe("draft");
  });

  test("only shoppers following the store see it under Following", async () => {
    const a = await draft("A");
    await api().post("/api/drops").set(seller.auth).send({ name: "x", scheduledAt: inAnHour(), listingIds: [a.id] });
    expect((await api().get("/api/drops?following=true")).status).toBe(401);
    expect((await api().get("/api/drops?following=true").set(fan.auth)).body).toHaveLength(0);
    await api().put("/api/stores/sunday-archive/follow").set(fan.auth);
    expect((await api().get("/api/drops?following=true").set(fan.auth)).body).toHaveLength(1);
  });
});

describe("publishing and notifications", () => {
  test("scheduler publishes due drops and notifies followers once: push, else email", async () => {
    const pushFan = fan;
    const emailFan = await signUp("shopper");
    const staleFan = await signUp("shopper");
    for (const f of [pushFan, emailFan, staleFan]) await api().put("/api/stores/Sunday%20Archive/follow").set(f.auth);
    const keys = { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" };
    await api().post("/api/push/subscriptions").set(pushFan.auth).send({ endpoint: "https://push.example/ok", keys });
    await api().post("/api/push/subscriptions").set(staleFan.auth).send({ endpoint: "https://push.example/gone", keys });

    const a = await draft("Gingham Check Shirt");
    const drop = (await api().post("/api/drops").set(seller.auth).send({ name: "Saturday drop", scheduledAt: inAnHour(), listingIds: [a.id] })).body;
    await tick();
    expect(pushed).toHaveLength(0); // not due yet

    await dueNow();
    await tick();
    expect((await api().get(`/api/listings/${a.id}`)).body.status).toBe("live");
    expect((await api().get(`/api/drops/${drop.id}`)).body.live).toBe(true);

    expect(pushed).toEqual([
      { endpoint: "https://push.example/ok", payload: { title: "Sunday Archive just dropped", body: "Saturday drop · 1 piece is live now.", dropId: drop.id } },
    ]);
    expect(mailed.map((m) => m.to).sort()).toEqual([emailFan.email, staleFan.email].sort());
    expect(mailed[0].subject).toBe("Sunday Archive just dropped: Saturday drop");
    // A 410 from the push service removes the dead subscription.
    expect((await pool.query(`SELECT endpoint FROM push_subscriptions`)).rows.map((r) => r.endpoint)).toEqual(["https://push.example/ok"]);

    await tick();
    expect(pushed).toHaveLength(1); // never notified twice
  });

  test("push not configured: everyone falls back to email", async () => {
    notifications.setTransports({ push: null });
    await api().put("/api/stores/sunday-archive/follow").set(fan.auth);
    const a = await draft("A");
    await api().post("/api/drops").set(seller.auth).send({ name: "Now", publishNow: true, listingIds: [a.id] });
    expect(mailed.map((m) => m.to)).toEqual([fan.email]);
  });

  test("publishNow is the one-tap announcement", async () => {
    const a = await draft("A");
    const res = await api().post("/api/drops").set(seller.auth).send({ name: "Flash", publishNow: true, listingIds: [a.id] });
    expect(res.body.live).toBe(true);
    expect((await api().get("/api/listings?q=A")).status).toBe(200);
    expect((await api().get(`/api/listings/${a.id}`)).body.status).toBe("live");
  });

  test("a live drop cannot be cancelled", async () => {
    const a = await draft("A");
    const drop = (await api().post("/api/drops").set(seller.auth).send({ name: "x", publishNow: true, listingIds: [a.id] })).body;
    expect((await api().delete(`/api/drops/${drop.id}`).set(seller.auth)).status).toBe(409);
  });
});

describe("saved-search alerts", () => {
  test("a matching piece going live alerts the shopper; non-matches do not", async () => {
    const alert = await api().post("/api/me/alerts").set(fan.auth).send({ q: "denim jacket", size: "M", maxPrice: 3000, city: "Mumbai" });
    expect(alert.status).toBe(201);
    expect(alert.body.criteria).toEqual({ q: "denim jacket", size: "M", maxPrice: 3000, city: "Mumbai" });

    await createListing(seller, { title: "Vintage Denim Jacket", price: 3500 }); // too expensive
    await createListing(seller, { title: "Denim Jacket", size: "S", price: 2000 }); // wrong size
    expect(mailed).toHaveLength(0);
    const hit = await createListing(seller, { title: "Cropped Denim Jacket", price: 2950 });
    expect(mailed).toHaveLength(1);
    expect(mailed[0]).toMatchObject({ to: fan.email, subject: "New match: Cropped Denim Jacket" });
    expect(mailed[0].text).toContain(hit.title);
  });

  test("alerts also fire when a drop publishes", async () => {
    await api().post("/api/me/alerts").set(fan.auth).send({ category: "Shirts" });
    const a = await draft("Gingham Check Shirt");
    await api().post("/api/drops").set(seller.auth).send({ name: "x", publishNow: true, listingIds: [a.id] });
    expect(mailed.some((m) => m.subject === "New match: Gingham Check Shirt")).toBe(true);
  });

  test("list and remove alerts", async () => {
    const a = (await api().post("/api/me/alerts").set(fan.auth).send({ size: "L" })).body;
    expect((await api().get("/api/me/alerts").set(fan.auth)).body).toHaveLength(1);
    expect((await api().delete(`/api/me/alerts/${a.id}`).set(fan.auth)).status).toBe(204);
    expect((await api().delete(`/api/me/alerts/${a.id}`).set(fan.auth)).status).toBe(404);
  });
});
