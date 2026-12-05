const fs = require("fs");
const path = require("path");
const config = require("../../src/config");
const { api, pool, resetDb, signUp, createListing, PIECE, PNG } = require("../helpers/api");

let seller;
beforeEach(async () => {
  await resetDb();
  seller = await signUp("store", { handle: "Sunday Archive", city: "Mumbai" });
});
afterAll(() => pool.end());

describe("creating listings", () => {
  test("a complete listing goes live with the store's city", async () => {
    const l = await createListing(seller);
    expect(l).toMatchObject({ status: "live", city: "Mumbai", store: "Sunday Archive", source: "manual" });
  });

  test("publishing requires the full template; drafts may be partial", async () => {
    const res = await api().post("/api/listings").set(seller.auth).send({ title: "Half done", size: "M" });
    expect(res.status).toBe(400);
    expect(res.body.error.details.map((d) => d.field)).toEqual(
      expect.arrayContaining(["price", "condition", "category", "material", "measurements"]),
    );
    const draft = await api().post("/api/listings").set(seller.auth).send({ title: "Half done", status: "draft" });
    expect(draft.status).toBe(201);
  });

  test("the database itself rejects incomplete public listings", async () => {
    const store = (await api().get("/api/stores/me").set(seller.auth)).body;
    await expect(
      pool.query(`INSERT INTO listings (store_id, city, title, status) VALUES ($1, 'Mumbai', 'x', 'live')`, [store.id]),
    ).rejects.toThrow(/listing_template_complete/);
  });

  test("multipart upload stores the file and references it by filename", async () => {
    const res = await api()
      .post("/api/listings")
      .set(seller.auth)
      .field({ ...PIECE, price: String(PIECE.price) })
      .attach("image", PNG, { filename: "photo.png", contentType: "image/png" });
    expect(res.status).toBe(201);
    expect(res.body.image).toMatch(/^\/uploads\/[0-9a-f-]{36}\.png$/);
    expect(fs.existsSync(path.join(config.uploads.dir, res.body.imageFilename))).toBe(true);
    const served = await api().get(res.body.image);
    expect(served.status).toBe(200);
  });

  test("rejects files that are not really images", async () => {
    const res = await api()
      .post("/api/listings")
      .set(seller.auth)
      .field({ ...PIECE, price: String(PIECE.price) })
      .attach("image", Buffer.from("<?php echo 'hi'; ?>"), { filename: "x.png", contentType: "image/png" });
    expect(res.status).toBe(400);
    const pdf = await api()
      .post("/api/listings")
      .set(seller.auth)
      .field({ title: "x", status: "draft" })
      .attach("image", Buffer.from("%PDF-1.4"), { filename: "x.pdf", contentType: "application/pdf" });
    expect(pdf.status).toBe(400);
  });
});

describe("ownership", () => {
  test("another store cannot edit or delete my listing", async () => {
    const l = await createListing(seller);
    const rival = await signUp("store", { handle: "Rival" });
    expect((await api().patch(`/api/listings/${l.id}`).set(rival.auth).send({ price: 1 })).status).toBe(403);
    expect((await api().delete(`/api/listings/${l.id}`).set(rival.auth)).status).toBe(403);
  });

  test("owner can update, replace the image, and delete", async () => {
    const l = await createListing(seller);
    const upd = await api().patch(`/api/listings/${l.id}`).set(seller.auth).send({ price: 2500, title: "Cropped Denim" });
    expect(upd.body).toMatchObject({ price: 2500, title: "Cropped Denim" });
    const img = await api().patch(`/api/listings/${l.id}`).set(seller.auth).field({ title: "With photo" }).attach("image", PNG, { filename: "a.png", contentType: "image/png" });
    expect(img.body.image).toMatch(/\.png$/);
    expect((await api().delete(`/api/listings/${l.id}`).set(seller.auth)).status).toBe(204);
    expect((await api().get(`/api/listings/${l.id}`)).status).toBe(404);
  });

  test("drafts are hidden from the public but visible to the owner", async () => {
    const res = await api().post("/api/listings").set(seller.auth).send({ title: "Secret", status: "draft" });
    expect((await api().get(`/api/listings/${res.body.id}`)).status).toBe(404);
    expect((await api().get(`/api/listings/${res.body.id}`).set(seller.auth)).status).toBe(200);
    const mine = await api().get("/api/stores/me/listings?status=draft").set(seller.auth);
    expect(mine.body).toHaveLength(1);
  });
});

describe("search and filters", () => {
  beforeEach(async () => {
    const pune = await signUp("store", { handle: "Hem & Haw", city: "Pune" });
    await createListing(seller, { title: "Vintage Cropped Denim Jacket", price: 2950 });
    await createListing(seller, { title: "Rose Floral Slip Dress", category: "Dresses", material: "Rayon", size: "S", price: 1850 });
    await createListing(pune, { title: "Espresso Suede Shoulder Bag", category: "Bags", material: "Suede", size: "One Size", price: 2400 });
    await createListing(pune, { title: "Ecru Embroidered Blouse", category: "Tops", material: "Cotton", size: "S", price: 1750 });
    await api().post("/api/listings").set(pune.auth).send({ title: "Denim draft", status: "draft" });
  });

  const titles = (res) => res.body.items.map((i) => i.title).sort();

  test("full-text search with stemming and prefixes, live only", async () => {
    expect(titles(await api().get("/api/listings?q=denim"))).toEqual(["Vintage Cropped Denim Jacket"]);
    expect(titles(await api().get("/api/listings?q=jackets"))).toEqual(["Vintage Cropped Denim Jacket"]);
    expect(titles(await api().get("/api/listings?q=embro"))).toEqual(["Ecru Embroidered Blouse"]);
    expect(titles(await api().get("/api/listings?q=pune"))).toHaveLength(2);
  });

  test("matches by store name too", async () => {
    expect(titles(await api().get("/api/listings?q=Hem"))).toHaveLength(2);
  });

  test("city, category, size and price filters combine", async () => {
    expect(titles(await api().get("/api/listings?city=Pune&maxPrice=1999"))).toEqual(["Ecru Embroidered Blouse"]);
    expect(titles(await api().get("/api/listings?minPrice=2000"))).toHaveLength(2);
    expect(titles(await api().get("/api/listings?size=S&category=Dresses"))).toEqual(["Rose Floral Slip Dress"]);
    const page = await api().get("/api/listings?limit=2");
    expect(page.body.items).toHaveLength(2);
    expect(page.body.total).toBe(4);
  });

  test("search uses the full-text and city/category/price indexes", async () => {
    const { rows } = await pool.query(`SELECT indexname FROM pg_indexes WHERE tablename = 'listings'`);
    const names = rows.map((r) => r.indexname);
    expect(names).toEqual(expect.arrayContaining(["listings_search_idx", "listings_city_category_price_idx"]));
  });

  test("filter facets reflect live stock", async () => {
    const f = (await api().get("/api/listings/facets")).body;
    expect(f.categories).toEqual(["Bags", "Dresses", "Jackets", "Tops"]);
  });

  test("hostile query strings are handled safely", async () => {
    const res = await api().get("/api/listings").query({ q: "'); DROP TABLE listings; --" });
    expect(res.status).toBe(200);
    expect((await pool.query("SELECT count(*) FROM listings")).rows[0].count).toBe("5");
  });
});

describe("CSV import", () => {
  test("good rows become drafts, bad rows are reported by line number", async () => {
    const res = await api()
      .post("/api/listings/import")
      .set(seller.auth)
      .send({
        rows: [
          { title: "Gingham Check Shirt", size: "M", price: "1650", condition: "Gently used", category: "Shirts", material: "Cotton", measurements: "Chest 40 in" },
          { title: "No price", size: "M", price: "", condition: "Good", category: "Tops", material: "Cotton", measurements: "x" },
          { title: "Bad size", size: "XXXL", price: "500", condition: "Good", category: "Tops", material: "Cotton", measurements: "x" },
        ],
      });
    expect(res.status).toBe(201);
    expect(res.body.created).toHaveLength(1);
    expect(res.body.created[0]).toMatchObject({ status: "draft", source: "csv" });
    expect(res.body.errors.map((e) => e.row)).toEqual([3, 4]);
  });
});

describe("views and saves", () => {
  test("public views are counted, owner views are not", async () => {
    const l = await createListing(seller);
    await api().get(`/api/listings/${l.id}`);
    await api().get(`/api/listings/${l.id}`);
    await api().get(`/api/listings/${l.id}`).set(seller.auth);
    const res = await api().get(`/api/listings/${l.id}`).set(seller.auth);
    expect(res.body.views).toBe(2);
  });
});
