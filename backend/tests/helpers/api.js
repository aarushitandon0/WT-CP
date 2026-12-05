const request = require("supertest");
const { createApp } = require("../../src/app");
const { pool } = require("../../src/db/pool");

const app = createApp();
const api = () => request(app);

async function resetDb() {
  await pool.query(`TRUNCATE users, refresh_tokens, stores, listings, drops, drop_items, follows,
                    reservations, push_subscriptions, service_providers, posts, post_likes,
                    post_comments, donations, email_tokens CASCADE`);
}

let n = 0;
// Registers an account through the API and returns { token, user, refreshToken, auth }.
async function signUp(role = "shopper", overrides = {}) {
  n += 1;
  const body = {
    email: `${role}${n}-${Date.now()}@test.example`,
    password: "correct-horse-battery",
    role,
    handle: overrides.handle || `${role} ${n}`,
    city: "Mumbai",
    ...overrides,
  };
  const res = await api().post("/api/auth/register").send(body);
  if (res.status !== 201) throw new Error(`signUp failed: ${res.status} ${JSON.stringify(res.body)}`);
  return {
    ...res.body,
    token: res.body.accessToken,
    email: body.email,
    password: body.password,
    auth: { Authorization: `Bearer ${res.body.accessToken}` },
  };
}

const PIECE = {
  title: "Vintage Cropped Denim Jacket",
  size: "M",
  price: 2950,
  condition: "Gently used",
  category: "Jackets",
  material: "Denim",
  measurements: "Chest 40 · Length 19",
};

async function createListing(seller, overrides = {}) {
  const res = await api().post("/api/listings").set(seller.auth).send({ ...PIECE, ...overrides });
  if (res.status !== 201) throw new Error(`createListing failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
}

// Smallest valid PNG, for upload tests.
const PNG = Buffer.from(
  "89504e470d0a1a0a0000000d4948445200000001000000010806000000" +
    "1f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082",
  "hex",
);

module.exports = { app, api, pool, resetDb, signUp, createListing, PIECE, PNG };
