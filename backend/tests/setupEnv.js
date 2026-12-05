process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "test-secret";
process.env.UPLOAD_DIR = require("path").join(__dirname, ".uploads");
// A test Instagram app, so the OAuth and signed-callback paths can run.
process.env.INSTAGRAM_APP_ID = "test-app-id";
process.env.INSTAGRAM_APP_SECRET = "test-app-secret";
process.env.APP_URL = "http://localhost:5173";
