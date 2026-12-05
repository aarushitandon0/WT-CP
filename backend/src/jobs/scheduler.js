const config = require("../config");
const { pool } = require("../db/pool");
const drops = require("../services/dropService");
const reservations = require("../data/reservations");
const tokens = require("../data/tokens");

let running = false;

// One tick: publish due drops (and notify followers), expire lapsed holds,
// and clean up long-expired refresh tokens.
async function tick() {
  if (running) return;
  running = true;
  try {
    const { published, notified } = await drops.publishDueDrops();
    for (const n of notified)
      console.log(
        `[scheduler] drop ${n.dropId}: ${n.followers} followers, ${n.pushed} push, ${n.emailed} email, ${n.failed} failed`,
      );
    if (published.length) console.log(`[scheduler] published ${published.length} drop(s)`);
    await reservations.expireStale(pool);
    await tokens.deleteExpired(pool);
  } catch (error) {
    console.error("[scheduler] tick failed:", error.message);
  } finally {
    running = false;
  }
}

function start() {
  tick();
  const timer = setInterval(tick, config.schedulerIntervalMs);
  timer.unref();
  return () => clearInterval(timer);
}

module.exports = { start, tick };
