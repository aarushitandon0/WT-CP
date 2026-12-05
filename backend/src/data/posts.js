const UPLOAD_PATH = "/uploads/";

// Shown next to every post and comment: name and role, never the email.
const author = (r) => ({
  id: r.author_id,
  name: r.author_store_name || r.author_name,
  role: r.author_role,
  storeSlug: r.author_store_slug || null,
});

const toPost = (r) =>
  r && {
    id: r.id,
    body: r.body,
    image: r.image_filename ? UPLOAD_PATH + r.image_filename : null,
    imageFilename: r.image_filename,
    author: author(r),
    listing: r.tagged_listing_id
      ? {
          id: r.tagged_listing_id,
          title: r.listing_title,
          price: r.listing_price,
          status: r.listing_status,
          image: r.listing_image ? UPLOAD_PATH + r.listing_image : null,
          store: r.listing_store,
        }
      : null,
    likes: Number(r.like_count),
    comments: Number(r.comment_count),
    likedByMe: Boolean(r.liked_by_me),
    createdAt: r.created_at,
  };

const toComment = (r) =>
  r && { id: r.id, postId: r.post_id, body: r.body, author: author(r), createdAt: r.created_at };

// $1 is the viewer's id (or NULL) so the feed can show "liked by me".
// A tagged piece that is (back) in draft is not exposed through the post.
const SELECT = `
  SELECT p.*,
    u.display_name AS author_name, u.role AS author_role,
    st.name AS author_store_name, st.slug AS author_store_slug,
    l.id AS tagged_listing_id, l.title AS listing_title, l.price AS listing_price,
    l.status AS listing_status, l.image_filename AS listing_image, ls.name AS listing_store,
    (SELECT count(*) FROM post_likes pl WHERE pl.post_id = p.id) AS like_count,
    (SELECT count(*) FROM post_comments pc WHERE pc.post_id = p.id) AS comment_count,
    EXISTS (SELECT 1 FROM post_likes pl WHERE pl.post_id = p.id AND pl.user_id = $1) AS liked_by_me
  FROM posts p
  JOIN users u ON u.id = p.author_id
  LEFT JOIN stores st ON st.owner_id = u.id
  LEFT JOIN listings l ON l.id = p.listing_id AND l.status <> 'draft'
  LEFT JOIN stores ls ON ls.id = l.store_id`;

async function create(db, { authorId, body, imageFilename, listingId }) {
  const { rows } = await db.query(
    `INSERT INTO posts (author_id, body, image_filename, listing_id)
     VALUES ($1, $2, $3, $4) RETURNING id`,
    [authorId, body, imageFilename || null, listingId || null],
  );
  return rows[0].id;
}

async function findById(db, id, viewerId = null) {
  const { rows } = await db.query(`${SELECT} WHERE p.id = $2`, [viewerId, id]);
  return toPost(rows[0]) || null;
}

async function list(db, { viewerId = null, authorId, limit, offset }) {
  const { rows } = await db.query(
    `${SELECT}
     WHERE ($2::uuid IS NULL OR p.author_id = $2)
     ORDER BY p.created_at DESC, p.id DESC LIMIT $3 OFFSET $4`,
    [viewerId, authorId || null, limit, offset],
  );
  return rows.map(toPost);
}

async function remove(db, id) {
  const { rows } = await db.query(`DELETE FROM posts WHERE id = $1 RETURNING image_filename`, [id]);
  return rows[0] || null;
}

async function like(db, postId, userId) {
  await db.query(
    `INSERT INTO post_likes (post_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
    [postId, userId],
  );
}

async function unlike(db, postId, userId) {
  await db.query(`DELETE FROM post_likes WHERE post_id = $1 AND user_id = $2`, [postId, userId]);
}

const COMMENT_SELECT = `
  SELECT c.*, u.display_name AS author_name, u.role AS author_role,
         st.name AS author_store_name, st.slug AS author_store_slug
  FROM post_comments c
  JOIN users u ON u.id = c.author_id
  LEFT JOIN stores st ON st.owner_id = u.id`;

async function comments(db, postId, { limit, offset }) {
  const { rows } = await db.query(
    `${COMMENT_SELECT} WHERE c.post_id = $1 ORDER BY c.created_at, c.id LIMIT $2 OFFSET $3`,
    [postId, limit, offset],
  );
  return rows.map(toComment);
}

async function addComment(db, { postId, authorId, body }) {
  const { rows } = await db.query(
    `INSERT INTO post_comments (post_id, author_id, body) VALUES ($1, $2, $3) RETURNING id`,
    [postId, authorId, body],
  );
  return findComment(db, rows[0].id);
}

async function findComment(db, id) {
  const { rows } = await db.query(`${COMMENT_SELECT} WHERE c.id = $1`, [id]);
  return toComment(rows[0]) || null;
}

async function removeComment(db, id) {
  await db.query(`DELETE FROM post_comments WHERE id = $1`, [id]);
}

module.exports = {
  create, findById, list, remove, like, unlike, comments, addComment, findComment, removeComment,
};
