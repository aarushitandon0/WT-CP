const fs = require("fs");
const config = require("../../src/config");
const notifications = require("../../src/services/notificationService");
const { api, pool, resetDb, signUp, createListing, PNG } = require("../helpers/api");

let store, shopper, other;
beforeEach(async () => {
  await resetDb();
  store = await signUp("store", { handle: "Sunday Archive", city: "Mumbai" });
  shopper = await signUp("shopper", { handle: "Riya" });
  other = await signUp("shopper", { handle: "Kabir" });
});
afterAll(() => pool.end());

const uploads = () => fs.readdirSync(config.uploads.dir).filter((f) => !f.startsWith("."));
const asAdmin = async (u) => {
  await pool.query(`UPDATE users SET role = 'admin' WHERE id = $1`, [u.user.id]);
  return u; // roles are read from the database on every request
};

describe("community feed: posts", () => {
  test("anyone can read the feed; posting needs an account", async () => {
    expect((await api().get("/api/posts")).body).toEqual([]);
    expect((await api().post("/api/posts").send({ body: "hi" })).status).toBe(401);
  });

  test("text post, newest first, author shown by name without email", async () => {
    await api().post("/api/posts").set(shopper.auth).send({ body: "First find!" }).expect(201);
    const second = await api().post("/api/posts").set(store.auth).send({ body: "  New rail on Saturday  " });
    expect(second.status).toBe(201);
    expect(second.body).toMatchObject({
      body: "New rail on Saturday",
      author: { name: "Sunday Archive", role: "store", storeSlug: "sunday-archive" },
      likes: 0,
      comments: 0,
      likedByMe: false,
      listing: null,
      image: null,
    });
    const feed = (await api().get("/api/posts")).body;
    expect(feed.map((p) => p.body)).toEqual(["New rail on Saturday", "First find!"]);
    expect(JSON.stringify(feed)).not.toContain("@test.example");
    const mine = (await api().get(`/api/posts?author=${shopper.user.id}`)).body;
    expect(mine.map((p) => p.body)).toEqual(["First find!"]);
  });

  test("photo upload, and the photo is deleted with the post", async () => {
    const before = uploads().length;
    const res = await api()
      .post("/api/posts")
      .set(shopper.auth)
      .field("body", "Styled it")
      .field("listingId", "")
      .attach("image", PNG, { filename: "look.png", contentType: "image/png" });
    expect(res.status).toBe(201);
    expect(res.body.image).toMatch(/^\/uploads\/[0-9a-f-]+\.png$/);
    expect(uploads().length).toBe(before + 1);
    await api().delete(`/api/posts/${res.body.id}`).set(shopper.auth).expect(204);
    await new Promise((r) => setTimeout(r, 50)); // unlink is asynchronous
    expect(uploads().length).toBe(before);
  });

  test("a rejected post leaves no uploaded file behind", async () => {
    const before = uploads().length;
    const empty = await api()
      .post("/api/posts")
      .set(shopper.auth)
      .field("body", "   ")
      .attach("image", PNG, { filename: "x.png", contentType: "image/png" });
    expect(empty.status).toBe(400);
    const badTag = await api()
      .post("/api/posts")
      .set(shopper.auth)
      .field("body", "tagged")
      .field("listingId", "11111111-1111-4111-8111-111111111111")
      .attach("image", PNG, { filename: "x.png", contentType: "image/png" });
    expect(badTag.status).toBe(400);
    await new Promise((r) => setTimeout(r, 50));
    expect(uploads().length).toBe(before);
  });

  test("tagging a piece: live pieces only, and a piece moved back to draft is hidden", async () => {
    const piece = await createListing(store);
    const draft = await createListing(store, { status: "draft", title: "Secret draft" });
    expect((await api().post("/api/posts").set(shopper.auth).send({ body: "x", listingId: draft.id })).status).toBe(400);
    const post = await api().post("/api/posts").set(shopper.auth).send({ body: "Got it!", listingId: piece.id });
    expect(post.body.listing).toMatchObject({ id: piece.id, title: piece.title, store: "Sunday Archive", status: "live" });
    await api().patch(`/api/listings/${piece.id}`).set(store.auth).send({ status: "draft" }).expect(200);
    const after = (await api().get(`/api/posts/${post.body.id}`)).body;
    expect(after.listing).toBeNull();
    expect(JSON.stringify(after)).not.toContain(piece.id);
  });

  test("likes are per user, idempotent, and reported as likedByMe", async () => {
    const { body: post } = await api().post("/api/posts").set(store.auth).send({ body: "Drop soon" });
    expect((await api().put(`/api/posts/${post.id}/like`)).status).toBe(401);
    await api().put(`/api/posts/${post.id}/like`).set(shopper.auth).expect(200);
    const twice = await api().put(`/api/posts/${post.id}/like`).set(shopper.auth);
    expect(twice.body).toMatchObject({ likes: 1, likedByMe: true });
    await api().put(`/api/posts/${post.id}/like`).set(other.auth).expect(200);
    expect((await api().get(`/api/posts/${post.id}`)).body).toMatchObject({ likes: 2, likedByMe: false });
    expect((await api().get("/api/posts").set(other.auth)).body[0].likedByMe).toBe(true);
    const un = await api().delete(`/api/posts/${post.id}/like`).set(shopper.auth);
    expect(un.body).toMatchObject({ likes: 1, likedByMe: false });
    expect((await api().put("/api/posts/11111111-1111-4111-8111-111111111111/like").set(shopper.auth)).status).toBe(404);
  });

  test("comments: add, list in order, and who may delete them", async () => {
    const { body: post } = await api().post("/api/posts").set(store.auth).send({ body: "Thoughts?" });
    const c1 = await api().post(`/api/posts/${post.id}/comments`).set(shopper.auth).send({ body: "Love it" });
    expect(c1.status).toBe(201);
    expect(c1.body).toMatchObject({ body: "Love it", author: { name: "Riya", role: "shopper" } });
    const c2 = (await api().post(`/api/posts/${post.id}/comments`).set(other.auth).send({ body: "Size?" })).body;
    expect((await api().post(`/api/posts/${post.id}/comments`).set(other.auth).send({ body: "" })).status).toBe(400);
    const list = (await api().get(`/api/posts/${post.id}/comments`)).body;
    expect(list.map((c) => c.body)).toEqual(["Love it", "Size?"]);
    expect((await api().get(`/api/posts/${post.id}`)).body.comments).toBe(2);

    // A stranger cannot delete someone else's comment…
    expect((await api().delete(`/api/posts/${post.id}/comments/${c1.body.id}`).set(other.auth)).status).toBe(403);
    // …the comment's author can, and so can the post's author.
    await api().delete(`/api/posts/${post.id}/comments/${c1.body.id}`).set(shopper.auth).expect(204);
    await api().delete(`/api/posts/${post.id}/comments/${c2.id}`).set(store.auth).expect(204);
    expect((await api().get(`/api/posts/${post.id}/comments`)).body).toEqual([]);

    // A comment id must belong to the post in the URL.
    const { body: elsewhere } = await api().post("/api/posts").set(other.auth).send({ body: "Another" });
    const c3 = (await api().post(`/api/posts/${elsewhere.id}/comments`).set(other.auth).send({ body: "mine" })).body;
    expect((await api().delete(`/api/posts/${post.id}/comments/${c3.id}`).set(store.auth)).status).toBe(404);
  });

  test("only the author or an admin can delete a post; deleting removes likes and comments", async () => {
    const { body: post } = await api().post("/api/posts").set(shopper.auth).send({ body: "Mine" });
    await api().put(`/api/posts/${post.id}/like`).set(other.auth);
    await api().post(`/api/posts/${post.id}/comments`).set(other.auth).send({ body: "nice" });
    expect((await api().delete(`/api/posts/${post.id}`).set(other.auth)).status).toBe(403);
    const admin = await asAdmin(other);
    await api().delete(`/api/posts/${post.id}`).set(admin.auth).expect(204);
    expect((await api().get(`/api/posts/${post.id}`)).status).toBe(404);
    const { rows } = await pool.query(
      `SELECT (SELECT count(*) FROM post_likes) AS likes, (SELECT count(*) FROM post_comments) AS comments`,
    );
    expect(rows[0]).toEqual({ likes: "0", comments: "0" });
  });

  test("validation: long bodies and bad ids are rejected", async () => {
    expect((await api().post("/api/posts").set(shopper.auth).send({ body: "x".repeat(1001) })).status).toBe(400);
    expect((await api().get("/api/posts/not-a-uuid")).status).toBe(400);
    expect((await api().get("/api/posts?limit=500")).status).toBe(400);
  });
});

describe("clothes donations", () => {
  const offer = (over = {}) => ({
    store: "sunday-archive",
    items: "Two cotton kurtas and a denim jacket",
    itemCount: 3,
    method: "dropoff",
    ...over,
  });
  const openDonations = () =>
    api().patch("/api/stores/me").set(store.auth).send({ acceptsDonations: true }).expect(200);

  let mail;
  beforeEach(() => {
    mail = [];
    notifications.setTransports({ push: null, mail: async (m) => mail.push(m) });
  });
  const waitForMail = async (n) => {
    for (let i = 0; i < 50 && mail.length < n; i++) await new Promise((r) => setTimeout(r, 20));
    return mail;
  };

  test("stores opt in, and the directory can list stores that accept donations", async () => {
    expect((await api().post("/api/donations").set(shopper.auth).send(offer())).status).toBe(409);
    expect((await api().get("/api/stores?acceptsDonations=true")).body).toEqual([]);
    await openDonations();
    const list = (await api().get("/api/stores?acceptsDonations=true")).body;
    expect(list.map((s) => s.name)).toEqual(["Sunday Archive"]);
    expect(list[0].acceptsDonations).toBe(true);
  });

  test("validation: pickup needs an address, dates cannot be in the past, counts are bounded", async () => {
    await openDonations();
    const send = (o) => api().post("/api/donations").set(shopper.auth).send(offer(o));
    expect((await send({ method: "pickup" })).body.error.details[0]).toMatchObject({ field: "pickupAddress" });
    expect((await send({ preferredDate: "2020-01-01" })).status).toBe(400);
    expect((await send({ itemCount: 0 })).status).toBe(400);
    expect((await send({ itemCount: 101 })).status).toBe(400);
    expect((await send({ method: "courier" })).status).toBe(400);
    expect((await send({ store: "no-such-store" })).status).toBe(404);
    expect((await api().post("/api/donations").send(offer())).status).toBe(401);
  });

  test("a store cannot donate to itself", async () => {
    await openDonations();
    expect((await api().post("/api/donations").set(store.auth).send(offer())).status).toBe(403);
  });

  test("full flow: offer → accept → received, visible to donor and store, counted in impact", async () => {
    await openDonations();
    const created = await api()
      .post("/api/donations")
      .set(shopper.auth)
      .send(offer({ method: "pickup", pickupAddress: "12 Hill Road, Bandra", preferredDate: "2099-01-15" }));
    expect(created.status).toBe(201);
    const d = created.body;
    expect(d).toMatchObject({
      status: "pending",
      itemCount: 3,
      method: "pickup",
      pickupAddress: "12 Hill Road, Bandra",
      preferredDate: "2099-01-15",
      store: { name: "Sunday Archive", slug: "sunday-archive" },
      donor: { name: "Riya", email: shopper.email },
    });
    expect(d.store).not.toHaveProperty("ownerId");

    // The store is told about the new offer.
    expect((await waitForMail(1))[0]).toMatchObject({ to: store.email, subject: "New donation offer" });

    expect((await api().get("/api/me/donations").set(shopper.auth)).body.map((x) => x.id)).toEqual([d.id]);
    const inbox = (await api().get("/api/stores/me/donations?status=pending").set(store.auth)).body;
    expect(inbox).toHaveLength(1);
    expect(inbox[0].donor.email).toBe(shopper.email); // the store can reach the donor
    expect((await api().get("/api/stores/me/donations").set(shopper.auth)).status).toBe(403);

    // Received is only possible after acceptance.
    expect((await api().post(`/api/donations/${d.id}/received`).set(store.auth)).status).toBe(409);

    const accepted = await api()
      .post(`/api/donations/${d.id}/respond`)
      .set(store.auth)
      .send({ decision: "accept", note: "We will call before coming." });
    expect(accepted.body).toMatchObject({ status: "accepted", storeNote: "We will call before coming." });
    expect((await waitForMail(2))[1]).toMatchObject({ to: shopper.email, subject: "Sunday Archive accepted your donation" });
    expect(mail[1].text).toContain("We will call before coming.");

    // Cannot answer twice.
    expect((await api().post(`/api/donations/${d.id}/respond`).set(store.auth).send({ decision: "decline" })).status).toBe(409);

    const received = await api().post(`/api/donations/${d.id}/received`).set(store.auth);
    expect(received.body.status).toBe("received");
    expect(received.body.receivedAt).toBeTruthy();
    expect((await api().post(`/api/donations/${d.id}/cancel`).set(shopper.auth)).status).toBe(409);

    expect((await api().get("/api/impact")).body.piecesDonated).toBe(3);
    expect((await api().get("/api/stores/me/insights").set(store.auth)).body.impact.piecesDonated).toBe(3);
  });

  test("drop-off offers do not keep an address", async () => {
    await openDonations();
    const d = (await api().post("/api/donations").set(shopper.auth).send(offer({ pickupAddress: "my flat" }))).body;
    expect(d.pickupAddress).toBeNull();
  });

  test("decline and cancel paths, and who may act", async () => {
    await openDonations();
    const a = (await api().post("/api/donations").set(shopper.auth).send(offer())).body;
    const b = (await api().post("/api/donations").set(shopper.auth).send(offer())).body;

    // Strangers cannot see that the donation exists.
    expect((await api().post(`/api/donations/${a.id}/respond`).set(other.auth).send({ decision: "accept" })).status).toBe(404);
    expect((await api().post(`/api/donations/${a.id}/cancel`).set(other.auth)).status).toBe(404);
    // The donor cannot answer for the store, and the store cannot cancel for the donor.
    expect((await api().post(`/api/donations/${a.id}/respond`).set(shopper.auth).send({ decision: "accept" })).status).toBe(403);
    expect((await api().post(`/api/donations/${a.id}/cancel`).set(store.auth)).status).toBe(403);

    const declined = (await api().post(`/api/donations/${a.id}/respond`).set(store.auth).send({ decision: "decline" })).body;
    expect(declined.status).toBe("declined");
    expect((await api().post(`/api/donations/${a.id}/cancel`).set(shopper.auth)).status).toBe(409);

    await api().post(`/api/donations/${b.id}/respond`).set(store.auth).send({ decision: "accept" }).expect(200);
    const cancelled = (await api().post(`/api/donations/${b.id}/cancel`).set(shopper.auth)).body;
    expect(cancelled.status).toBe("cancelled");
    expect((await api().post(`/api/donations/${b.id}/received`).set(store.auth)).status).toBe(409);

    expect((await api().get("/api/impact")).body.piecesDonated).toBe(0);
    expect((await api().get("/api/stores/me/donations?status=declined").set(store.auth)).body.map((x) => x.id)).toEqual([a.id]);
  });

  test("two simultaneous answers: exactly one wins", async () => {
    await openDonations();
    const d = (await api().post("/api/donations").set(shopper.auth).send(offer())).body;
    const results = await Promise.all([
      api().post(`/api/donations/${d.id}/respond`).set(store.auth).send({ decision: "accept" }),
      api().post(`/api/donations/${d.id}/respond`).set(store.auth).send({ decision: "decline" }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  });

  test("a store that stops accepting donations keeps its existing offers", async () => {
    await openDonations();
    const d = (await api().post("/api/donations").set(shopper.auth).send(offer())).body;
    await api().patch("/api/stores/me").set(store.auth).send({ acceptsDonations: false }).expect(200);
    expect((await api().post("/api/donations").set(shopper.auth).send(offer())).status).toBe(409);
    await api().post(`/api/donations/${d.id}/respond`).set(store.auth).send({ decision: "accept" }).expect(200);
  });
});
