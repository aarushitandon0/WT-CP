const jwt = require("jsonwebtoken");
const { encrypt, decrypt, sha256, randomToken } = require("../../src/utils/crypto");
const { signAccessToken, verifyAccessToken } = require("../../src/services/tokenService");
const { authenticate, optionalAuth, requireRole } = require("../../src/middleware/auth");
const { looksLikeImage } = require("../../src/middleware/upload");

describe("token encryption", () => {
  test("round-trips and uses a fresh IV each time", () => {
    const a = encrypt("IGQVJ-secret-token");
    const b = encrypt("IGQVJ-secret-token");
    expect(a).not.toBe(b);
    expect(decrypt(a)).toBe("IGQVJ-secret-token");
  });

  test("rejects tampered ciphertext", () => {
    const sealed = encrypt("hello");
    const [iv, tag, data] = sealed.split(".");
    const flipped = Buffer.from(data, "base64url");
    flipped[0] ^= 1;
    expect(() => decrypt([iv, tag, flipped.toString("base64url")].join("."))).toThrow();
  });

  test("sha256 and randomToken", () => {
    expect(sha256("abc")).toHaveLength(64);
    expect(randomToken()).not.toBe(randomToken());
    expect(randomToken()).toMatch(/^[A-Za-z0-9_-]{60,}$/);
  });
});

describe("access tokens", () => {
  const user = { id: "11111111-1111-4111-8111-111111111111", role: "store" };

  test("sign/verify carries id and role", () => {
    expect(verifyAccessToken(signAccessToken(user))).toEqual(user);
  });

  test("rejects expired, forged and wrong-algorithm tokens", () => {
    const expired = jwt.sign({ role: "admin" }, "test-secret", { subject: user.id, issuer: "thryft-api", expiresIn: -10 });
    expect(() => verifyAccessToken(expired)).toThrow("expired");
    const forged = jwt.sign({ role: "admin" }, "wrong-secret", { subject: user.id, issuer: "thryft-api" });
    expect(() => verifyAccessToken(forged)).toThrow("Invalid");
    const none = jwt.sign({ role: "admin" }, null, { algorithm: "none", subject: user.id, issuer: "thryft-api" });
    expect(() => verifyAccessToken(none)).toThrow("Invalid");
  });
});

describe("auth middleware", () => {
  const run = (mw, req) => new Promise((resolve) => mw(req, {}, resolve));
  const req = (token) => ({ get: () => (token ? `Bearer ${token}` : "") });

  test("authenticate requires a bearer token", async () => {
    const err = await run(authenticate, req());
    expect(err.status).toBe(401);
  });

  test("optionalAuth lets anonymous requests through", async () => {
    const r = req();
    expect(await run(optionalAuth, r)).toBeUndefined();
    expect(r.user).toBeUndefined();
  });

  test("requireRole enforces roles, admin passes everything", async () => {
    expect(await run(requireRole("store"), { user: { role: "store" } })).toBeUndefined();
    expect((await run(requireRole("store"), { user: { role: "shopper" } })).status).toBe(403);
    expect(await run(requireRole("provider"), { user: { role: "admin" } })).toBeUndefined();
    expect((await run(requireRole("store"), {})).status).toBe(401);
  });
});

describe("image sniffing", () => {
  test("accepts JPEG/PNG/WebP magic bytes, rejects others", () => {
    expect(looksLikeImage(Buffer.from("ffd8ffe000104a4649460001", "hex"))).toBe(true);
    expect(looksLikeImage(Buffer.from("89504e470d0a1a0a00000000", "hex"))).toBe(true);
    expect(looksLikeImage(Buffer.from("RIFF0000WEBP", "ascii"))).toBe(true);
    expect(looksLikeImage(Buffer.from("<script>evil", "ascii"))).toBe(false);
    expect(looksLikeImage(Buffer.from("ab", "ascii"))).toBe(false);
  });
});
