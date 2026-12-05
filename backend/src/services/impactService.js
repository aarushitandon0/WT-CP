// Sustainability tracker: every sold piece is a garment kept out of landfill.
const { pool } = require("../db/pool");
const donations = require("../data/donations");
const { GARMENT_WEIGHT_KG, DEFAULT_GARMENT_KG, WATER_LITRES_PER_KG } = require("../constants");

function estimate(rows) {
  let items = 0;
  let kg = 0;
  for (const r of rows) {
    const n = Number(r.count);
    items += n;
    kg += n * (GARMENT_WEIGHT_KG[r.category] ?? DEFAULT_GARMENT_KG);
  }
  return {
    itemsGivenSecondLife: items,
    kgWasteDiverted: Math.round(kg * 10) / 10,
    litresWaterSaved: Math.round(kg * WATER_LITRES_PER_KG),
  };
}

async function soldByCategory(storeId = null, city = null) {
  const { rows } = await pool.query(
    `SELECT category, count(*) FROM listings
     WHERE status = 'sold' AND ($1::uuid IS NULL OR store_id = $1) AND ($2::text IS NULL OR city = $2)
     GROUP BY category`,
    [storeId, city],
  );
  return rows;
}

async function platform() {
  const [all, cities] = await Promise.all([
    soldByCategory(),
    pool.query(`SELECT DISTINCT city FROM listings WHERE status = 'sold'`),
  ]);
  const byCity = {};
  for (const { city } of cities.rows) byCity[city] = estimate(await soldByCategory(null, city));
  const { rows } = await pool.query(
    `SELECT (SELECT count(*) FROM stores) AS stores,
            (SELECT count(*) FROM listings WHERE status IN ('live', 'scheduled')) AS on_rails`,
  );
  return {
    ...estimate(all),
    // Donated pieces have no category, so they are counted, not weighed.
    piecesDonated: await donations.receivedCount(pool),
    byCity,
    stores: Number(rows[0].stores),
    piecesOnTheRails: Number(rows[0].on_rails),
    method: "Estimated from sold pieces using an average garment weight per category.",
  };
}

const forStore = async (storeId) => ({
  ...estimate(await soldByCategory(storeId)),
  piecesDonated: await donations.receivedCount(pool, storeId),
});

module.exports = { platform, forStore, estimate };
