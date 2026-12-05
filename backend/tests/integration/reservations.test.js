const { api, pool, resetDb, signUp, createListing } = require("../helpers/api");

let seller, buyer, listing;
beforeEach(async () => {
  await resetDb();
  seller = await signUp("store", { handle: "Sunday Archive", city: "Mumbai" });
  buyer = await signUp("shopper");
  listing = await createListing(seller);
});
afterAll(() => pool.end());

const reserve = (who, id = listing.id) => api().post(`/api/listings/${id}/reservations`).set(who.auth);

describe("holds", () => {
  test("a buyer gets a 15-minute hold and nearby tailor suggestions", async () => {
    const tailor = await signUp("provider", { handle: "Bandra Stitchery", city: "Mumbai" });
    await api().put("/api/providers/me").set(tailor.auth).send({ name: "Bandra Stitchery", city: "Mumbai", type: "Alterations", services: "Hemming\nZips" });
    const res = await reserve(buyer);
    expect(res.status).toBe(201);
    expect(res.body.status).toBe("active");
    const minutes = (new Date(res.body.expiresAt) - Date.now()) / 60000;
    expect(minutes).toBeGreaterThan(14);
    expect(minutes).toBeLessThanOrEqual(15);
    expect(res.body.suggestedProviders.map((p) => p.name)).toEqual(["Bandra Stitchery"]);
  });

  test("a second buyer is turned away while the hold is active", async () => {
    await reserve(buyer);
    const other = await signUp("shopper");
    const res = await reserve(other);
    expect(res.status).toBe(409);
    const detail = await api().get(`/api/listings/${listing.id}`).set(other.auth);
    expect(detail.body.hold).toMatchObject({ status: "active", mine: false });
  });

  test("concurrent reservations: exactly one wins", async () => {
    const buyers = await Promise.all([1, 2, 3, 4, 5].map(() => signUp("shopper")));
    const results = await Promise.all(buyers.map((b) => reserve(b)));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(4);
  });

  test("an expired hold frees the piece for the next buyer", async () => {
    await reserve(buyer);
    await pool.query(`UPDATE reservations SET expires_at = now() - interval '1 second'`);
    const other = await signUp("shopper");
    expect((await reserve(other)).status).toBe(201);
    const mine = await api().get("/api/me/reservations").set(buyer.auth);
    expect(mine.body[0].status).toBe("expired");
  });

  test("stores cannot hold their own pieces; drafts cannot be held", async () => {
    expect((await reserve(seller)).status).toBe(403);
    const draft = await api().post("/api/listings").set(seller.auth).send({ title: "d", status: "draft" });
    expect((await reserve(buyer, draft.body.id)).status).toBe(404);
  });

  test("buyer can cancel; a cancelled hold frees the piece", async () => {
    const hold = (await reserve(buyer)).body;
    expect((await api().post(`/api/reservations/${hold.id}/cancel`).set(buyer.auth)).body.status).toBe("cancelled");
    expect((await reserve(await signUp("shopper"))).status).toBe(201);
  });

  test("reservation carries the seller's WhatsApp / Instagram contact", async () => {
    await api().patch("/api/stores/me").set(seller.auth).send({ whatsapp: "+91 98200 00001", instagramHandle: "@sundayarchive" });
    const res = await reserve(buyer);
    expect(res.body.contact).toEqual({
      instagram: "https://instagram.com/sundayarchive",
      whatsapp: "https://wa.me/919820000001",
    });
  });
});

describe("completing a sale and reviewing", () => {
  test("store completes the hold, piece becomes sold, buyer reviews once", async () => {
    const hold = (await reserve(buyer)).body;
    const list = await api().get("/api/stores/me/reservations").set(seller.auth);
    expect(list.body[0]).toMatchObject({ id: hold.id, buyer: { name: buyer.user.handle } });

    // A buyer cannot complete their own hold, and cannot review before the sale.
    expect((await api().post(`/api/reservations/${hold.id}/complete`).set(buyer.auth)).status).toBe(403);
    expect((await api().post(`/api/reservations/${hold.id}/review`).set(buyer.auth).send({ rating: 5 })).status).toBe(409);

    const done = await api().post(`/api/reservations/${hold.id}/complete`).set(seller.auth);
    expect(done.body.status).toBe("completed");
    expect((await api().get(`/api/listings/${listing.id}`)).body.status).toBe("sold");
    expect((await reserve(await signUp("shopper"))).status).toBe(409);

    const stranger = await signUp("shopper");
    expect((await api().post(`/api/reservations/${hold.id}/review`).set(stranger.auth).send({ rating: 1 })).status).toBe(403);
    const review = await api().post(`/api/reservations/${hold.id}/review`).set(buyer.auth).send({ rating: 4, review: "Lovely jacket" });
    expect(review.body).toMatchObject({ rating: 4, review: "Lovely jacket" });
    expect((await api().post(`/api/reservations/${hold.id}/review`).set(buyer.auth).send({ rating: 1 })).status).toBe(409);

    const store = (await api().get("/api/stores/sunday-archive")).body;
    expect(store.stats).toMatchObject({ rating: 4, reviews: 1, completedSales: 1 });
    const reviews = (await api().get("/api/stores/sunday-archive/reviews")).body;
    expect(reviews[0]).toMatchObject({ rating: 4, piece: listing.title });
  });

  test("an expired hold cannot be completed", async () => {
    const hold = (await reserve(buyer)).body;
    await pool.query(`UPDATE reservations SET expires_at = now() - interval '1 second'`);
    expect((await api().post(`/api/reservations/${hold.id}/complete`).set(seller.auth)).status).toBe(409);
  });
});
