const s = require("../../src/validation/schemas");
const { toPrefixQuery } = require("../../src/data/listings");
const { slugify } = require("../../src/utils/slug");
const { estimate } = require("../../src/services/impactService");
const { dropMessage } = require("../../src/services/notificationService");

describe("register schema", () => {
  const base = { email: " Riya@Example.COM ", password: "longenough", role: "Shopper", handle: " Riya ", city: "Pune" };

  test("normalises email, trims, and maps frontend role labels", () => {
    const r = s.register.parse({ ...base, role: "Service provider" });
    expect(r).toMatchObject({ email: "riya@example.com", handle: "Riya", role: "provider", description: "" });
    expect(s.register.parse({ ...base, role: "Store" }).role).toBe("store");
  });

  test("never allows self-registration as admin", () => {
    expect(s.register.safeParse({ ...base, role: "admin" }).success).toBe(false);
  });

  test("rejects short passwords and unknown cities", () => {
    expect(s.register.safeParse({ ...base, password: "short" }).success).toBe(false);
    expect(s.register.safeParse({ ...base, city: "Delhi" }).success).toBe(false);
  });
});

describe("listing template", () => {
  const row = { title: "Shirt", size: "m", price: "1650", condition: "gently used", category: "Shirts", material: "Cotton", measurements: "Chest 40" };

  test("import rows coerce price and normalise vocabulary", () => {
    expect(s.listingRowSchema.parse(row)).toMatchObject({ size: "M", price: 1650, condition: "Gently used" });
  });

  test.each(["title", "size", "price", "condition", "category", "material", "measurements"])(
    "import rows require %s",
    (field) => expect(s.listingRowSchema.safeParse({ ...row, [field]: "" }).success).toBe(false),
  );

  test("rejects fractional or negative prices", () => {
    expect(s.listingRowSchema.safeParse({ ...row, price: "12.5" }).success).toBe(false);
    expect(s.listingRowSchema.safeParse({ ...row, price: "-3" }).success).toBe(false);
  });

  test("create treats blank multipart fields as missing and defaults to live", () => {
    const r = s.listingCreate.parse({ title: "Draft piece", size: "", price: "" });
    expect(r).toEqual({ title: "Draft piece", status: "live" });
  });

  test("update needs at least one field", () => {
    expect(s.listingUpdate.safeParse({}).success).toBe(false);
  });
});

describe("drops, alerts, search", () => {
  const id = "11111111-1111-4111-8111-111111111111";
  test("a drop needs a time or publishNow", () => {
    expect(s.dropCreate.safeParse({ name: "x", listingIds: [id] }).success).toBe(false);
    expect(s.dropCreate.safeParse({ name: "x", listingIds: [id], publishNow: true }).success).toBe(true);
    expect(s.dropCreate.safeParse({ name: "x", listingIds: [id], scheduledAt: "2030-01-01T19:00:00+05:30" }).success).toBe(true);
    expect(s.dropCreate.safeParse({ name: "x", listingIds: [], publishNow: true }).success).toBe(false);
  });

  test("an alert needs at least one criterion", () => {
    expect(s.alertCreate.safeParse({}).success).toBe(false);
    expect(s.alertCreate.parse({ size: "M", maxPrice: "2500" })).toEqual({ size: "M", maxPrice: 2500 });
  });

  test("search query coerces and caps paging", () => {
    expect(s.listingSearch.parse({ minPrice: "2000" })).toMatchObject({ minPrice: 2000, limit: 48, offset: 0 });
    expect(s.listingSearch.safeParse({ limit: "500" }).success).toBe(false);
  });

  test("toPrefixQuery strips tsquery syntax so input cannot inject operators", () => {
    expect(toPrefixQuery("denim jack")).toBe("denim:* & jack:*");
    expect(toPrefixQuery("a' | !b & (c")).toBe("a:* & b:* & c:*");
    expect(toPrefixQuery("!!!")).toBeNull();
  });

  test("WhatsApp numbers are validated", () => {
    expect(s.storeUpdate.safeParse({ whatsapp: "+91 98200 00001" }).success).toBe(true);
    expect(s.storeUpdate.safeParse({ whatsapp: "call me" }).success).toBe(false);
  });
});

describe("helpers", () => {
  test("slugify", () => {
    expect(slugify("Hem & Haw")).toBe("hem-and-haw");
    expect(slugify("Café Vintage!!")).toBe("cafe-vintage");
    expect(slugify("!!!")).toBe("store");
  });

  test("impact estimate uses category weights", () => {
    const r = estimate([{ category: "Jackets", count: "2" }, { category: "Unknown", count: "1" }]);
    expect(r.itemsGivenSecondLife).toBe(3);
    expect(r.kgWasteDiverted).toBeCloseTo(2.3);
    expect(r.litresWaterSaved).toBe(23000);
  });

  test("drop message pluralises and escapes HTML", () => {
    const m = dropMessage({ id: "d1", store: "<b>Hem</b>", city: "Pune", name: "Monsoon", items: ["a"] });
    expect(m.push.body).toContain("1 piece is live");
    expect(m.email.html).not.toContain("<b>Hem</b>");
    expect(m.email.html).toContain("&lt;b&gt;Hem&lt;/b&gt;");
  });
});
