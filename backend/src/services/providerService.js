const { pool } = require("../db/pool");
const providers = require("../data/providers");
const { notFound } = require("../utils/errors");

const list = (filters) => providers.list(pool, filters);

async function get(id) {
  const provider = await providers.findById(pool, id);
  if (!provider) throw notFound("Studio");
  return provider;
}

async function mine(user) {
  const provider = await providers.findByUser(pool, user.id);
  if (!provider) throw notFound("Studio profile");
  return provider;
}

const save = (user, profile) => providers.upsert(pool, user.id, profile);

module.exports = { list, get, mine, save };
