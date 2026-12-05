// Generates postman/thryft.postman_collection.json (Postman v2.1).
// Run against a freshly seeded database: npm run db:seed && npm start.
// Requests run top to bottom; each saves ids/tokens for the next.
const fs = require("fs");
const path = require("path");

const status = (code) => `pm.test("status ${code}", () => pm.response.to.have.status(${code}));`;
const save = (variable, expr) => `pm.collectionVariables.set("${variable}", ${expr});`;

function req(name, method, url, { body, auth, tests = [], form, headers: extra = {} } = {}) {
  const headers = Object.entries(extra).map(([key, value]) => ({ key, value }));
  if (auth) headers.push({ key: "Authorization", value: `Bearer {{${auth}}}` });
  const item = {
    name,
    request: {
      method,
      header: headers,
      url: { raw: "{{baseUrl}}" + url, host: ["{{baseUrl}}"], path: url.split("?")[0].split("/").filter(Boolean),
        ...(url.includes("?") && { query: url.split("?")[1].split("&").map((kv) => { const [key, value] = kv.split("="); return { key, value }; }) }) },
    },
    event: [{ listen: "test", script: { type: "text/javascript", exec: tests } }],
  };
  if (body) {
    headers.push({ key: "Content-Type", value: "application/json" });
    item.request.body = { mode: "raw", raw: JSON.stringify(body, null, 2) };
  }
  if (form) item.request.body = { mode: "formdata", formdata: form };
  return item;
}

const login = (name, email, variable) =>
  req(`Login as ${name}`, "POST", "/api/auth/login", {
    body: { email, password: "thryft-demo" },
    tests: [status(200), save(variable, "pm.response.json().accessToken"),
      variable === "shopperToken" ? save("refreshToken", "pm.response.json().refreshToken") : ""],
  });

const folders = [
  {
    name: "1 · Health & public discovery",
    item: [
      req("Health", "GET", "/api/health", { tests: [status(200), `pm.test("db ok", () => pm.expect(pm.response.json().status).to.eql("ok"));`] }),
      req("Search: denim", "GET", "/api/listings?q=denim", {
        tests: [status(200), `pm.test("finds the denim jacket", () => pm.expect(pm.response.json().items[0].title).to.match(/Denim/));`,
          save("listingId", "pm.response.json().items[0].id")],
      }),
      req("Filter: Pune under ₹2,000", "GET", "/api/listings?city=Pune&maxPrice=1999", {
        tests: [status(200), `pm.test("all in Pune and under 2000", () => pm.response.json().items.forEach(i => { pm.expect(i.city).to.eql("Pune"); pm.expect(i.price).to.be.below(2000); }));`],
      }),
      req("Facets", "GET", "/api/listings/facets", { tests: [status(200)] }),
      req("Listing detail", "GET", "/api/listings/{{listingId}}", { tests: [status(200)] }),
      req("Stores", "GET", "/api/stores", { tests: [status(200), `pm.test("has stores", () => pm.expect(pm.response.json().length).to.be.above(0));`] }),
      req("Upcycler stores", "GET", "/api/stores?kind=upcycler", { tests: [status(200), `pm.test("only upcyclers", () => pm.response.json().forEach(s => pm.expect(s.kind).to.eql("upcycler")));`] }),
      req("Store by slug", "GET", "/api/stores/sunday-archive", { tests: [status(200)] }),
      req("Store reviews", "GET", "/api/stores/hem-and-haw/reviews", { tests: [status(200)] }),
      req("Upcoming drops", "GET", "/api/drops?city=Mumbai", { tests: [status(200)] }),
      req("Tailors in Pune", "GET", "/api/providers?city=Pune&type=Alterations", { tests: [status(200)] }),
      req("Impact tracker", "GET", "/api/impact", { tests: [status(200), `pm.test("has totals", () => pm.expect(pm.response.json()).to.have.property("kgWasteDiverted"));`] }),
      req("Push public key", "GET", "/api/push/public-key", { tests: [status(200)] }),
    ],
  },
  {
    name: "2 · Auth",
    item: [
      req("Register shopper", "POST", "/api/auth/register", {
        body: { email: "postman-{{$timestamp}}@thryft.example", password: "postman-pass", role: "Shopper", handle: "Postman", city: "Mumbai" },
        tests: [status(201), `pm.test("returns tokens", () => { const b = pm.response.json(); pm.expect(b.accessToken).to.be.a("string"); pm.expect(b.user.role).to.eql("shopper"); });`],
      }),
      req("Register: validation error", "POST", "/api/auth/register", {
        body: { email: "bad", password: "x", role: "admin", city: "Delhi" },
        tests: [status(400), `pm.test("lists fields", () => pm.expect(pm.response.json().error.details.length).to.be.above(2));`],
      }),
      req("Login: wrong password", "POST", "/api/auth/login", { body: { email: "shopper@thryft.example", password: "nope" }, tests: [status(401)] }),
      login("shopper", "shopper@thryft.example", "shopperToken"),
      login("store (Sunday Archive)", "sunday@thryft.example", "storeToken"),
      login("provider (Hem House)", "hemhouse@thryft.example", "providerToken"),
      login("admin", "admin@thryft.example", "adminToken"),
      req("Me", "GET", "/api/auth/me", { auth: "shopperToken", tests: [status(200)] }),
      req("Refresh (rotates)", "POST", "/api/auth/refresh", {
        body: { refreshToken: "{{refreshToken}}" },
        tests: [status(200), save("oldRefresh", 'pm.collectionVariables.get("refreshToken")'), save("refreshToken", "pm.response.json().refreshToken"), save("shopperToken", "pm.response.json().accessToken")],
      }),
      req("Unknown refresh token is rejected", "POST", "/api/auth/refresh", { body: { refreshToken: "not-a-real-refresh-token" }, tests: [status(401)] }),
      req("Refresh from another site → 403 (CSRF)", "POST", "/api/auth/refresh", {
        body: { refreshToken: "{{refreshToken}}" },
        headers: { Origin: "https://evil.example" },
        tests: [status(403)],
      }),
      req("My sessions", "GET", "/api/auth/sessions", {
        auth: "shopperToken",
        tests: [status(200), `pm.test("marks the current session", () => pm.expect(pm.response.json().filter((s) => s.current).length).to.eql(1));`],
      }),
      req("Logout", "POST", "/api/auth/logout", { body: { refreshToken: "{{refreshToken}}" }, tests: [status(204)] }),
      req("Signed-out access token → 401", "GET", "/api/auth/me", { auth: "shopperToken", tests: [status(401)] }),
      login("shopper again", "shopper@thryft.example", "shopperToken"),
      req("No token → 401", "GET", "/api/auth/me", { tests: [status(401)] }),
      req("Shopper cannot create listing → 403", "POST", "/api/listings", { auth: "shopperToken", body: { title: "x" }, tests: [status(403)] }),
    ],
  },
  {
    name: "3 · Seller workspace",
    item: [
      req("My store", "GET", "/api/stores/me", { auth: "storeToken", tests: [status(200)] }),
      req("Update storefront", "PATCH", "/api/stores/me", {
        auth: "storeToken",
        body: { shippingPolicy: "Ships in 3–5 days · ₹80 flat", whatsapp: "+91 98200 00001", offersCustomization: true },
        tests: [status(200)],
      }),
      req("Create listing (live)", "POST", "/api/listings", {
        auth: "storeToken",
        body: { title: "Postman Linen Shirt", size: "L", price: 1450, condition: "Like new", category: "Shirts", material: "Linen", measurements: "Chest 44 · Length 29" },
        tests: [status(201), save("newListingId", "pm.response.json().id")],
      }),
      req("Create incomplete live listing → 400", "POST", "/api/listings", { auth: "storeToken", body: { title: "Half" }, tests: [status(400)] }),
      req("Create draft", "POST", "/api/listings", {
        auth: "storeToken",
        body: { title: "Postman Draft Kurta", size: "M", price: 990, condition: "Good", category: "Tops", material: "Cotton", measurements: "Bust 36", status: "draft" },
        tests: [status(201), save("draftId", "pm.response.json().id")],
      }),
      req("Update listing", "PATCH", "/api/listings/{{newListingId}}", { auth: "storeToken", body: { price: 1350 }, tests: [status(200)] }),
      req("Import rows", "POST", "/api/listings/import", {
        auth: "storeToken",
        body: { rows: [
          { title: "Gingham Check Shirt", size: "M", price: "1650", condition: "Gently used", category: "Shirts", material: "Cotton", measurements: "Chest 40 in" },
          { title: "Broken row", size: "M", price: "" },
        ] },
        tests: [status(201), `pm.test("1 created, 1 error", () => { const b = pm.response.json(); pm.expect(b.created.length).to.eql(1); pm.expect(b.errors[0].row).to.eql(3); });`],
      }),
      req("My listings (drafts)", "GET", "/api/stores/me/listings?status=draft", { auth: "storeToken", tests: [status(200)] }),
      req("Schedule drop", "POST", "/api/drops", {
        auth: "storeToken",
        body: { name: "Postman drop", scheduledAt: "2030-01-04T19:00:00+05:30", listingIds: ["{{draftId}}"] },
        tests: [status(201), save("dropId", "pm.response.json().id")],
      }),
      req("My drops", "GET", "/api/stores/me/drops", { auth: "storeToken", tests: [status(200)] }),
      req("Cancel drop", "DELETE", "/api/drops/{{dropId}}", { auth: "storeToken", tests: [status(204)] }),
      req("Publish now (one-tap drop)", "POST", "/api/drops", {
        auth: "storeToken",
        body: { name: "Flash drop", publishNow: true, listingIds: ["{{draftId}}"] },
        tests: [status(201), `pm.test("is live", () => pm.expect(pm.response.json().live).to.eql(true));`],
      }),
      req("Insights", "GET", "/api/stores/me/insights", { auth: "storeToken", tests: [status(200), `pm.test("has analytics", () => pm.expect(pm.response.json()).to.include.keys("views", "saves", "mostWantedSizes", "followerGrowth"));`] }),
      req("Instagram sync without connecting → 400", "POST", "/api/stores/me/instagram/sync", { auth: "storeToken", tests: [status(400)] }),
    ],
  },
  {
    name: "4 · Shopper flows",
    item: [
      req("Follow store", "PUT", "/api/stores/sunday-archive/follow", { auth: "shopperToken", tests: [status(200)] }),
      req("My follows", "GET", "/api/me/follows", { auth: "shopperToken", tests: [status(200)] }),
      req("Following drops", "GET", "/api/drops?following=true", { auth: "shopperToken", tests: [status(200)] }),
      req("Save to wishlist", "PUT", "/api/me/saved/{{newListingId}}", { auth: "shopperToken", tests: [status(200)] }),
      req("Wishlist", "GET", "/api/me/saved", { auth: "shopperToken", tests: [status(200)] }),
      req("Create alert", "POST", "/api/me/alerts", {
        auth: "shopperToken", body: { q: "linen shirt", size: "L", maxPrice: 2000 },
        tests: [status(201), save("alertId", "pm.response.json().id")],
      }),
      req("Alerts", "GET", "/api/me/alerts", { auth: "shopperToken", tests: [status(200)] }),
      req("Delete alert", "DELETE", "/api/me/alerts/{{alertId}}", { auth: "shopperToken", tests: [status(204)] }),
      req("Reserve piece", "POST", "/api/listings/{{newListingId}}/reservations", {
        auth: "shopperToken",
        tests: [status(201), save("reservationId", "pm.response.json().id"), `pm.test("suggests tailors", () => pm.expect(pm.response.json()).to.have.property("suggestedProviders"));`],
      }),
      req("Second hold → 409", "POST", "/api/listings/{{newListingId}}/reservations", { auth: "providerToken", tests: [status(409)] }),
      req("My reservations", "GET", "/api/me/reservations", { auth: "shopperToken", tests: [status(200)] }),
      req("Store sees reservation", "GET", "/api/stores/me/reservations", { auth: "storeToken", tests: [status(200)] }),
      req("Store completes sale", "POST", "/api/reservations/{{reservationId}}/complete", { auth: "storeToken", tests: [status(200)] }),
      req("Buyer reviews", "POST", "/api/reservations/{{reservationId}}/review", {
        auth: "shopperToken", body: { rating: 5, review: "Exactly as described." }, tests: [status(200)],
      }),
      req("Push subscribe", "POST", "/api/push/subscriptions", {
        auth: "shopperToken",
        body: { endpoint: "https://fcm.googleapis.com/fcm/send/postman-demo", keys: { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQ", auth: "tBHItJI5svbpez7KI4CCXg" } },
        tests: [status(201)],
      }),
      req("Push unsubscribe", "DELETE", "/api/push/subscriptions", {
        auth: "shopperToken", body: { endpoint: "https://fcm.googleapis.com/fcm/send/postman-demo" }, tests: [status(204)],
      }),
    ],
  },
  {
    name: "5 · Provider & admin",
    item: [
      req("Studio profile", "GET", "/api/providers/me", { auth: "providerToken", tests: [status(200)] }),
      req("Save studio profile", "PUT", "/api/providers/me", {
        auth: "providerToken",
        body: { name: "Hem House", city: "Pune", type: "Alterations / Upcycling", services: "Alterations\nUpcycling\nDenim repair", contact: "wa.me/919890000010" },
        tests: [status(200)],
      }),
      req("Admin: stores", "GET", "/api/admin/stores", { auth: "adminToken", tests: [status(200), save("verifyStoreId", "pm.response.json().find(s => !s.verified).id")] }),
      req("Admin: verify store", "PATCH", "/api/admin/stores/{{verifyStoreId}}", { auth: "adminToken", body: { verified: true }, tests: [status(200)] }),
      req("Admin: users", "GET", "/api/admin/users", { auth: "adminToken", tests: [status(200)] }),
      req("Non-admin → 403", "GET", "/api/admin/users", { auth: "storeToken", tests: [status(403)] }),
    ],
  },
  {
    name: "6 · Community feed",
    item: [
      req("Feed (public)", "GET", "/api/posts", { tests: [status(200), `pm.test("seeded posts", () => pm.expect(pm.response.json().length).to.be.above(0));`] }),
      req("Post without account → 401", "POST", "/api/posts", { body: { body: "hi" }, tests: [status(401)] }),
      req("Create post", "POST", "/api/posts", {
        auth: "shopperToken",
        body: { body: "Postman find of the day" },
        tests: [status(201), save("postId", "pm.response.json().id")],
      }),
      req("Like post", "PUT", "/api/posts/{{postId}}/like", {
        auth: "storeToken",
        tests: [status(200), `pm.test("liked", () => pm.expect(pm.response.json().likedByMe).to.eql(true));`],
      }),
      req("Comment", "POST", "/api/posts/{{postId}}/comments", { auth: "storeToken", body: { body: "Lovely!" }, tests: [status(201)] }),
      req("Comments", "GET", "/api/posts/{{postId}}/comments", { tests: [status(200)] }),
      req("Delete someone else's post → 403", "DELETE", "/api/posts/{{postId}}", { auth: "storeToken", tests: [status(403)] }),
      req("Delete own post", "DELETE", "/api/posts/{{postId}}", { auth: "shopperToken", tests: [status(204)] }),
    ],
  },
  {
    name: "7 · Clothes donations",
    item: [
      req("Stores accepting donations", "GET", "/api/stores?acceptsDonations=true", { tests: [status(200)] }),
      req("Pickup without address → 400", "POST", "/api/donations", {
        auth: "shopperToken",
        body: { store: "sunday-archive", items: "Two shirts", itemCount: 2, method: "pickup" },
        tests: [status(400)],
      }),
      req("Offer donation", "POST", "/api/donations", {
        auth: "shopperToken",
        body: { store: "sunday-archive", items: "Two cotton shirts, washed", itemCount: 2, method: "dropoff" },
        tests: [status(201), save("donationId", "pm.response.json().id")],
      }),
      req("My donations", "GET", "/api/me/donations", { auth: "shopperToken", tests: [status(200)] }),
      req("Store inbox", "GET", "/api/stores/me/donations?status=pending", { auth: "storeToken", tests: [status(200)] }),
      req("Received before accepting → 409", "POST", "/api/donations/{{donationId}}/received", { auth: "storeToken", tests: [status(409)] }),
      req("Store accepts", "POST", "/api/donations/{{donationId}}/respond", {
        auth: "storeToken",
        body: { decision: "accept", note: "Drop off any weekday after 11." },
        tests: [status(200)],
      }),
      req("Store marks received", "POST", "/api/donations/{{donationId}}/received", { auth: "storeToken", tests: [status(200)] }),
      req("Impact counts donated pieces", "GET", "/api/impact", {
        tests: [status(200), `pm.test("donations counted", () => pm.expect(pm.response.json().piecesDonated).to.be.above(0));`],
      }),
    ],
  },
  {
    name: "8 · Email verification and password reset",
    item: [
      login("shopper for email checks", "shopper@thryft.example", "shopperToken"),
      req("Demo account is verified", "GET", "/api/auth/me", {
        auth: "shopperToken",
        tests: [status(200), `pm.test("emailVerified", () => pm.expect(pm.response.json().user.emailVerified).to.eql(true));`],
      }),
      req("Resend when already verified → 409", "POST", "/api/auth/verify-email/resend", { auth: "shopperToken", tests: [status(409)] }),
      req("Verify with an unknown link → 400", "POST", "/api/auth/verify-email", {
        body: { token: "unknown-token-unknown-token-unknown-token" },
        tests: [status(400)],
      }),
      req("Forgot password, unknown address → 202", "POST", "/api/auth/password/forgot", {
        body: { email: "nobody@thryft.example" },
        tests: [status(202), `pm.test("same answer", () => pm.expect(pm.response.json()).to.eql({ sent: true }));`],
      }),
      req("Forgot password, known address → 202", "POST", "/api/auth/password/forgot", {
        body: { email: "kabir@thryft.example" },
        tests: [status(202), `pm.test("same answer", () => pm.expect(pm.response.json()).to.eql({ sent: true }));`],
      }),
      req("Reset with a short password → 400", "POST", "/api/auth/password/reset", {
        body: { token: "unknown-token-unknown-token-unknown-token", newPassword: "short" },
        tests: [status(400)],
      }),
      req("Reset with an unknown link → 400", "POST", "/api/auth/password/reset", {
        body: { token: "unknown-token-unknown-token-unknown-token", newPassword: "a-long-new-password" },
        tests: [status(400)],
      }),
    ],
  },
  {
    name: "9 · Instagram connection",
    item: [
      login("store for Instagram", "sunday@thryft.example", "storeToken"),
      req("Connection status", "GET", "/api/stores/me/instagram", {
        auth: "storeToken",
        tests: [status(200), `pm.test("reports OAuth availability", () => pm.expect(pm.response.json().oauthAvailable).to.be.a("boolean"));`],
      }),
      req("Automatic import before connecting → 400", "PATCH", "/api/stores/me/instagram", {
        auth: "storeToken",
        body: { autoSync: true },
        tests: [status(400)],
      }),
      req("Start Instagram Login (503 without an Instagram app)", "POST", "/api/stores/me/instagram/authorize", {
        auth: "storeToken",
        tests: [`pm.test("status is one of [200, 503]", () => pm.expect([200, 503]).to.include(pm.response.code));`],
      }),
      req("Shopper cannot connect → 403", "POST", "/api/stores/me/instagram/authorize", { auth: "shopperToken", tests: [status(403)] }),
      // The redirect itself is under test, so it is not followed.
      Object.assign(
        req("Callback without a matching browser lands with an error", "GET", "/api/instagram/callback?code=x&state=y", {
          tests: [status(303), `pm.test("back to store settings", () => pm.expect(pm.response.headers.get("Location")).to.include("#/storefront?instagram=error"));`],
        }),
        { protocolProfileBehavior: { followRedirects: false } },
      ),
      req("Unknown deletion code → 404", "GET", "/api/instagram/data-deletion?code=nonsense", { tests: [status(404)] }),
    ],
  },
];

const collection = {
  info: {
    name: "Thryft API",
    description: "Interface tests for the Thryft REST API. Run `npm run db:seed` first, then run the collection in order.",
    schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
  },
  variable: [{ key: "baseUrl", value: "http://localhost:4000" }],
  item: folders,
};

const out = path.join(__dirname, "..", "postman", "thryft.postman_collection.json");
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify(collection, null, 2) + "\n");
console.log("Wrote " + out + ` (${folders.reduce((n, f) => n + f.item.length, 0)} requests)`);
