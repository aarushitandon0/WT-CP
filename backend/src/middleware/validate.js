const { badRequest } = require("../utils/errors");

// validate({ body, query, params }) with zod schemas. Parsed values land in
// req.valid so handlers never read unvalidated input.
function validate(schemas) {
  return (req, _res, next) => {
    req.valid = req.valid || {};
    for (const part of ["params", "query", "body"]) {
      if (!schemas[part]) continue;
      const result = schemas[part].safeParse(req[part] ?? {});
      if (!result.success) {
        return next(
          badRequest(
            "Some fields need attention.",
            result.error.issues.map((i) => ({
              field: i.path.join(".") || part,
              message: i.message,
            })),
          ),
        );
      }
      req.valid[part] = result.data;
    }
    next();
  };
}

module.exports = { validate };
