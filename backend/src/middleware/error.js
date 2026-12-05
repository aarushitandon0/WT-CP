const multer = require("multer");
const { AppError } = require("../utils/errors");

function notFoundHandler(req, _res, next) {
  next(new AppError(404, "not_found", `No route for ${req.method} ${req.path}.`));
}

// Maps known failures to JSON. Unknown errors become a generic 500.
function errorHandler(err, req, res, _next) {
  let error = err;
  if (err instanceof multer.MulterError)
    error = new AppError(
      err.code === "LIMIT_FILE_SIZE" ? 413 : 400,
      "upload_error",
      err.code === "LIMIT_FILE_SIZE" ? "Image is too large." : err.message,
    );
  else if (err.type === "entity.parse.failed")
    error = new AppError(400, "bad_json", "Request body is not valid JSON.");
  else if (err.type === "entity.too.large")
    error = new AppError(413, "too_large", "Request body is too large.");
  else if (err.code === "23505")
    error = new AppError(409, "conflict", "That record already exists.");
  else if (err.code === "23503")
    error = new AppError(409, "conflict", "A related record is missing or still in use.");
  else if (err.code === "23514" || err.code === "22P02")
    error = new AppError(400, "bad_request", "A value is not allowed.");

  if (!(error instanceof AppError)) {
    if (process.env.NODE_ENV !== "test") console.error(err);
    error = new AppError(500, "server_error", "Something went wrong on our side.");
  }
  res.status(error.status).json({
    error: { code: error.code, message: error.message, ...(error.details && { details: error.details }) },
  });
}

module.exports = { notFoundHandler, errorHandler };
