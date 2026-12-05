const UPLOAD_PATH = "/uploads/";

const toListing = (r) =>
  r && {
    id: r.id,
    title: r.title,
    description: r.description,
    size: r.size,
    price: r.price,
    condition: r.condition,
    category: r.category,
    material: r.material,
    measurements: r.measurements,
    city: r.city,
    image: r.image_filename ? UPLOAD_PATH + r.image_filename : null,
    imageFilename: r.image_filename,
    gallery: (r.gallery || []).map((f) => UPLOAD_PATH + f),
    status: r.status,
    source: r.source,
    storeId: r.store_id,
    store: r.store_name,
    storeSlug: r.store_slug,
    storeVerified: r.store_verified,
    views: r.view_count,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };

const SELECT = `
  SELECT l.*, s.name AS store_name, s.slug AS store_slug, s.verified AS store_verified
  FROM listings l JOIN stores s ON s.id = l.store_id`;

// "denim jack" -> "denim:* & jack:*" so partially typed words still match.
function toPrefixQuery(q) {
  const words = String(q)
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu);
  return words ? words.slice(0, 8).map((w) => w + ":*").join(" & ") : null;
}

async function search(db, f) {
  const where = ["l.status = 'live'"];
  const params = [];
  const add = (sql, value) => {
    params.push(value);
    where.push(sql.replace("?", "$" + params.length));
  };
  const tsq = f.q ? toPrefixQuery(f.q) : null;
  let rank = "";
  if (tsq) {
    params.push(tsq, f.q);
    const t = params.length - 1;
    where.push(
      `(l.search @@ to_tsquery('english', $${t}) OR s.name ILIKE '%' || $${t + 1} || '%')`,
    );
    rank = `ts_rank(l.search, to_tsquery('english', $${t})) DESC,`;
  }
  if (f.city) add("l.city = ?", f.city);
  if (f.category) add("l.category = ?", f.category);
  if (f.size) add("l.size = ?", f.size);
  if (f.condition) add("l.condition = ?", f.condition);
  if (f.minPrice != null) add("l.price >= ?", f.minPrice);
  if (f.maxPrice != null) add("l.price <= ?", f.maxPrice);
  if (f.storeId) add("l.store_id = ?", f.storeId);
  params.push(f.limit, f.offset);
  const { rows } = await db.query(
    `${SELECT.replace("SELECT l.*", "SELECT l.*, count(*) OVER () AS total")}
     WHERE ${where.join(" AND ")}
     ORDER BY ${rank} l.created_at DESC, l.id
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  return { items: rows.map(toListing), total: Number(rows[0]?.total || 0) };
}

// Distinct values that currently have live stock, for building filter menus.
async function facets(db) {
  const { rows } = await db.query(
    `SELECT array_agg(DISTINCT category) AS categories,
            array_agg(DISTINCT condition) AS conditions,
            array_agg(DISTINCT size) AS sizes,
            min(price) AS min_price, max(price) AS max_price
     FROM listings WHERE status = 'live'`,
  );
  const r = rows[0];
  return {
    categories: (r.categories || []).filter(Boolean).sort(),
    conditions: (r.conditions || []).filter(Boolean).sort(),
    sizes: (r.sizes || []).filter(Boolean),
    minPrice: r.min_price,
    maxPrice: r.max_price,
  };
}

async function findById(db, id, { forUpdate = false } = {}) {
  const { rows } = await db.query(
    forUpdate
      ? `${SELECT} WHERE l.id = $1 FOR UPDATE OF l`
      : `${SELECT} WHERE l.id = $1`,
    [id],
  );
  return toListing(rows[0]) || null;
}

async function findManyForStore(db, storeId, ids) {
  const { rows } = await db.query(
    `${SELECT} WHERE l.store_id = $1 AND l.id = ANY($2::uuid[])`,
    [storeId, ids],
  );
  return rows.map(toListing);
}

// Public (non-draft) listings by id, for expanding drops.
async function findPublicByIds(db, ids) {
  if (!ids.length) return [];
  const { rows } = await db.query(
    `${SELECT} WHERE l.id = ANY($1::uuid[]) AND l.status <> 'draft'`,
    [ids],
  );
  return rows.map(toListing);
}

async function listForStore(db, storeId, { status } = {}) {
  const { rows } = await db.query(
    `${SELECT} WHERE l.store_id = $1 AND ($2::text IS NULL OR l.status = $2)
     ORDER BY l.created_at DESC`,
    [storeId, status || null],
  );
  return rows.map(toListing);
}

const FIELDS = {
  title: "title",
  description: "description",
  size: "size",
  price: "price",
  condition: "condition",
  category: "category",
  material: "material",
  measurements: "measurements",
  imageFilename: "image_filename",
  status: "status",
};

async function create(db, storeId, city, data) {
  const { rows } = await db.query(
    `INSERT INTO listings (store_id, city, title, description, size, price, condition,
       category, material, measurements, image_filename, status, source, instagram_media_id, gallery)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
     RETURNING id`,
    [
      storeId,
      city,
      data.title,
      data.description || "",
      data.size ?? null,
      data.price ?? null,
      data.condition ?? null,
      data.category ?? null,
      data.material ?? null,
      data.measurements ?? null,
      data.imageFilename ?? null,
      data.status || "draft",
      data.source || "manual",
      data.instagramMediaId ?? null,
      data.gallery || [],
    ],
  );
  return findById(db, rows[0].id);
}

// Only whitelisted columns can be updated; values are always bound parameters.
async function update(db, id, data) {
  const sets = [];
  const params = [id];
  for (const [key, column] of Object.entries(FIELDS)) {
    if (data[key] === undefined) continue;
    params.push(data[key]);
    sets.push(`${column} = $${params.length}`);
  }
  if (!sets.length) return findById(db, id);
  await db.query(
    `UPDATE listings SET ${sets.join(", ")}, updated_at = now() WHERE id = $1`,
    params,
  );
  return findById(db, id);
}

async function setStatusMany(db, ids, status, { onlyFrom } = {}) {
  await db.query(
    `UPDATE listings SET status = $2, updated_at = now()
     WHERE id = ANY($1::uuid[]) AND ($3::text[] IS NULL OR status = ANY($3::text[]))`,
    [ids, status, onlyFrom || null],
  );
}

async function remove(db, id) {
  const { rows } = await db.query(
    `DELETE FROM listings WHERE id = $1 RETURNING image_filename, gallery, instagram_media_id, store_id`,
    [id],
  );
  return rows[0] || null;
}

async function incrementViews(db, id) {
  await db.query(`UPDATE listings SET view_count = view_count + 1 WHERE id = $1`, [id]);
}

async function existingMediaIds(db, ids) {
  const { rows } = await db.query(
    `SELECT instagram_media_id FROM listings WHERE instagram_media_id = ANY($1::text[])`,
    [ids],
  );
  return new Set(rows.map((r) => r.instagram_media_id));
}

// Instagram data deletion: unpublished imports are removed (their files are
// returned for cleanup); published pieces stay but lose the Instagram media id.
async function removeInstagramImports(db, storeId) {
  const { rows } = await db.query(
    `DELETE FROM listings WHERE store_id = $1 AND source = 'instagram' AND status = 'draft'
     RETURNING image_filename, gallery`,
    [storeId],
  );
  await db.query(
    `UPDATE listings SET instagram_media_id = NULL WHERE store_id = $1 AND instagram_media_id IS NOT NULL`,
    [storeId],
  );
  return rows.flatMap((r) => [r.image_filename, ...(r.gallery || [])]).filter(Boolean);
}

module.exports = {
  removeInstagramImports,
  toListing, toPrefixQuery, search, facets, findById, findManyForStore, findPublicByIds, listForStore,
  create, update, setStatusMany, remove, incrementViews, existingMediaIds,
};
