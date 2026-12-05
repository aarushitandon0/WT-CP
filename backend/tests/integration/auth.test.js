const { api, pool, resetDb, signUp } = require("../helpers/api");

beforeEach(resetDb);
afterAll(() => pool.end());

describe("registration", () => {
  test("store sign-up creates the user, a storefront and a session", async () => {
    const res = await api()
      .post("/api/auth/register")
      .send({ email: "Owner@Test.example", password: "long-password", role: "Store", handle: "Hem & Haw", city: "Pune", description: "Soft cottons" });
    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({ email: "owner@test.example", role: "store", handle: "Hem & Haw" });
    expect(res.body.accessToken).toBeTruthy();
    expect(res.headers["set-cookie"][0]).toMatch(/thryft_rt=.*HttpOnly.*SameSite=Strict/i);

    const me = await api().get("/api/auth/me").set("Authorization", `Bearer ${res.body.accessToken}`);
    expect(me.body.user.store).toMatchObject({ name: "Hem & Haw", slug: "hem-and-haw", city: "Pune", kind: "thrift" });
  });

  test("stores passwords as bcrypt hashes, never plaintext", async () => {
    await signUp("shopper", { email: "hash@test.example" });
    const { rows } = await pool.query(`SELECT password_hash FROM users WHERE email = 'hash@test.example'`);
    expect(rows[0].password_hash).toMatch(/^\$2[aby]\$\d{2}\$/);
    expect(rows[0].password_hash).not.toContain("correct-horse");
  });

  test("provider sign-up creates a studio profile", async () => {
    const p = await signUp("provider", { handle: "Hem House" });
    const res = await api().get("/api/providers/me").set(p.auth);
    expect(res.body).toMatchObject({ name: "Hem House", type: "Alterations / Upcycling" });
  });

  test("upcyclers can register as an upcycler storefront", async () => {
    const u = await signUp("store", { handle: "Second Stitch", storeKind: "upcycler" });
    const res = await api().get("/api/stores/me").set(u.auth);
    expect(res.body.kind).toBe("upcycler");
  });

  test("duplicate email and duplicate store name are 409", async () => {
    await signUp("store", { email: "dup@test.example", handle: "Same Name" });
    const again = await api().post("/api/auth/register").send({ email: "dup@test.example", password: "long-password", role: "shopper", handle: "x", city: "Pune" });
    expect(again.status).toBe(409);
    const sameStore = await api().post("/api/auth/register").send({ email: "other@test.example", password: "long-password", role: "store", handle: "same name", city: "Pune" });
    expect(sameStore.status).toBe(409);
    const { rows } = await pool.query(`SELECT count(*) FROM users WHERE email = 'other@test.example'`);
    expect(rows[0].count).toBe("0"); // transaction rolled back the user row
  });

  test("validation errors list each field", async () => {
    const res = await api().post("/api/auth/register").send({ email: "nope", password: "x", role: "admin", city: "Delhi" });
    expect(res.status).toBe(400);
    const fields = res.body.error.details.map((d) => d.field);
    expect(fields).toEqual(expect.arrayContaining(["email", "password", "role", "handle", "city"]));
  });
});

describe("login", () => {
  test("correct credentials sign in; wrong ones get the same generic 401", async () => {
    const u = await signUp("shopper");
    const ok = await api().post("/api/auth/login").send({ email: u.email, password: u.password });
    expect(ok.status).toBe(200);
    const wrong = await api().post("/api/auth/login").send({ email: u.email, password: "nope" });
    const missing = await api().post("/api/auth/login").send({ email: "ghost@test.example", password: "nope" });
    expect(wrong.status).toBe(401);
    expect(missing.body.error.message).toBe(wrong.body.error.message);
  });

  test("protected routes reject missing or bad tokens", async () => {
    expect((await api().get("/api/auth/me")).status).toBe(401);
    expect((await api().get("/api/auth/me").set("Authorization", "Bearer junk")).status).toBe(401);
  });
});

describe("refresh token rotation", () => {
  test("each refresh token works once and returns a new pair", async () => {
    const u = await signUp("shopper");
    const r1 = await api().post("/api/auth/refresh").send({ refreshToken: u.refreshToken });
    expect(r1.status).toBe(200);
    expect(r1.body.refreshToken).not.toBe(u.refreshToken);
    const r2 = await api().post("/api/auth/refresh").send({ refreshToken: r1.body.refreshToken });
    expect(r2.status).toBe(200);
  });

  test("reusing a rotated token revokes the whole family", async () => {
    const u = await signUp("shopper");
    const r1 = await api().post("/api/auth/refresh").send({ refreshToken: u.refreshToken });
    // Outside the multi-tab grace window, a replay is treated as theft.
    await pool.query(`UPDATE refresh_tokens SET revoked_at = now() - interval '5 minutes' WHERE revoked_at IS NOT NULL`);
    const replay = await api().post("/api/auth/refresh").send({ refreshToken: u.refreshToken });
    expect(replay.status).toBe(401);
    expect(replay.body.error.message).toMatch(/already used/);
    // The attacker's replay also kills the legitimate newer token.
    const victim = await api().post("/api/auth/refresh").send({ refreshToken: r1.body.refreshToken });
    expect(victim.status).toBe(401);
  });

  test("works from the httpOnly cookie", async () => {
    const agent = require("supertest").agent(require("../helpers/api").app);
    await agent.post("/api/auth/register").send({ email: "cookie@test.example", password: "long-password", role: "shopper", handle: "c", city: "Pune" });
    const res = await agent.post("/api/auth/refresh");
    expect(res.status).toBe(200);
  });

  test("logout revokes the session", async () => {
    const u = await signUp("shopper");
    expect((await api().post("/api/auth/logout").send({ refreshToken: u.refreshToken })).status).toBe(204);
    expect((await api().post("/api/auth/refresh").send({ refreshToken: u.refreshToken })).status).toBe(401);
  });

  test("two tabs refreshing at once both succeed and keep one session", async () => {
    const u = await signUp("shopper");
    const [a, b] = await Promise.all([
      api().post("/api/auth/refresh").send({ refreshToken: u.refreshToken }),
      api().post("/api/auth/refresh").send({ refreshToken: u.refreshToken }),
    ]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(a.body.sessionId).toBe(b.body.sessionId);
    expect((await api().get("/api/auth/me").set("Authorization", `Bearer ${b.body.accessToken}`)).status).toBe(200);
  });

  test("a token from a signed-out session is not accepted even inside the grace window", async () => {
    const u = await signUp("shopper");
    await api().post("/api/auth/refresh").send({ refreshToken: u.refreshToken });
    await api().post("/api/auth/logout").send({ refreshToken: u.refreshToken });
    expect((await api().post("/api/auth/refresh").send({ refreshToken: u.refreshToken })).status).toBe(401);
  });

  test("rotation keeps the session's original expiry", async () => {
    const u = await signUp("shopper");
    const r1 = await api().post("/api/auth/refresh").send({ refreshToken: u.refreshToken });
    expect(r1.body.refreshExpiresAt).toBe(u.refreshExpiresAt);
  });

  test("cookie is httpOnly, scoped to /api/auth and responses are not cached", async () => {
    const res = await api().post("/api/auth/login").send({ email: (await signUp("shopper")).email, password: "correct-horse-battery" });
    const cookie = res.headers["set-cookie"][0];
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/Path=\/api\/auth/);
    expect(cookie).toMatch(/Expires=/);
    expect(res.headers["cache-control"]).toBe("no-store");
  });

  test("cookie endpoints refuse requests from other sites (CSRF)", async () => {
    const agent = require("supertest").agent(require("../helpers/api").app);
    await agent.post("/api/auth/register").send({ email: "csrf@test.example", password: "long-password", role: "shopper", handle: "c", city: "Pune" });
    const evil = await agent.post("/api/auth/refresh").set("Origin", "https://evil.example");
    expect(evil.status).toBe(403);
    const evilLogout = await agent.post("/api/auth/logout").set("Origin", "https://evil.example");
    expect(evilLogout.status).toBe(403);
    expect((await agent.post("/api/auth/refresh").set("Origin", "http://localhost:5173")).status).toBe(200);
  });

  test("only a hash of the refresh token is stored", async () => {
    const u = await signUp("shopper");
    const { rows } = await pool.query(`SELECT token_hash FROM refresh_tokens`);
    expect(rows[0].token_hash).toHaveLength(64);
    expect(rows[0].token_hash).not.toBe(u.refreshToken);
  });
});

describe("sessions", () => {
  const login = async (u, ua = "jest") =>
    (await api().post("/api/auth/login").set("User-Agent", ua).send({ email: u.email, password: u.password })).body;
  const bearer = (s) => ({ Authorization: `Bearer ${s.accessToken}` });

  test("logout ends the session's access tokens immediately", async () => {
    const u = await signUp("shopper");
    expect((await api().get("/api/auth/me").set(u.auth)).status).toBe(200);
    await api().post("/api/auth/logout").send({ refreshToken: u.refreshToken });
    const after = await api().get("/api/auth/me").set(u.auth);
    expect(after.status).toBe(401);
    expect(after.body.error.message).toMatch(/Session ended/);
  });

  test("lists each signed-in device and marks the current one", async () => {
    const u = await signUp("shopper");
    const phone = await login(u, "Phone browser");
    const res = await api().get("/api/auth/sessions").set(bearer(phone));
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(2);
    const current = res.body.find((s) => s.current);
    expect(current).toMatchObject({ id: phone.sessionId, userAgent: "Phone browser" });
    expect(res.body.filter((s) => s.current)).toHaveLength(1);
  });

  test("revoking another device signs it out; others cannot revoke my sessions", async () => {
    const u = await signUp("shopper");
    const laptop = await login(u, "Laptop");
    await api().delete(`/api/auth/sessions/${u.sessionId}`).set(bearer(laptop)).expect(204);
    expect((await api().get("/api/auth/me").set(u.auth)).status).toBe(401);
    expect((await api().post("/api/auth/refresh").send({ refreshToken: u.refreshToken })).status).toBe(401);
    expect((await api().get("/api/auth/me").set(bearer(laptop))).status).toBe(200);

    const stranger = await signUp("shopper");
    expect((await api().delete(`/api/auth/sessions/${laptop.sessionId}`).set(stranger.auth)).status).toBe(404);
  });

  test("sign out everywhere, or everywhere else", async () => {
    const u = await signUp("shopper");
    const a = await login(u);
    const b = await login(u);
    await api().post("/api/auth/logout-all").set(bearer(a)).send({ keepCurrent: true }).expect(204);
    expect((await api().get("/api/auth/me").set(bearer(a))).status).toBe(200);
    expect((await api().get("/api/auth/me").set(bearer(b))).status).toBe(401);
    expect((await api().get("/api/auth/me").set(u.auth)).status).toBe(401);
    await api().post("/api/auth/logout-all").set(bearer(a)).send({}).expect(204);
    expect((await api().get("/api/auth/me").set(bearer(a))).status).toBe(401);
  });

  test("changing the password keeps this device and ends the others", async () => {
    const u = await signUp("shopper");
    const other = await login(u);
    const wrong = await api().post("/api/auth/password").set(u.auth).send({ currentPassword: "nope", newPassword: "brand-new-pass" });
    expect(wrong.status).toBe(400);
    await api().post("/api/auth/password").set(u.auth).send({ currentPassword: u.password, newPassword: "brand-new-pass" }).expect(204);
    expect((await api().get("/api/auth/me").set(u.auth)).status).toBe(200);
    expect((await api().get("/api/auth/me").set(bearer(other))).status).toBe(401);
    expect((await api().post("/api/auth/login").send({ email: u.email, password: u.password })).status).toBe(401);
    expect((await api().post("/api/auth/login").send({ email: u.email, password: "brand-new-pass" })).status).toBe(200);
  });

  test("role changes apply to existing access tokens at once", async () => {
    const u = await signUp("shopper");
    expect((await api().get("/api/admin/users").set(u.auth)).status).toBe(403);
    await pool.query(`UPDATE users SET role = 'admin' WHERE id = $1`, [u.user.id]);
    expect((await api().get("/api/admin/users").set(u.auth)).status).toBe(200);
  });

  test("access tokens without a session id are rejected", async () => {
    const u = await signUp("shopper");
    const { signAccessToken } = require("../../src/services/tokenService");
    const orphan = signAccessToken({ id: u.user.id, role: "shopper" });
    expect((await api().get("/api/auth/me").set("Authorization", `Bearer ${orphan}`)).status).toBe(401);
  });
});

describe("role-based access control", () => {
  test("shoppers cannot use seller, provider or admin routes", async () => {
    const shopper = await signUp("shopper");
    expect((await api().post("/api/listings").set(shopper.auth).send({ title: "x" })).status).toBe(403);
    expect((await api().put("/api/providers/me").set(shopper.auth).send({})).status).toBe(403);
    expect((await api().get("/api/admin/users").set(shopper.auth)).status).toBe(403);
  });

  test("admins can verify stores and change roles", async () => {
    const owner = await signUp("store", { handle: "Verify Me" });
    const admin = await signUp("shopper");
    await pool.query(`UPDATE users SET role = 'admin' WHERE id = $1`, [admin.user.id]);
    const login = await api().post("/api/auth/login").send({ email: admin.email, password: admin.password });
    const auth = { Authorization: `Bearer ${login.body.accessToken}` };
    const store = (await api().get("/api/stores/verify-me")).body;
    const res = await api().patch(`/api/admin/stores/${store.id}`).set(auth).send({ verified: true });
    expect(res.body.verified).toBe(true);
    const users = await api().get("/api/admin/users?role=store").set(auth);
    expect(users.body.map((u) => u.id)).toContain(owner.user.id);
  });
});

test("unknown routes and bad JSON give JSON errors", async () => {
  expect((await api().get("/api/nope")).body.error.code).toBe("not_found");
  const bad = await api().post("/api/auth/login").set("Content-Type", "application/json").send("{bad");
  expect(bad.status).toBe(400);
  expect(bad.body.error.code).toBe("bad_json");
});
