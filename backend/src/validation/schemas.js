const { z } = require("zod");
const config = require("../config");
const { SIZES, CONDITIONS, SERVICE_TYPES, ROLE_LABELS, ROLES, STORE_KINDS } = require("../constants");

// Treat "" from HTML forms / multipart bodies as "not provided".
const blankToUndefined = (v) => (typeof v === "string" && v.trim() === "" ? undefined : v);
const opt = (schema) => z.preprocess(blankToUndefined, schema.optional());

const text = (max) => z.string().trim().min(1).max(max);
const city = z.enum(config.cities);
const uuid = z.uuid();
const price = z.coerce.number().int("Price must be a whole number of rupees.").positive().max(10_000_000);
const email = z.string().trim().toLowerCase().pipe(z.email());

const role = z.preprocess(
  (v) => (typeof v === "string" ? ROLE_LABELS[v] || v.toLowerCase() : v),
  z.enum(ROLES.filter((r) => r !== "admin")),
);

const register = z.object({
  email,
  password: z.string().min(8, "Use at least 8 characters.").max(128),
  role,
  handle: text(64),
  city,
  description: z.string().trim().max(300).optional().default(""),
  storeKind: opt(z.enum(STORE_KINDS)),
});

const login = z.object({ email, password: z.string().min(1).max(128) });

const refresh = z.object({ refreshToken: z.string().min(10).max(200).optional() });

const passwordChange = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: z.string().min(8, "Use at least 8 characters.").max(128),
});

const logoutAll = z.object({ keepCurrent: z.boolean().optional().default(false) });

// Tokens from emailed links: 32 random bytes, base64url.
const linkToken = z.string().trim().regex(/^[A-Za-z0-9_-]{20,200}$/, "This link is not valid.");
const emailToken = z.object({ token: linkToken });
const passwordForgot = z.object({ email });
const passwordReset = z.object({
  token: linkToken,
  newPassword: z.string().min(8, "Use at least 8 characters.").max(128),
});

const listingFields = {
  title: text(120),
  description: opt(z.string().trim().max(1000)),
  size: opt(z.enum(SIZES)),
  price: opt(price),
  condition: opt(z.enum(CONDITIONS)),
  category: opt(text(40)),
  material: opt(text(40)),
  measurements: opt(text(120)),
};

const listingCreate = z.object({
  ...listingFields,
  status: opt(z.enum(["draft", "live"])).default("live"),
});

const listingUpdate = z
  .object({ ...listingFields, title: opt(text(120)), status: opt(z.enum(["draft", "live", "sold"])) })
  .refine((v) => Object.values(v).some((x) => x !== undefined), "Send at least one field to update.");

// The standardized listing template: every field required.
const listingRow = z.object({
  title: text(120),
  size: z.preprocess(
    (v) => (typeof v === "string" ? SIZES.find((s) => s.toLowerCase() === v.trim().toLowerCase()) || v : v),
    z.enum(SIZES),
  ),
  price,
  condition: z.preprocess(
    (v) =>
      typeof v === "string" ? CONDITIONS.find((c) => c.toLowerCase() === v.trim().toLowerCase()) || v : v,
    z.enum(CONDITIONS),
  ),
  category: text(40),
  material: text(40),
  measurements: text(120),
  description: opt(z.string().trim().max(1000)),
});

const listingImport = z.object({ rows: z.array(z.record(z.string(), z.unknown())).min(1).max(500) });

const page = {
  limit: z.coerce.number().int().min(1).max(100).default(48),
  offset: z.coerce.number().int().min(0).max(100000).default(0),
};

const listingSearch = z.object({
  q: opt(z.string().trim().max(100)),
  city: opt(city),
  category: opt(text(40)),
  size: opt(z.enum(SIZES)),
  condition: opt(z.enum(CONDITIONS)),
  minPrice: opt(z.coerce.number().int().min(0)),
  maxPrice: opt(z.coerce.number().int().min(0)),
  store: opt(text(80)),
  ...page,
});

const bool = z.preprocess((v) => (v === "true" ? true : v === "false" ? false : v), z.boolean());

const storeList = z.object({
  city: opt(city),
  verified: opt(bool),
  q: opt(text(80)),
  kind: opt(z.enum(STORE_KINDS)),
  acceptsDonations: opt(bool),
  ...page,
});

const whatsapp = z
  .string()
  .trim()
  .regex(/^\+?[0-9 ()-]{8,20}$/, "Use a phone number with country code, e.g. +91 98765 43210.");

const storeUpdate = z
  .object({
    name: opt(text(64)),
    city: opt(city),
    description: opt(z.string().trim().max(300)),
    instagramHandle: opt(z.string().trim().regex(/^@?[A-Za-z0-9._]{1,30}$/, "Not a valid Instagram handle.")),
    kind: opt(z.enum(STORE_KINDS)),
    shippingPolicy: opt(z.string().trim().max(500)),
    whatsapp: opt(whatsapp),
    offersCustomization: opt(z.boolean()),
    acceptsDonations: opt(z.boolean()),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), "Send at least one field to update.");

const instagramSettings = z.object({ autoSync: z.boolean() });

const instagramConnect = z.object({
  accessToken: z.string().trim().min(10).max(1000),
  handle: z.string().trim().regex(/^@?[A-Za-z0-9._]{1,30}$/, "Not a valid Instagram handle."),
});

const dropCreate = z
  .object({
    name: text(80),
    description: opt(z.string().trim().max(500)),
    scheduledAt: opt(z.iso.datetime({ offset: true })),
    publishNow: opt(z.boolean()).default(false),
    listingIds: z.array(uuid).min(1, "Choose at least one piece.").max(50),
  })
  .refine((v) => v.publishNow || v.scheduledAt, {
    message: "Pick a time, or publish now.",
    path: ["scheduledAt"],
  });

const dropList = z.object({
  city: opt(city),
  store: opt(text(80)),
  following: opt(bool),
  upcoming: opt(bool).default(true),
  ...page,
});

const pushSubscription = z.object({
  endpoint: z.url().max(1000),
  keys: z.object({ p256dh: z.string().min(10).max(200), auth: z.string().min(8).max(100) }),
});

const pushUnsubscribe = z.object({ endpoint: z.url().max(1000) });

const providerProfile = z.object({
  name: text(64),
  city,
  type: z.enum(SERVICE_TYPES),
  services: z.preprocess(
    (v) => (typeof v === "string" ? v.split(/\r?\n|,/) : v),
    z.array(z.string().trim().max(60)).max(20).transform((a) => a.filter(Boolean)),
  ),
  contact: opt(z.string().trim().max(120)),
});

const providerList = z.object({ city: opt(city), type: opt(z.enum(SERVICE_TYPES)), ...page });

const alertCreate = z
  .object({
    q: opt(z.string().trim().max(100)),
    city: opt(city),
    size: opt(z.enum(SIZES)),
    category: opt(text(40)),
    condition: opt(z.enum(CONDITIONS)),
    minPrice: opt(z.coerce.number().int().min(0)),
    maxPrice: opt(z.coerce.number().int().min(1)),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), "Set at least one thing to watch for.");

const review = z.object({
  rating: z.coerce.number().int().min(1).max(5),
  review: opt(z.string().trim().max(600)),
});

const pageOnly = z.object(page);

// ── Community feed ──
// Multipart forms send listingId as "" when nothing is tagged.
const postCreate = z.object({
  body: z.string().trim().min(1, "Write something to post.").max(1000),
  listingId: opt(uuid),
});

const postList = z.object({ author: opt(uuid), ...page });

const commentCreate = z.object({ body: z.string().trim().min(1, "Write a comment.").max(500) });

const commentParams = z.object({ id: uuid, commentId: uuid });

// ── Clothes donations ──
const isoDate = z.iso.date("Use a date like 2026-12-20.");

const donationCreate = z
  .object({
    store: text(80), // store id, slug or name
    items: z.string().trim().min(1, "Describe what you are donating.").max(500),
    itemCount: z.coerce.number().int().min(1).max(100),
    method: z.enum(["dropoff", "pickup"]),
    pickupAddress: opt(z.string().trim().max(300)),
    preferredDate: opt(isoDate),
  })
  .refine((v) => v.method !== "pickup" || v.pickupAddress, {
    message: "Add a pickup address.",
    path: ["pickupAddress"],
  })
  .refine(
    // Compared as IST calendar dates: today or later.
    (v) =>
      !v.preferredDate ||
      v.preferredDate >= new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10),
    { message: "Pick today or a later date.", path: ["preferredDate"] },
  );

const DONATION_STATUSES = ["pending", "accepted", "declined", "received", "cancelled"];
const donationList = z.object({ status: opt(z.enum(DONATION_STATUSES)) });

const donationRespond = z.object({
  decision: z.enum(["accept", "decline"]),
  note: opt(z.string().trim().max(300)),
});

const idParam = z.object({ id: uuid });
const keyParam = z.object({ key: text(80) });

const adminVerify = z.object({ verified: z.boolean() });
const adminUsers = z.object({ role: opt(z.enum(ROLES)), ...page });
const adminRole = z.object({ role: z.enum(ROLES) });

module.exports = {
  register, login, refresh, passwordChange, logoutAll, emailToken, passwordForgot, passwordReset,
  listingCreate, listingUpdate, listingRowSchema: listingRow, listingImport, listingSearch,
  storeList, storeUpdate, instagramConnect, instagramSettings,
  dropCreate, dropList,
  pushSubscription, pushUnsubscribe,
  providerProfile, providerList,
  alertCreate, review, pageOnly,
  postCreate, postList, commentCreate, commentParams,
  donationCreate, donationList, donationRespond,
  idParam, keyParam, adminVerify, adminUsers, adminRole,
};
