const config = require("../config");
const { pool } = require("../db/pool");
const drops = require("../services/dropService");
const reservations = require("../data/reservations");
const tokens = require("../data/tokens");
const emailTokens = require("../data/emailTokens");
const instagram = require("../services/instagramService");

let running = false;

// One tick: publish due drops (and notify followers), expire lapsed holds,
// clean up long-expired tokens, and start Instagram maintenance when due.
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
    await emailTokens.deleteExpired(pool);
    // Token refresh and scheduled imports run in the background, at most
    // hourly, so a slow Instagram never delays publishing a drop.
    instagram.maintainIfDue();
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
