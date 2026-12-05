const fs = require("fs");
const crypto = require("crypto");
const multer = require("multer");
const config = require("../config");
const { badRequest } = require("../utils/errors");

const EXT = { "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp" };

fs.mkdirSync(config.uploads.dir, { recursive: true });

// Files are stored with random names; the LISTING row keeps only the filename.
const storage = multer.diskStorage({
  destination: config.uploads.dir,
  filename: (_req, file, cb) => cb(null, crypto.randomUUID() + EXT[file.mimetype]),
});

const multerImage = multer({
  storage,
  limits: { fileSize: config.uploads.maxBytes, files: 1 },
  fileFilter: (_req, file, cb) =>
    EXT[file.mimetype]
      ? cb(null, true)
      : cb(badRequest("Upload a JPEG, PNG or WebP image.")),
}).single("image");

// The browser-supplied MIME type can lie, so check the file's magic bytes too.
function looksLikeImage(buf) {
  if (buf.length < 12) return false;
  const jpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  const png = buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const webp = buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP";
  return jpeg || png || webp;
}

function uploadImage(req, res, next) {
  multerImage(req, res, (err) => {
    if (err) return next(err);
    if (!req.file) return next();
    const fd = fs.openSync(req.file.path, "r");
    const head = Buffer.alloc(12);
    fs.readSync(fd, head, 0, 12, 0);
    fs.closeSync(fd);
    if (!looksLikeImage(head)) {
      fs.unlink(req.file.path, () => {});
      return next(badRequest("That file is not a valid image."));
    }
    next();
  });
}

function deleteUpload(filename) {
  if (!filename || filename.includes("/") || filename.includes("\\")) return;
  fs.unlink(`${config.uploads.dir}/${filename}`, () => {});
}

module.exports = { uploadImage, deleteUpload, looksLikeImage, EXT };
