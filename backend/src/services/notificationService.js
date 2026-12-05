const nodemailer = require("nodemailer");
const config = require("../config");
const { pool } = require("../db/pool");
const follows = require("../data/follows");
const push = require("../data/push");

const pushEnabled = () => Boolean(config.vapid.publicKey && config.vapid.privateKey);

function defaultPushSender() {
  if (!pushEnabled()) return null;
  // web-push v4 is an ES module, so it is loaded on first use.
  let ready;
  return async (subscription, payload) => {
    ready ||= import("web-push").then((m) => {
      const webpush = m.default || m;
      webpush.setVapidDetails(config.vapid.subject, config.vapid.publicKey, config.vapid.privateKey);
      return webpush;
    });
    const webpush = await ready;
    return webpush.sendNotification(subscription, payload, { TTL: 60 * 60 * 6, urgency: "high" });
  };
}

function defaultMailer() {
  // Without SMTP settings, messages are rendered to JSON and logged instead of sent.
  const transport = config.mail.host
    ? nodemailer.createTransport({
        host: config.mail.host,
        port: config.mail.port,
        secure: config.mail.port === 465,
        auth: config.mail.user ? { user: config.mail.user, pass: config.mail.pass } : undefined,
      })
    : nodemailer.createTransport({ jsonTransport: true });
  return async (message) => {
    const info = await transport.sendMail({ from: config.mail.from, ...message });
    if (!config.mail.host && !config.isTest) {
      console.log(`[mail] (not sent, no SMTP configured) to=${message.to} subject="${message.subject}"`);
      // In development the links are printed, so email verification and
      // password reset can be tried without SMTP. Never in production, where
      // a logged reset link would let anyone with log access take an account.
      if (!config.isProd)
        for (const link of (message.text || "").match(/https?:\/\/\S+/g) || [])
          console.log(`[mail]   link: ${link}`);
    }
    return info;
  };
}

let sendPush;
let sendMail;
function transports() {
  if (sendPush === undefined) sendPush = defaultPushSender();
  if (sendMail === undefined) sendMail = defaultMailer();
  return { sendPush, sendMail };
}

// Tests swap in fakes; pass null for push to simulate "push not configured".
function setTransports({ push: p, mail: m }) {
  if (p !== undefined) sendPush = p;
  if (m !== undefined) sendMail = m;
}

function dropMessage(drop) {
  const count = drop.items.length;
  const link = `${config.appUrl}/#/drops`;
  return {
    push: {
      title: `${drop.store} just dropped`,
      body: `${drop.name} · ${count} ${count === 1 ? "piece is" : "pieces are"} live now.`,
      dropId: drop.id,
    },
    email: {
      subject: `${drop.store} just dropped: ${drop.name}`,
      text: `${drop.store} (${drop.city}) released ${count} new ${count === 1 ? "piece" : "pieces"}.\n\nSee the drop: ${link}\n\nYou get this email because you follow ${drop.store} on Thryft.`,
      html: `<p><strong>${escapeHtml(drop.store)}</strong> (${escapeHtml(drop.city)}) released ${count} new ${count === 1 ? "piece" : "pieces"}.</p><p><a href="${link}">See the drop</a></p><p style="color:#777">You get this email because you follow ${escapeHtml(drop.store)} on Thryft.</p>`,
    },
  };
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

// Push first; anyone whose push could not be delivered gets an email instead.
async function deliver(recipients, pushMessage, emailMessage) {
  const { sendPush: pushFn, sendMail: mailFn } = transports();
  const summary = { recipients: recipients.length, pushed: 0, emailed: 0, failed: 0 };
  if (!recipients.length) return summary;
  const payload = JSON.stringify(pushMessage);
  const subs = pushFn ? await push.listForUsers(pool, recipients.map((r) => r.id)) : [];

  await Promise.all(
    recipients.map(async (person) => {
      let delivered = false;
      for (const sub of subs.filter((s) => s.userId === person.id)) {
        try {
          await pushFn({ endpoint: sub.endpoint, keys: sub.keys }, payload);
          delivered = true;
        } catch (error) {
          // 404/410: the browser dropped this subscription; forget it.
          if (error.statusCode === 404 || error.statusCode === 410)
            await push.removeByEndpoint(pool, sub.endpoint);
        }
      }
      if (delivered) return void summary.pushed++;
      try {
        await mailFn({ to: person.email, ...emailMessage });
        summary.emailed++;
      } catch (error) {
        summary.failed++;
        if (!config.isTest) console.error("[mail] failed:", error.message);
      }
    }),
  );
  return summary;
}

async function notifyDropFollowers(drop) {
  const followers = await follows.followersOf(pool, drop.storeId);
  const message = dropMessage(drop);
  const { recipients, ...rest } = await deliver(followers, message.push, message.email);
  return { followers: recipients, ...rest };
}

// Saved-search alerts: one message per user, listing every new match.
async function notifyAlertMatches(listingIds) {
  const matches = await follows.alertMatches(pool, listingIds);
  const byUser = new Map();
  for (const m of matches) {
    const entry = byUser.get(m.userId) || { id: m.userId, email: m.email, listings: new Map() };
    entry.listings.set(m.listing.id, m.listing);
    byUser.set(m.userId, entry);
  }
  const totals = { users: byUser.size, pushed: 0, emailed: 0, failed: 0 };
  for (const user of byUser.values()) {
    const found = [...user.listings.values()];
    const first = found[0];
    const more = found.length > 1 ? ` and ${found.length - 1} more` : "";
    const link = `${config.appUrl}/#/item/${first.id}`;
    const lines = found.map((l) => `• ${l.title} · ₹${l.price} · size ${l.size} · ${l.store}, ${l.city}`);
    const r = await deliver(
      [user],
      { title: "A match for your Thryft alert", body: `${first.title} (₹${first.price})${more}`, dropId: "alert-" + first.id, path: "./#/item/" + first.id },
      {
        subject: `New match: ${first.title}${more}`,
        text: ["Pieces matching your saved search just went live:", "", ...lines, "", link].join("\n"),
        html: `<p>Pieces matching your saved search just went live:</p><ul>${found
          .map((l) => `<li>${escapeHtml(l.title)} · ₹${l.price} · size ${escapeHtml(l.size)} · ${escapeHtml(l.store)}, ${escapeHtml(l.city)}</li>`)
          .join("")}</ul><p><a href="${link}">Open on Thryft</a></p>`,
      },
    );
    totals.pushed += r.pushed;
    totals.emailed += r.emailed;
    totals.failed += r.failed;
  }
  return totals;
}

// Alerts must never break the request that made a listing go live.
function notifyAlertMatchesInBackground(listingIds) {
  return notifyAlertMatches(listingIds).catch((error) => {
    if (!config.isTest) console.error("[alerts] failed:", error.message);
  });
}

// One-off message to specific people ({ id, email }), e.g. donation updates.
// Push first, email fallback; never breaks the request that triggered it.
function notifyPeopleInBackground(people, pushMessage, emailMessage) {
  return deliver(people.filter((p) => p?.id && p.email), pushMessage, emailMessage).catch((error) => {
    if (!config.isTest) console.error("[notify] failed:", error.message);
  });
}

// One transactional email (address verification, password reset). Errors
// reach the caller, which decides whether they matter.
async function sendEmail(message) {
  return transports().sendMail(message);
}

module.exports = {
  sendEmail, escapeHtml,
  notifyDropFollowers, notifyAlertMatches, notifyAlertMatchesInBackground, notifyPeopleInBackground,
  setTransports, pushEnabled, dropMessage,
};
