const { Router } = require("express");
const postsSvc = require("../services/postService");
const { validate } = require("../middleware/validate");
const { authenticate, optionalAuth } = require("../middleware/auth");
const { uploadImage, deleteUpload } = require("../middleware/upload");
const s = require("../validation/schemas");

const router = Router();

// Public feed; signed-in viewers also see which posts they liked.
router.get("/", optionalAuth, validate({ query: s.postList }), async (req, res) => {
  res.json(await postsSvc.feed(req.user, req.valid.query));
});

router.get("/:id", optionalAuth, validate({ params: s.idParam }), async (req, res) => {
  res.json(await postsSvc.get(req.valid.params.id, req.user));
});

// JSON, or multipart with an optional "image" file.
router.post(
  "/",
  authenticate,
  uploadImage,
  (req, _res, next) =>
    // A photo that fails validation must not be left on disk.
    validate({ body: s.postCreate })(req, _res, (err) => {
      if (err) deleteUpload(req.file?.filename);
      next(err);
    }),
  async (req, res) => {
    res.status(201).json(await postsSvc.create(req.user, req.valid.body, req.file));
  },
);

router.delete("/:id", authenticate, validate({ params: s.idParam }), async (req, res) => {
  await postsSvc.remove(req.user, req.valid.params.id);
  res.status(204).end();
});

router.put("/:id/like", authenticate, validate({ params: s.idParam }), async (req, res) => {
  res.json(await postsSvc.like(req.user, req.valid.params.id));
});

router.delete("/:id/like", authenticate, validate({ params: s.idParam }), async (req, res) => {
  res.json(await postsSvc.unlike(req.user, req.valid.params.id));
});

router.get("/:id/comments", validate({ params: s.idParam, query: s.pageOnly }), async (req, res) => {
  res.json(await postsSvc.comments(req.valid.params.id, req.valid.query));
});

router.post(
  "/:id/comments",
  authenticate,
  validate({ params: s.idParam, body: s.commentCreate }),
  async (req, res) => {
    res.status(201).json(await postsSvc.addComment(req.user, req.valid.params.id, req.valid.body));
  },
);

router.delete(
  "/:id/comments/:commentId",
  authenticate,
  validate({ params: s.commentParams }),
  async (req, res) => {
    await postsSvc.removeComment(req.user, req.valid.params.id, req.valid.params.commentId);
    res.status(204).end();
  },
);

module.exports = router;
