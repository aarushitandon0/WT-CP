const notifications = require("../../src/services/notificationService");
const { api, pool, resetDb, signUp } = require("../helpers/api");

let mailed;
beforeEach(async () => {
  await resetDb();
  mailed = [];
  notifications.setTransports({ push: null, mail: async (msg) => mailed.push(msg) });
});
afterAll(() => pool.end());

const linkToken = (msg) => msg.text.match(/token=([A-Za-z0-9_-]+)/)[1];
const lastTo = (email) => mailed.filter((m) => m.to === email).at(-1);
const me = async (person) => (await api().get("/api/auth/me").set(person.auth)).body.user;

describe("email verification", () => {
  test("sign-up sends a single-use link that verifies the address", async () => {
    const person = await signUp("shopper");
    expect(person.user.emailVerified).toBe(false);
    const msg = lastTo(person.email);
    expect(msg.subject).toBe("Confirm your email address for Thryft");
    expect(msg.text).toContain("http://localhost:5173/#/verify-email?token=");
    expect(msg.html).toContain("Confirm my email address");
    const token = linkToken(msg);

    // Only a hash is stored.
    const { rows } = await pool.query("SELECT token_hash FROM email_tokens");
    expect(rows).toHaveLength(1);
    expect(rows[0].token_hash).not.toBe(token);
    expect(rows[0].token_hash).toMatch(/^[0-9a-f]{64}$/);

    const res = await api().post("/api/auth/verify-email").send({ token });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ email: person.email, emailVerified: true });
    expect((await me(person)).emailVerified).toBe(true);

    // Opening the same link again is harmless once verified.
    expect((await api().post("/api/auth/verify-email").send({ token })).status).toBe(200);
  });

  test("unknown, malformed and expired links are refused", async () => {
    const person = await signUp("shopper");
    const token = linkToken(lastTo(person.email));
    expect((await api().post("/api/auth/verify-email").send({ token: "x".repeat(43) })).status).toBe(400);
    const bad = await api().post("/api/auth/verify-email").send({ token: "not a token!" });
    expect(bad.status).toBe(400);
    expect(bad.body.error.message).toBeTruthy();

    await pool.query("UPDATE email_tokens SET expires_at = now() - interval '1 minute'");
    const expired = await api().post("/api/auth/verify-email").send({ token });
    expect(expired.status).toBe(400);
    expect(expired.body.error.message).toMatch(/invalid or has expired/);
    expect((await me(person)).emailVerified).toBe(false);
  });

  test("resend is throttled, retires the old link, and stops once verified", async () => {
    const person = await signUp("shopper");
    const first = linkToken(lastTo(person.email));
    expect((await api().post("/api/auth/verify-email/resend")).status).toBe(401);

    const tooSoon = await api().post("/api/auth/verify-email/resend").set(person.auth);
    expect(tooSoon.status).toBe(429);
    expect(tooSoon.body.error.code).toBe("too_soon");

    await pool.query("UPDATE email_tokens SET created_at = now() - interval '2 minutes'");
    const again = await api().post("/api/auth/verify-email/resend").set(person.auth);
    expect(again.status).toBe(202);
    const second = linkToken(lastTo(person.email));
    expect(second).not.toBe(first);

    expect((await api().post("/api/auth/verify-email").send({ token: first })).status).toBe(400);
    expect((await api().post("/api/auth/verify-email").send({ token: second })).status).toBe(200);

    await pool.query("UPDATE email_tokens SET created_at = now() - interval '2 minutes'");
    expect((await api().post("/api/auth/verify-email/resend").set(person.auth)).status).toBe(409);
  });
});

describe("password reset", () => {
  test("forgot-password answers the same for unknown addresses and sends nothing", async () => {
    const res = await api().post("/api/auth/password/forgot").send({ email: "nobody@test.example" });
    expect(res.status).toBe(202);
    expect(res.body).toEqual({ sent: true });
    expect(mailed).toHaveLength(0);
  });

  test("a reset link sets a new password, signs out every device, and works once", async () => {
    const person = await signUp("shopper");
    const otherDevice = await api()
      .post("/api/auth/login")
      .send({ email: person.email, password: person.password });
    mailed = [];

    const res = await api().post("/api/auth/password/forgot").send({ email: person.email.toUpperCase() });
    expect(res.status).toBe(202);
    expect(res.body).toEqual({ sent: true });
    expect(mailed).toHaveLength(1);
    expect(mailed[0].subject).toBe("Reset your Thryft password");
    expect(mailed[0].text).toContain("http://localhost:5173/#/reset-password?token=");
    const token = linkToken(mailed[0]);

    // A second request within a minute is answered the same, without a new email.
    expect((await api().post("/api/auth/password/forgot").send({ email: person.email })).status).toBe(202);
    expect(mailed).toHaveLength(1);

    const short = await api().post("/api/auth/password/reset").send({ token, newPassword: "short" });
    expect(short.status).toBe(400);

    const done = await api().post("/api/auth/password/reset").send({ token, newPassword: "a-brand-new-password" });
    expect(done.status).toBe(204);
    expect(done.headers["set-cookie"].join(";")).toMatch(/thryft_rt=;/);

    // Every earlier session is over, access and refresh alike.
    expect((await api().get("/api/auth/me").set(person.auth)).status).toBe(401);
    expect(
      (await api().post("/api/auth/refresh").send({ refreshToken: otherDevice.body.refreshToken })).status,
    ).toBe(401);

    expect(
      (await api().post("/api/auth/login").send({ email: person.email, password: person.password })).status,
    ).toBe(401);
    const login = await api()
      .post("/api/auth/login")
      .send({ email: person.email, password: "a-brand-new-password" });
    expect(login.status).toBe(200);
    // The link proved the person controls the address.
    expect(login.body.user.emailVerified).toBe(true);

    const reuse = await api().post("/api/auth/password/reset").send({ token, newPassword: "another-password-1" });
    expect(reuse.status).toBe(400);
  });

  test("expired and superseded reset links are refused", async () => {
    const person = await signUp("shopper");
    await api().post("/api/auth/password/forgot").send({ email: person.email });
    const first = linkToken(lastTo(person.email));
    await pool.query("UPDATE email_tokens SET created_at = now() - interval '2 minutes'");
    await api().post("/api/auth/password/forgot").send({ email: person.email });
    const second = linkToken(lastTo(person.email));
    expect(second).not.toBe(first);

    expect(
      (await api().post("/api/auth/password/reset").send({ token: first, newPassword: "new-password-123" })).status,
    ).toBe(400);
    await pool.query("UPDATE email_tokens SET expires_at = now() - interval '1 second'");
    expect(
      (await api().post("/api/auth/password/reset").send({ token: second, newPassword: "new-password-123" })).status,
    ).toBe(400);
    // The old password still works.
    expect(
      (await api().post("/api/auth/login").send({ email: person.email, password: person.password })).status,
    ).toBe(200);
  });

  test("a verification link cannot be used as a reset link", async () => {
    const person = await signUp("shopper");
    const verifyToken = linkToken(lastTo(person.email));
    const res = await api()
      .post("/api/auth/password/reset")
      .send({ token: verifyToken, newPassword: "new-password-123" });
    expect(res.status).toBe(400);
  });

  test("requests from another site are refused", async () => {
    const res = await api()
      .post("/api/auth/password/forgot")
      .set("Origin", "https://evil.example")
      .send({ email: "someone@test.example" });
    expect(res.status).toBe(403);
  });
});
