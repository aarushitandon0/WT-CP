const { SIZES, CONDITIONS } = require("../constants");

// Sellers caption posts like:
//   Vintage Denim Jacket
//   Size: M | Price: ₹2,950 | Condition: Gently used
//   Material: Denim · Category: Jackets · Measurements: Chest 40 in
// Lines or "|" / "·" separated "Key: value" pairs, in any order. The first
// line without a key becomes the title.
const KEYS = {
  title: "title",
  name: "title",
  size: "size",
  price: "price",
  mrp: "price",
  condition: "condition",
  material: "material",
  fabric: "material",
  category: "category",
  type: "category",
  measurements: "measurements",
  measurement: "measurements",
  bust: "measurements",
  chest: "measurements",
};

function matchFrom(list, value) {
  const v = value.trim().toLowerCase();
  return list.find((item) => item.toLowerCase() === v) || null;
}

function parsePrice(value) {
  const digits = String(value).replace(/[^0-9.]/g, "");
  const n = Math.round(Number(digits));
  return Number.isFinite(n) && n > 0 ? n : null;
}

function parseCaption(caption = "") {
  const result = {};
  const loose = [];
  const parts = String(caption)
    .split(/\r?\n|\||·/)
    .map((p) => p.trim())
    .filter(Boolean);

  for (const part of parts) {
    const m = part.match(/^([a-z ]{2,20})\s*[:\-–]\s*(.+)$/i);
    const field = m && KEYS[m[1].trim().toLowerCase()];
    if (!field) {
      loose.push(part);
      continue;
    }
    const value = m[2].trim();
    if (field === "measurements" && !/^measurements?$/i.test(m[1].trim())) {
      result.measurements = `${m[1].trim()} ${value}`;
    } else if (field === "price") result.price = parsePrice(value);
    else if (field === "size") result.size = matchFrom(SIZES, value) || (/one\s*size|free/i.test(value) ? "One Size" : null);
    else if (field === "condition") result.condition = matchFrom(CONDITIONS, value);
    else result[field] = value.slice(0, 120);
  }

  if (!result.title) {
    const first = loose.find((l) => !l.startsWith("#") && /[a-z]/i.test(l));
    if (first) result.title = first.replace(/#\S+/g, "").trim().slice(0, 120);
  }
  if (!result.price) {
    const priced = String(caption).match(/(?:₹|rs\.?|inr)\s*([\d,]+)/i);
    if (priced) result.price = parsePrice(priced[1]);
  }
  for (const k of Object.keys(result)) if (result[k] == null || result[k] === "") delete result[k];
  return result;
}

module.exports = { parseCaption, parsePrice };
