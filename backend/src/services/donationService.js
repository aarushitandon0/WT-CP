// Clothes donations: a person offers clothes to a store that accepts them.
//   pending --accept--> accepted --received--> received
//   pending --decline--> declined
//   pending | accepted --donor cancels--> cancelled
const config = require("../config");
const { pool, withTransaction } = require("../db/pool");
const donations = require("../data/donations");
const stores = require("../data/stores");
const users = require("../data/users");
const notify = require("./notificationService");
const { conflict, forbidden, notFound } = require("../utils/errors");

// The store's owner id is internal; the API never returns it.
const view = ({ store: { ownerId, ...store }, ...d }) => ({ ...d, store });

async function ownStore(user) {
  const store = await stores.findByOwner(pool, user.id);
  if (!store) throw forbidden("This account does not have a store.");
  return store;
}

function tell(person, title, body, path) {
  if (!person) return;
  notify.notifyPeopleInBackground(
    [person],
    { title, body, dropId: "donation", path },
    { subject: title, text: `${body}\n\n${config.appUrl}/${path.replace(/^\.\//, "")}` },
  );
}

const donorOf = (d) => ({ id: d.donor.id, email: d.donor.email });

async function create(user, input) {
  const store = await stores.findByKey(pool, input.store);
  if (!store) throw notFound("Store");
  if (!store.acceptsDonations) throw conflict("This store is not accepting donations right now.");
  const mine = await stores.findByOwner(pool, user.id);
  if (mine?.id === store.id) throw forbidden("You cannot donate to your own store.");
  const donation = await donations.create(pool, {
    donorId: user.id,
    storeId: store.id,
    items: input.items,
    itemCount: input.itemCount,
    method: input.method,
    // An address is only kept when it is needed.
    pickupAddress: input.method === "pickup" ? input.pickupAddress : null,
    preferredDate: input.preferredDate,
  });
  tell(
    await users.findById(pool, donation.store.ownerId),
    "New donation offer",
    `${donation.donor.name} wants to donate ${donation.itemCount} ` +
      `${donation.itemCount === 1 ? "piece" : "pieces"} (${donation.method === "pickup" ? "pickup" : "drop-off"}).`,
    "./#/storefront",
  );
  return view(donation);
}

async function mine(user) {
  return (await donations.listForDonor(pool, user.id)).map(view);
}

async function inbox(user, status) {
  const store = await ownStore(user);
  return (await donations.listForStore(pool, store.id, status)).map(view);
}

// Locks the donation, checks who may act and from which states.
async function transition(user, id, { allowed, by, to, note }) {
  return withTransaction(async (db) => {
    const d = await donations.findById(db, id, { forUpdate: true });
    if (!d) throw notFound("Donation");
    const isDonor = d.donor.id === user.id;
    const isStore = d.store.ownerId === user.id || user.role === "admin";
    if (by === "donor" ? !isDonor : !isStore) {
      // Strangers learn nothing about the donation.
      if (!isDonor && !isStore) throw notFound("Donation");
      throw forbidden(
        by === "donor" ? "Only the donor can do this." : "Only the receiving store can do this.",
      );
    }
    if (!allowed.includes(d.status))
      throw conflict(`This donation is ${d.status}; it cannot be changed that way.`);
    return donations.setStatus(db, id, to, note);
  });
}

async function cancel(user, id) {
  const d = await transition(user, id, { by: "donor", allowed: ["pending", "accepted"], to: "cancelled" });
  tell(
    await users.findById(pool, d.store.ownerId),
    "Donation cancelled",
    `${d.donor.name} cancelled their donation of ${d.itemCount} ${d.itemCount === 1 ? "piece" : "pieces"}.`,
    "./#/storefront",
  );
  return view(d);
}

async function respond(user, id, { decision, note }) {
  const to = decision === "accept" ? "accepted" : "declined";
  const d = await transition(user, id, { by: "store", allowed: ["pending"], to, note });
  tell(
    donorOf(d),
    decision === "accept" ? `${d.store.name} accepted your donation` : `${d.store.name} declined your donation`,
    (decision === "accept"
      ? d.method === "pickup"
        ? "They will arrange the pickup with you."
        : "You can drop the clothes off at the store."
      : "Thank you for offering.") + (note ? ` Note from the store: ${note}` : ""),
    "./#/donate",
  );
  return view(d);
}

async function markReceived(user, id) {
  const d = await transition(user, id, { by: "store", allowed: ["accepted"], to: "received" });
  tell(
    donorOf(d),
    `${d.store.name} received your donation`,
    `Thank you! ${d.itemCount} ${d.itemCount === 1 ? "piece is" : "pieces are"} getting a second life.`,
    "./#/donate",
  );
  return view(d);
}

module.exports = { create, mine, inbox, cancel, respond, markReceived };
