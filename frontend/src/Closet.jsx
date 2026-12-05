import React, { useState } from "react";
import { Grid, Link, Notify, Picture } from "./ui";
import { money, dateLabel } from "./data";
import { api, listing, media, useResource } from "./api";
import { SignInNote } from "./Studio";

const TABS = ["Reservations", "Saved", "Following", "Alerts"];

// Shopper workspace: holds, wishlist, followed stores and saved searches.
export function Closet({ profile, following, toggle, now }) {
  const isShopper = profile?.role === "Shopper";
  const on = (path) => (isShopper ? path : null);
  const [tab, setTab] = useState("Reservations"),
    [status, setStatus] = useState("");
  const holds = useResource(on("/api/me/reservations")),
    saved = useResource(on("/api/me/saved"), (rows) => rows.map(listing)),
    stores = useResource(on("/api/me/follows")),
    alerts = useResource(on("/api/me/alerts"));
  const current = {
    Reservations: holds,
    Saved: saved,
    Following: stores,
    Alerts: alerts,
  }[tab];
  async function run(path, options, reload) {
    setStatus("");
    try {
      await api(path, options);
    } catch (error) {
      setStatus(error.message);
    }
    reload();
  }
  return (
    <main>
      <h1>
        <i>
          My <em>closet</em>
        </i>
      </h1>
      {!isShopper && (
        <SignInNote role="shopper" what="see your holds and saved pieces" />
      )}
      <div className="tabs">
        {TABS.map((t) => (
          <button
            key={t}
            className={tab === t ? "" : "outline"}
            aria-pressed={tab === t}
            onClick={() => {
              setTab(t);
              setStatus("");
            }}
          >
            {t}
          </button>
        ))}
        <hr />
        <Link to="browse">Browse pieces ↗</Link>
      </div>
      {status && <p role="alert">{status}</p>}
      {isShopper && current.loading && !current.data ? (
        <p role="status">Loading…</p>
      ) : current.error ? (
        <p role="alert">{current.error}</p>
      ) : tab === "Reservations" ? (
        <Reservations
          rows={holds.data || []}
          now={now}
          cancel={(id) =>
            run(
              "/api/reservations/" + id + "/cancel",
              { method: "POST" },
              holds.reload,
            )
          }
          review={(id, body) =>
            run(
              "/api/reservations/" + id + "/review",
              { method: "POST", body },
              holds.reload,
            )
          }
        />
      ) : tab === "Saved" ? (
        saved.data?.length ? (
          <Grid items={saved.data} />
        ) : (
          <Empty text="Pieces you save will appear here." />
        )
      ) : tab === "Following" ? (
        <div className="panel">
          {(stores.data || []).length
            ? stores.data.map((s) => (
                <div className="reservation" key={s.id}>
                  <Link to={"store/" + encodeURIComponent(s.name)}>
                    <strong>{s.name}</strong>
                  </Link>
                  <span>
                    {s.city}
                    {s.verified ? " · ✓ Verified" : ""}
                  </span>
                  <Notify
                    following={following}
                    toggle={async (name) => {
                      await toggle(name);
                      stores.reload();
                    }}
                    store={s.name}
                  />
                </div>
              ))
            : "Follow a store to hear about its next drop."}
        </div>
      ) : (
        <div className="panel">
          {(alerts.data || []).length
            ? alerts.data.map((a) => (
                <div className="reservation" key={a.id}>
                  <strong>{describe(a.criteria)}</strong>
                  <span>Since {dateLabel(a.createdAt)}</span>
                  <button
                    className="outline"
                    onClick={() =>
                      run(
                        "/api/me/alerts/" + a.id,
                        { method: "DELETE" },
                        alerts.reload,
                      )
                    }
                  >
                    Remove
                  </button>
                </div>
              ))
            : "Saved-search alerts will appear here."}
        </div>
      )}
    </main>
  );
}

function Reservations({ rows, now, cancel, review }) {
  if (!rows.length)
    return <Empty text="Reserve a piece and your hold will appear here." />;
  return (
    <div className="panel">
      {rows.map((h) => {
        const p = h.listing || {};
        const active = h.status === "active" && Date.parse(h.expiresAt) > now;
        const contact = h.contact || {};
        return (
          <div className="reservation closetHold" key={h.id}>
            <img src={media(p.image)} alt="" />
            <div>
              <Link to={"item/" + h.listingId}>
                <strong>{p.title}</strong>
              </Link>
              <small>
                {p.store} · {p.city}
              </small>
            </div>
            <span>{p.price ? money(p.price) : "—"}</span>
            <span>
              {active
                ? "Held until " + dateLabel(h.expiresAt)
                : h.status === "completed"
                  ? "Completed"
                  : h.status === "cancelled"
                    ? "Cancelled"
                    : "Expired"}
            </span>
            {active && (
              <span className="closetActions">
                {contact.whatsapp && (
                  <a href={contact.whatsapp} target="_blank" rel="noreferrer">
                    WhatsApp ↗
                  </a>
                )}
                {contact.instagram && (
                  <a href={contact.instagram} target="_blank" rel="noreferrer">
                    Instagram ↗
                  </a>
                )}
                <button className="outline" onClick={() => cancel(h.id)}>
                  Cancel hold
                </button>
              </span>
            )}
            {h.status === "completed" &&
              (h.rating ? (
                <span title={h.review || ""}>
                  Your review: {"★".repeat(h.rating)}
                </span>
              ) : (
                <ReviewForm onSubmit={(body) => review(h.id, body)} />
              ))}
          </div>
        );
      })}
    </div>
  );
}

// Verified-purchase review, only offered once the store completed the sale.
function ReviewForm({ onSubmit }) {
  const [rating, setRating] = useState(5);
  return (
    <form
      className="closetActions"
      onSubmit={(e) => {
        e.preventDefault();
        const text = new FormData(e.currentTarget).get("review").trim();
        onSubmit({ rating, ...(text && { review: text }) });
      }}
    >
      <select
        aria-label="Rating"
        value={rating}
        onChange={(e) => setRating(Number(e.target.value))}
      >
        {[5, 4, 3, 2, 1].map((n) => (
          <option key={n} value={n}>
            {"★".repeat(n)}
          </option>
        ))}
      </select>
      <input name="review" maxLength="600" placeholder="How was it?" />
      <button>Review</button>
    </form>
  );
}

function Empty({ text }) {
  return (
    <div className="panel closetEmpty">
      <Picture name="drawing" />
      <p>{text}</p>
      <Link to="browse" className="button">
        Start browsing
      </Link>
    </div>
  );
}

function describe(c = {}) {
  const parts = [
    c.q && "“" + c.q + "”",
    c.category,
    c.size && "Size " + c.size,
    c.city,
    c.maxPrice && "Under " + money(c.maxPrice),
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : "All new pieces";
}
