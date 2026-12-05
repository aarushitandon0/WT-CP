// Resets the database and loads demo data that matches the frontend samples.
// Every demo account uses the password "thryft-demo".
const fs = require("fs");
const path = require("path");
const bcrypt = require("bcryptjs");
const config = require("../src/config");
const { pool, applySchema, withTransaction } = require("../src/db/pool");

if (config.isProd && !process.argv.includes("--force")) {
  console.error("Refusing to wipe a production database. Pass --force if you really mean it.");
  process.exit(1);
}

const ART = path.join(__dirname, "..", "..", "frontend", "public", "art");
const PASSWORD = "thryft-demo";

function copyArt(name) {
  const src = path.join(ART, name + ".webp");
  if (!fs.existsSync(src)) return null;
  const filename = `seed-${name}.webp`;
  fs.copyFileSync(src, path.join(config.uploads.dir, filename));
  return filename;
}

// Posts get their own copy: deleting a post deletes its image file, which
// must never take a listing's photo with it.
function postImage(name) {
  const filename = `seed-post-${name}.webp`;
  fs.copyFileSync(path.join(ART, name + ".webp"), path.join(config.uploads.dir, filename));
  return filename;
}

async function user(db, email, role, name, city) {
  const hash = await bcrypt.hash(PASSWORD, 10);
  const { rows } = await db.query(
    // Demo accounts start with a verified email address.
    `INSERT INTO users (email, password_hash, role, display_name, city, email_verified_at)
     VALUES ($1, $2, $3, $4, $5, now()) RETURNING id`,
    [email, hash, role, name, city],
  );
  return rows[0].id;
}

async function store(db, ownerId, fields) {
  const { rows } = await db.query(
    `INSERT INTO stores (owner_id, name, slug, city, kind, description, shipping_policy, whatsapp,
       instagram_handle, verified, offers_customization)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
    [ownerId, fields.name, fields.slug, fields.city, fields.kind || "thrift", fields.description,
      fields.shipping, fields.whatsapp, fields.instagram, fields.verified, fields.customization || false],
  );
  return rows[0].id;
}

async function listing(db, storeId, city, l) {
  const { rows } = await db.query(
    `INSERT INTO listings (store_id, city, title, description, size, price, condition, category, material,
       measurements, image_filename, status, view_count, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, now() - make_interval(hours => $14))
     RETURNING id`,
    [storeId, city, l.title, l.description || "", l.size, l.price, l.condition || "Gently used", l.category,
      l.material, l.measurements, copyArt(l.art), l.status || "live", l.views || 0, l.age || 0],
  );
  return rows[0].id;
}

// Next Saturday, 7 PM IST.
function nextSaturday7pmIST() {
  const now = new Date();
  const ist = new Date(now.getTime() + 5.5 * 3600000);
  const days = (6 - ist.getUTCDay() + 7) % 7 || 7;
  const d = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() + days, 19, 0));
  return new Date(d.getTime() - 5.5 * 3600000);
}

async function main() {
  fs.mkdirSync(config.uploads.dir, { recursive: true });
  await applySchema();
  await withTransaction(async (db) => {
    await db.query(`TRUNCATE users, refresh_tokens, stores, listings, drops, drop_items, follows,
                    reservations, push_subscriptions, service_providers, posts, post_likes,
                    post_comments, donations, email_tokens CASCADE`);

    await user(db, "admin@thryft.example", "admin", "Thryft Admin", "Mumbai");
    const shopper = await user(db, "shopper@thryft.example", "shopper", "Riya", "Pune");
    const buyer2 = await user(db, "kabir@thryft.example", "shopper", "Kabir", "Mumbai");

    const sundayOwner = await user(db, "sunday@thryft.example", "store", "Sunday Archive", "Mumbai");
    const sunday = await store(db, sundayOwner, {
      name: "Sunday Archive", slug: "sunday-archive", city: "Mumbai", verified: true,
      description: "Cropped denim, gingham and a little vintage floral. Weekly drops from Bandra.",
      shipping: "Ships across India in 3–5 days · ₹80 flat · Bandra pickup on request",
      whatsapp: "+91 98200 00001", instagram: "sundayarchive",
    });
    const hemOwner = await user(db, "hemandhaw@thryft.example", "store", "Hem & Haw", "Pune");
    const hem = await store(db, hemOwner, {
      name: "Hem & Haw", slug: "hem-and-haw", city: "Pune", verified: false, customization: true,
      description: "Soft cottons, suede and embroidered blouses from Koregaon Park. Hemming on request.",
      shipping: "Pune same-day delivery · India Post elsewhere",
      whatsapp: "+91 98900 00002", instagram: "hemandhaw.pune",
    });
    const loopOwner = await user(db, "loop@thryft.example", "store", "Second Stitch", "Pune");
    const loop = await store(db, loopOwner, {
      name: "Second Stitch", slug: "second-stitch", city: "Pune", kind: "upcycler", verified: true,
      description: "Old sarees and shirts reworked into new pieces. Made to order.",
      shipping: "Made to order in 7 days · ships India-wide", whatsapp: "+91 98900 00003", instagram: "secondstitch",
    });

    const ids = {};
    ids.dress = await listing(db, sunday, "Mumbai", { art: "dress", title: "Rose Floral Slip Dress", price: 1850, size: "S", category: "Dresses", material: "Rayon", measurements: "Bust 32 · Length 38", views: 41, age: 2 });
    ids.denim = await listing(db, sunday, "Mumbai", { art: "denim", title: "Vintage Cropped Denim Jacket", price: 2950, size: "M", category: "Jackets", material: "Denim", measurements: "Chest 40 · Length 19 · Sleeve 23", views: 88, age: 5 });
    ids.gingham = await listing(db, sunday, "Mumbai", { art: "gingham", title: "Gingham Puff-Sleeve Blouse", price: 1850, size: "S", category: "Tops", material: "Cotton", measurements: "Bust 34 · Length 21", views: 23, age: 8 });
    ids.bag = await listing(db, hem, "Pune", { art: "bag", title: "Espresso Suede Shoulder Bag", price: 2400, size: "One Size", category: "Bags", material: "Suede", measurements: "Width 11 · Height 8 · Strap 22", views: 35, age: 3 });
    ids.blouse = await listing(db, hem, "Pune", { art: "blouse", title: "Ecru Embroidered Blouse", price: 1750, size: "S", category: "Tops", material: "Cotton", measurements: "Bust 33 · Length 22", views: 19, age: 6 });
    ids.shirt = await listing(db, sunday, "Mumbai", { art: "shirt", title: "Gingham Check Shirt", price: 1650, size: "M", category: "Shirts", material: "Cotton", measurements: "Chest 40 · Length 27 · Sleeve 24", status: "scheduled" });
    ids.sold = await listing(db, hem, "Pune", { art: "blouse", title: "Ivory Cutwork Kurta", price: 1450, size: "M", category: "Tops", material: "Cotton", measurements: "Bust 36 · Length 30", status: "sold", age: 120 });
    ids.rework = await listing(db, loop, "Pune", { art: "dress", title: "Saree-Silk Wrap Dress (reworked)", price: 3200, size: "M", category: "Dresses", material: "Silk", measurements: "Bust 34 · Length 40", condition: "New with tags", views: 12, age: 1 });

    // The first drop on the homepage strip: Sunday Archive, Saturday 7 PM IST.
    const { rows: [drop] } = await db.query(
      `INSERT INTO drops (store_id, name, description, scheduled_at) VALUES ($1, 'Sunday Archive', $2, $3) RETURNING id`,
      [sunday, "Cropped denim, gingham and a little vintage floral.", nextSaturday7pmIST()],
    );
    await db.query(
      `INSERT INTO drop_items (drop_id, listing_id, position) VALUES ($1, $2, 1), ($1, $3, 2), ($1, $4, 3), ($1, $5, 4)`,
      [drop.id, ids.denim, ids.gingham, ids.dress, ids.shirt],
    );

    await db.query(`INSERT INTO follows (user_id, kind, store_id) VALUES ($1, 'store', $2), ($3, 'store', $2), ($1, 'store', $4)`, [shopper, sunday, buyer2, hem]);
    await db.query(`INSERT INTO follows (user_id, kind, listing_id) VALUES ($1, 'listing', $2), ($3, 'listing', $2)`, [shopper, ids.denim, buyer2]);
    await db.query(`INSERT INTO follows (user_id, kind, criteria) VALUES ($1, 'search', $2)`, [
      shopper, { q: "denim jacket", tsq: "denim:* & jacket:*", size: "M", maxPrice: 3000 },
    ]);

    // A completed sale with a verified-purchase review.
    await db.query(
      `INSERT INTO reservations (listing_id, buyer_id, status, expires_at, rating, review, reviewed_at)
       VALUES ($1, $2, 'completed', now() - interval '4 days', 5, 'Exactly as described, measurements were spot on.', now() - interval '3 days')`,
      [ids.sold, buyer2],
    );

    // Community feed: a few posts, one with a tagged piece, with likes and comments.
    const post = async (author, body, extra = {}, hoursAgo = 1) =>
      (
        await db.query(
          `INSERT INTO posts (author_id, body, listing_id, image_filename, created_at)
           VALUES ($1, $2, $3, $4, now() - $5 * interval '1 hour') RETURNING id`,
          [author, body, extra.listingId || null, extra.image || null, hoursAgo],
        )
      ).rows[0].id;
    const p1 = await post(sundayOwner, "Saturday drop preview: cropped denim and gingham, all measured and steamed. Follow us to get the alert at 7 PM.", { listingId: ids.denim }, 20);
    const p2 = await post(buyer2, "Picked up this cutwork kurta from Hem & Haw last week. The measurements were exact and it arrived in two days.", { image: postImage("blouse") }, 6);
    const p3 = await post(shopper, "Any tailors in Pune who can take in a slip dress at the waist? Asking before the drop.", {}, 2);
    await db.query(
      `INSERT INTO post_likes (post_id, user_id) VALUES ($1, $2), ($1, $3), ($4, $2), ($5, $6)`,
      [p1, shopper, buyer2, p2, p3, sundayOwner],
    );
    await db.query(
      `INSERT INTO post_comments (post_id, author_id, body, created_at) VALUES
       ($1, $2, 'Setting a reminder now.', now() - interval '19 hours'),
       ($3, $4, 'Hem House in Koregaon Park does waist alterations in two days.', now() - interval '1 hour')`,
      [p1, shopper, p3, hemOwner],
    );

    // Clothes donations: two stores accept them; one offer of each status a store sees first.
    await db.query(`UPDATE stores SET accepts_donations = true WHERE id = ANY($1::uuid[])`, [[sunday, loop]]);
    await db.query(
      `INSERT INTO donations (donor_id, store_id, items, item_count, method, pickup_address, preferred_date, status, store_note, received_at, created_at)
       VALUES
       ($1, $2, 'Three cotton kurtas (M) and a linen shirt, all washed', 4, 'dropoff', NULL, NULL, 'pending', NULL, NULL, now() - interval '3 hours'),
       ($3, $2, 'Two pairs of jeans (30, 32) and a denim jacket', 3, 'pickup', 'Flat 4, Sea View, Bandra West', current_date + 3, 'accepted', 'We will call before coming.', NULL, now() - interval '2 days'),
       ($1, $4, 'Five old sarees for reworking', 5, 'dropoff', NULL, NULL, 'received', 'Thank you, these will become wrap dresses.', now() - interval '6 days', now() - interval '9 days')`,
      [shopper, sunday, buyer2, loop],
    );

    const tailor = await user(db, "hemhouse@thryft.example", "provider", "Hem House", "Pune");
    const tailor2 = await user(db, "stitchery@thryft.example", "provider", "Bandra Stitchery", "Mumbai");
    await db.query(
      `INSERT INTO service_providers (user_id, name, city, service_type, services, contact) VALUES
       ($1, 'Hem House', 'Pune', 'Alterations / Upcycling', '{Alterations,Upcycling,"Denim repair"}', 'wa.me/919890000010'),
       ($2, 'Bandra Stitchery', 'Mumbai', 'Alterations', '{Hemming,"Take in / let out","Zip replacement"}', 'wa.me/919820000011')`,
      [tailor, tailor2],
    );
  });
  console.log("Seeded. Sign in with any of these (password: thryft-demo):");
  console.log("  admin@thryft.example · sunday@thryft.example · hemandhaw@thryft.example");
  console.log("  loop@thryft.example · shopper@thryft.example · hemhouse@thryft.example");
}

main()
  .catch((e) => {
    console.error("Seed failed:", e);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
