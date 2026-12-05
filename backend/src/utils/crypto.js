const crypto = require("crypto");
const config = require("../config");

const sha256 = (value) => crypto.createHash("sha256").update(value).digest("hex");
const randomToken = (bytes = 48) => crypto.randomBytes(bytes).toString("base64url");

function key() {
  const k = Buffer.from(config.tokenKey, "hex");
  if (k.length !== 32) throw new Error("TOKEN_ENCRYPTION_KEY must be 64 hex characters");
  return k;
}

// AES-256-GCM. Output: iv.tag.ciphertext, each base64url.
function encrypt(plain) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((b) => b.toString("base64url")).join(".");
}

function decrypt(sealed) {
  const [iv, tag, data] = sealed.split(".").map((p) => Buffer.from(p, "base64url"));
  const decipher = crypto.createDecipheriv("aes-256-gcm", key(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}

module.exports = { sha256, randomToken, encrypt, decrypt };
