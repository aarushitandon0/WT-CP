import React, { useState } from "react";
import { Field, Link, Picture, Select } from "./ui";
import { dateLabel } from "./data";
import { api, useResource } from "./api";

const STATUS = {
  pending: "Waiting for the store",
  accepted: "Accepted",
  declined: "Declined",
  received: "Received, thank you",
  cancelled: "Cancelled",
};

// Today's date in India, as YYYY-MM-DD (the earliest preferred date).
const todayIST = () =>
  new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);

// "20 Dec 2026" for a YYYY-MM-DD date, without any time-zone shift.
function dayLabel(ymd) {
  if (!ymd) return "";
  const [y, m, d] = ymd.split("-").map(Number);
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

const pieces = (n) => n + (n === 1 ? " piece" : " pieces");
const how = (d) =>
  d.method === "pickup" ? "Pickup" : "Drop-off at the store";

// Clothes donations: give wearable clothes you no longer use to a store that
// will resell or rework them.
export function Donate({ profile }) {
  const [city, setCity] = useState(""),
    [method, setMethod] = useState("dropoff"),
    [store, setStore] = useState(""),
    [status, setStatus] = useState(""),
    [busy, setBusy] = useState(false);
  const stores = useResource(
    "/api/stores?acceptsDonations=true&limit=100" + (city ? "&city=" + city : ""),
  );
  const mine = useResource(profile ? "/api/me/donations" : null);
  async function submit(e) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = Object.fromEntries(new FormData(form));
    setBusy(true);
    setStatus("");
    try {
      const d = await api("/api/donations", {
        method: "POST",
        body: {
          store: f.store,
          itemCount: Number(f.itemCount),
          items: f.items.trim(),
          method,
          ...(method === "pickup" && { pickupAddress: f.pickupAddress.trim() }),
          ...(f.preferredDate && { preferredDate: f.preferredDate }),
        },
      });
      form.reset();
      setStore("");
      setMethod("dropoff");
      setStatus(
        "Offer sent to " + d.store.name + ". You will be told when they reply.",
      );
      mine.reload();
    } catch (error) {
      setStatus(error.message);
    } finally {
      setBusy(false);
    }
  }
  async function cancel(id) {
    if (!window.confirm("Cancel this donation?")) return;
    try {
      await api("/api/donations/" + id + "/cancel", { method: "POST" });
    } catch (error) {
      setStatus(error.message);
    }
    mine.reload();
  }
  const list = stores.data || [];
  // A store account cannot donate to itself (the API refuses it too).
  const choices = list.filter(
    (s) => !(profile?.role === "Store" && s.name === profile.handle),
  );
  return (
    <main className="donate">
      <h1>
        Donate <em>clothes.</em>
      </h1>
      <p>
        Give wearable clothes a second life. Choose a store that accepts
        donations, tell them what you have, and drop it off or ask for a
        pickup. The store confirms before you hand anything over.
      </p>
      <div className="tabs">
        <Select
          label="All cities"
          options={["Mumbai", "Pune"]}
          value={city}
          onChange={setCity}
        />
      </div>
      <div className="panel">
        {list.map((s) => (
          <div className="reservation" key={s.id}>
            <Link to={"store/" + encodeURIComponent(s.name)}>
              <strong>{s.name}</strong>
            </Link>
            <span>
              {s.city}
              {s.kind === "upcycler" ? " · Upcycler" : ""}
              {s.verified ? " · Verified" : ""}
            </span>
          </div>
        ))}
        {stores.loading && !stores.data && <p role="status">Loading stores…</p>}
        {stores.error && <p role="alert">{stores.error}</p>}
        {stores.data && !list.length && (
          <p>No stores {city ? "in " + city + " " : ""}are accepting donations right now.</p>
        )}
      </div>

      {!profile ? (
        <p role="status">
          <Link to="signin">Sign in</Link> to offer a donation.
        </p>
      ) : (
        choices.length > 0 && (
          <form className="panel narrow" onSubmit={submit}>
            <h2>Offer a donation</h2>
            <Field label="Store">
              <select
                name="store"
                required
                value={store}
                onChange={(e) => setStore(e.target.value)}
              >
                <option value="" disabled>
                  Choose a store
                </option>
                {choices.map((s) => (
                  <option key={s.id} value={s.slug}>
                    {s.name} · {s.city}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Number of pieces">
              <input
                name="itemCount"
                type="number"
                min="1"
                max="100"
                step="1"
                required
                defaultValue="1"
              />
            </Field>
            <Field label="What are you donating?">
              <textarea
                name="items"
                required
                maxLength="500"
                rows="3"
                placeholder="e.g. Two cotton kurtas (M), one denim jacket (L), all washed"
              />
            </Field>
            <fieldset className="roles">
              <legend>Hand-over</legend>
              {[
                ["dropoff", "I will drop it off"],
                ["pickup", "Please pick it up"],
              ].map(([v, label]) => (
                <label key={v}>
                  <input
                    type="radio"
                    name="method"
                    checked={method === v}
                    onChange={() => setMethod(v)}
                  />{" "}
                  {label}
                </label>
              ))}
            </fieldset>
            {method === "pickup" && (
              <Field label="Pickup address">
                <textarea
                  name="pickupAddress"
                  required
                  maxLength="300"
                  rows="2"
                />
              </Field>
            )}
            <Field label="Preferred date (optional)">
              <input name="preferredDate" type="date" min={todayIST()} />
            </Field>
            <small>
              Your name and email are shared with the store so they can
              arrange the hand-over
              {method === "pickup" ? ", along with your pickup address" : ""}.
            </small>
            <p>
              <button disabled={busy}>Send offer</button>
            </p>
          </form>
        )
      )}
      {status && <p role="status">{status}</p>}

      {profile && (
        <>
          <h2>My donations</h2>
          <div className="panel">
            {(mine.data || []).map((d) => (
              <div className="reservation" key={d.id}>
                <strong>
                  {d.store.name} · {pieces(d.itemCount)}
                </strong>
                <span>
                  {d.items}
                  <br />
                  <small>
                    {how(d)}
                    {d.preferredDate ? " · " + dayLabel(d.preferredDate) : ""}
                    {" · offered " + dateLabel(d.createdAt)}
                  </small>
                  {d.storeNote && (
                    <>
                      <br />
                      <small>Note from the store: {d.storeNote}</small>
                    </>
                  )}
                </span>
                <span>{STATUS[d.status]}</span>
                {(d.status === "pending" || d.status === "accepted") && (
                  <button className="outline" onClick={() => cancel(d.id)}>
                    Cancel
                  </button>
                )}
              </div>
            ))}
            {mine.loading && !mine.data && <p role="status">Loading…</p>}
            {mine.error && <p role="alert">{mine.error}</p>}
            {mine.data && !mine.data.length && "Donations you offer will appear here."}
          </div>
        </>
      )}
      <Picture name="sewing" alt="Sewing tools beside folded denim" />
    </main>
  );
}

// Store side: offers made to this store.
export function DonationInbox() {
  const [filter, setFilter] = useState("pending"),
    [status, setStatus] = useState("");
  const list = useResource(
    "/api/stores/me/donations" + (filter ? "?status=" + filter : ""),
  );
  async function act(d, path, body) {
    setStatus("");
    try {
      await api("/api/donations/" + d.id + path, { method: "POST", body });
    } catch (error) {
      setStatus(error.message);
    }
    list.reload();
  }
  function respond(d, decision) {
    const note = window.prompt(
      decision === "accept"
        ? "Optional note for the donor (e.g. drop-off hours or pickup plan):"
        : "Optional note for the donor:",
      "",
    );
    if (note === null) return; // dialog cancelled
    act(d, "/respond", { decision, ...(note.trim() && { note: note.trim() }) });
  }
  const rows = list.data || [];
  return (
    <section className="donationInbox">
      <h2>Donation offers</h2>
      <div className="tabs">
        {[
          ["pending", "New"],
          ["accepted", "Accepted"],
          ["received", "Received"],
          ["", "All"],
        ].map(([k, label]) => (
          <button
            key={label}
            className={filter === k ? "" : "outline"}
            aria-pressed={filter === k}
            onClick={() => setFilter(k)}
          >
            {label}
          </button>
        ))}
      </div>
      {status && <p role="alert">{status}</p>}
      <div className="panel">
        {rows.map((d) => (
          <div className="reservation" key={d.id}>
            <strong>
              {d.donor.name} · {pieces(d.itemCount)}
            </strong>
            <span>
              {d.items}
              <br />
              <small>
                {how(d)}
                {d.pickupAddress ? ": " + d.pickupAddress : ""}
                {d.preferredDate ? " · " + dayLabel(d.preferredDate) : ""}
                {" · "}
                <a href={"mailto:" + d.donor.email}>{d.donor.email}</a>
              </small>
            </span>
            <span>{STATUS[d.status]}</span>
            {d.status === "pending" && (
              <span className="closetActions">
                <button onClick={() => respond(d, "accept")}>Accept</button>
                <button className="outline" onClick={() => respond(d, "decline")}>
                  Decline
                </button>
              </span>
            )}
            {d.status === "accepted" && (
              <button onClick={() => act(d, "/received")}>Mark received</button>
            )}
          </div>
        ))}
        {list.loading && !list.data && <p role="status">Loading…</p>}
        {list.error && <p role="alert">{list.error}</p>}
        {list.data && !rows.length && "No donation offers here."}
      </div>
    </section>
  );
}
