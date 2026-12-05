// Community feed: posts, likes and comments.
const { pool } = require("../db/pool");
const posts = require("../data/posts");
const listings = require("../data/listings");
const { deleteUpload } = require("../middleware/upload");
const { badRequest, forbidden, notFound } = require("../utils/errors");

// Authors manage their own content; admins moderate everything.
const canModerate = (user, authorId) => user.role === "admin" || user.id === authorId;

function feed(viewer, { author, limit, offset }) {
  return posts.list(pool, { viewerId: viewer?.id || null, authorId: author, limit, offset });
}

async function get(id, viewer) {
  const post = await posts.findById(pool, id, viewer?.id || null);
  if (!post) throw notFound("Post");
  return post;
}

async function create(user, { body, listingId }, file) {
  try {
    if (listingId) {
      const listing = await listings.findById(pool, listingId);
      if (!listing || listing.status === "draft")
        throw badRequest("That piece is not on Thryft.", [
          { field: "listingId", message: "That piece is not on Thryft." },
        ]);
    }
    const id = await posts.create(pool, {
      authorId: user.id,
      body,
      imageFilename: file?.filename,
      listingId,
    });
    return posts.findById(pool, id, user.id);
  } catch (error) {
    // Nothing was saved, so the uploaded photo is not needed.
    deleteUpload(file?.filename);
    throw error;
  }
}

async function remove(user, id) {
  const post = await get(id, user);
  if (!canModerate(user, post.author.id)) throw forbidden("You can only delete your own posts.");
  const removed = await posts.remove(pool, id);
  deleteUpload(removed?.image_filename);
}

async function like(user, id) {
  await get(id, user);
  await posts.like(pool, id, user.id);
  return get(id, user);
}

async function unlike(user, id) {
  await get(id, user);
  await posts.unlike(pool, id, user.id);
  return get(id, user);
}

async function comments(id, page) {
  await get(id);
  return posts.comments(pool, id, page);
}

async function addComment(user, id, { body }) {
  await get(id, user);
  return posts.addComment(pool, { postId: id, authorId: user.id, body });
}

// The comment's author, the post's author or an admin may remove a comment.
async function removeComment(user, postId, commentId) {
  const post = await get(postId, user);
  const comment = await posts.findComment(pool, commentId);
  if (!comment || comment.postId !== postId) throw notFound("Comment");
  if (!canModerate(user, comment.author.id) && user.id !== post.author.id)
    throw forbidden("You can only delete your own comments.");
  await posts.removeComment(pool, commentId);
}

module.exports = { feed, get, create, remove, like, unlike, comments, addComment, removeComment };
