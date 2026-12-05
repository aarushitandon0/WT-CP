import React, { useEffect, useState } from "react";
import { Card, Grid, Link, Notify, Picture, Select, go } from "./ui";
import { dateLabel, money } from "./data";
import { api, drop, listing, useResource } from "./api";

// "Sat, 7 PM IST" for the homepage strip.
function shortLabel(iso) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Kolkata",
      weekday: "short",
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    })
      .formatToParts(new Date(iso))
      .map((p) => [p.type, p.value]),
  );
  return (
    parts.weekday +
    ", " +
    parts.hour +
    (parts.minute === "00" ? "" : ":" + parts.minute) +
    " " +
    String(parts.dayPeriod || "").toUpperCase() +
    " IST"
  );
}
const dropWhen = (d) =>
  d.publishedAt
    ? "Live now · " + dateLabel(d.publishedAt)
    : dateLabel(d.scheduledAt);

export function Catalogue({ home, initial = "", following, toggle, profile }) {
  const [query, setQuery] = useState(initial),
    [filters, setFilters] = useState({}),
    [alertMsg, setAlertMsg] = useState("");
  function update(key, value) {
    setFilters((prev) => ({ ...prev, [key]: value }));
  }
  const facets = useResource("/api/listings/facets").data;
  const choices = {
    City: ["Pune", "Mumbai"],
    Size: ["XS", "S", "M", "L", "XL", "One Size"],
    Category: facets?.categories || [],
    Condition: facets?.conditions || [],
    Price: ["Under ₹2,000", "₹2,000 and above"],
  };
  // Search and filters run on the server (full-text search + indexed filters).
  const params = new URLSearchParams({ limit: "100" });
  const words = (home ? "" : initial).trim();
  if (words) params.set("q", words);
  ["City", "Size", "Category", "Condition"].forEach(
    (k) => filters[k] && params.set(k.toLowerCase(), filters[k]),
  );
  if (filters.Price === "Under ₹2,000") params.set("maxPrice", "1999");
  if (filters.Price === "₹2,000 and above") params.set("minPrice", "2000");
  const results = useResource("/api/listings?" + params, (r) =>
      r.items.map(listing),
    ),
    visible = results.data || [];
  const next = useResource(
    home ? "/api/drops?upcoming=true&limit=20" : null,
    (rows) => rows.find((d) => !d.publishedAt) || null,
  ).data;
  const featured = useResource(
    home ? null : "/api/stores?verified=true&limit=1",
    (rows) => rows[0] || null,
  ).data;
  const impact = useResource(home ? "/api/impact" : null).data;
  const active = Object.values(filters).some(Boolean);
  // Saved-search alert: "tell me when a size M denim jacket under ₹X lands".
  async function saveAlert() {
    if (!profile) {
      go("signin");
      return;
    }
    const body = Object.fromEntries(
      [
        ["q", words],
        ["city", filters.City],
        ["size", filters.Size],
        ["category", filters.Category],
        ["condition", filters.Condition],
        ["maxPrice", filters.Price === "Under ₹2,000" ? 1999 : undefined],
        ["minPrice", filters.Price === "₹2,000 and above" ? 2000 : undefined],
      ].filter(([, v]) => v),
    );
    try {
      await api("/api/me/alerts", { method: "POST", body });
      setAlertMsg("Alert saved. We will tell you when a match goes live.");
    } catch (error) {
      setAlertMsg(error.message);
    }
  }
  return (
    <>
      <section className={"hero " + (home ? "landing" : "searchHero")}>
        <Picture name={home ? "hero" : "browse"} className="heroArt" />
        <div className="heroCopy">
          <div className="eyebrow">Independent thrift · Pune &amp; Mumbai</div>
          <h1>
            {home ? (
              <>
                Every thrift store,
                <br />
                <em>one search.</em>
              </>
            ) : (
              <>
                Browse <em>the rails</em>
              </>
            )}
          </h1>
          <p>
            Find one-of-a-kind pieces from independent stores in Pune and
            Mumbai.
          </p>
          <form
            className="search"
            onSubmit={(e) => {
              e.preventDefault();
              go("browse?q=" + encodeURIComponent(query.trim()));
            }}
          >
            <input
              aria-label="Search listings"
              placeholder="Try ‘denim jacket’"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <button>Search</button>
          </form>
        </div>
      </section>
      {home && (
        <div className="strip">
          <b>✷</b>
          <i>Next drop</i>
          <span>—</span>
          <Link to="drops">
            {next ? next.store + " · " + next.city : "No drops scheduled yet"}
          </Link>
          {next && (
            <>
              <span>—</span> {shortLabel(next.scheduledAt)}{" "}
              <Notify {...{ following, toggle }} store={next.store} />
            </>
          )}
        </div>
      )}
      <section className="rail">
        <div className="toolbar">
          {home && (
            <h2>
              Fresh on the rails
              <Picture name="flourish" />
            </h2>
          )}
          {Object.entries(choices)
            .filter(([k]) => !home || k !== "Condition")
            .map(([key, options]) => (
              <Select
                key={key}
                label={key}
                options={options}
                value={filters[key] || ""}
                onChange={(v) => update(key, v)}
              />
            ))}
          {home && (
            <Link to="browse" className="more">
              View all ↗
            </Link>
          )}
          {active && (
            <button className="outline" onClick={() => setFilters({})}>
              Reset
            </button>
          )}
          {!home && (active || words) && (
            <button className="outline" onClick={saveAlert}>
              ♢ Alert me to new matches
            </button>
          )}
        </div>
        {alertMsg && <p role="status">{alertMsg}</p>}
        {visible.length ? (
          <Grid items={home && !active ? visible.slice(0, 4) : visible} />
        ) : results.loading ? (
          <p role="status">Loading pieces…</p>
        ) : results.error ? (
          <p role="alert">{results.error}</p>
        ) : (
          <p>
            No pieces match this search.{" "}
            <Link to="browse" onClick={() => setFilters({})}>
              Clear search
            </Link>
          </p>
        )}
      </section>
      {home ? (
        <>
          <section className="steps">
            <h1>
              Three steps, <em>no DMs.</em>
            </h1>
            <div>
              {[
                [
                  "list",
                  "List a piece",
                  "Add photos, measurements, condition and price.",
                ],
                [
                  "search",
                  "Search the rails",
                  "Filter by city, size and budget across stores.",
                ],
                [
                  "claim",
                  "Claim your find",
                  "Reserve a piece before someone else does.",
                ],
              ].map(([id, title, copy]) => (
                <article key={id}>
                  <Picture name={"step-" + id} />
                  <h2>{title}</h2>
                  <p>{copy}</p>
                </article>
              ))}
            </div>
            <Link className="button" to="browse">
              Browse the rails ↗
            </Link>
          </section>
          {impact && (
            <section className="impact">
              <h2>
                Second lives, <em>so far.</em>
              </h2>
              <dl className="panel">
                {[
                  ["Pieces given a second life", impact.itemsGivenSecondLife],
                  ["kg kept out of landfill", impact.kgWasteDiverted],
                  [
                    "litres of water saved",
                    Number(impact.litresWaterSaved).toLocaleString("en-IN"),
                  ],
                  ["Pieces donated", impact.piecesDonated ?? 0],
                  ["Pieces on the rails", impact.piecesOnTheRails],
                  ["Independent stores", impact.stores],
                ].map(([k, v]) => (
                  <div key={k}>
                    <dd>{v}</dd>
                    <dt>{k}</dt>
                  </div>
                ))}
              </dl>
              <small>{impact.method}</small>
            </section>
          )}
          <section className="feature">
            <div>
              <h2>
                Drops you actually <em>find out about.</em>
              </h2>
              <p>Follow a store to hear when new pieces land.</p>
              <Link to="drops" className="button">
                Explore drops ↗
              </Link>
            </div>
            <Picture
              name="drawing"
              alt="A girl sketching outfits beside her cat"
            />
          </section>
        </>
      ) : (
        featured && (
          <div className="spot">
            <Picture name="arch" />
            <h2>
              {featured.name} · {featured.city}
            </h2>
            <span>
              ✓ Verified
              {featured.stats?.rating ? "　★ " + featured.stats.rating : ""}
            </span>
            <Link
              to={"store/" + encodeURIComponent(featured.name)}
              className="button"
            >
              View store
            </Link>
          </div>
        )
      )}
    </>
  );
}
export function Drops({ following, toggle }) {
  const [tab, setTab] = useState("Upcoming"),
    [city, setCity] = useState("");
  const result = useResource(
    "/api/drops?upcoming=true&limit=50" +
      (city ? "&city=" + encodeURIComponent(city) : ""),
    (rows) => rows.map(drop),
  );
  const matches = (result.data || []).filter(
    (d) =>
      (!city || city === d.city) &&
      (tab === "Upcoming" || following.includes(d.store)),
  );
  return (
    <main>
      <h1>
        <i>
          Upcoming <em>drops</em>
        </i>
      </h1>
      <div className="tabs">
        {["Upcoming", "Following"].map((t) => (
          <button
            key={t}
            className={tab === t ? "" : "outline"}
            onClick={() => setTab(t)}
          >
            {t}
          </button>
        ))}
        <hr />
        <Select
          label="All cities"
          options={["Mumbai", "Pune"]}
          value={city}
          onChange={setCity}
        />
      </div>
      {matches.map((d) => (
        <section key={d.id}>
          <div className="drop panel">
            <Picture name="poster" alt="Translucent screenprinted garments" />
            <div>
              <p>{dropWhen(d)}</p>
              <h1>{d.name}</h1>
              <i>{d.city}</i>
              <p>
                {d.description || d.items.length + " pieces in this release."}
              </p>
              <Notify {...{ following, toggle }} store={d.store} />{" "}
              <Link
                className="outline button"
                to={"store/" + encodeURIComponent(d.store)}
              >
                View store ↗
              </Link>
            </div>
          </div>
          <h2>Inside this drop</h2>
          <Grid items={d.listings} />
        </section>
      ))}
      {result.loading && !result.data ? (
        <p role="status">Loading drops…</p>
      ) : result.error ? (
        <p role="alert">{result.error}</p>
      ) : (
        !matches.length && <p>No upcoming drops match this view.</p>
      )}
    </main>
  );
}
function StoreBadges({ s }) {
  const st = s.stats || {};
  return (
    <span>
      {s.city}
      {s.kind === "upcycler" ? " · Upcycler" : ""}
      {s.verified ? " · ✓ Verified" : ""}
      {st.rating ? " · ★ " + st.rating + " (" + st.reviews + ")" : ""}
      {st.completedSales ? " · " + st.completedSales + " sold" : ""}
    </span>
  );
}
export function Store({ name, following, toggle }) {
  const key = name ? encodeURIComponent(name) : "";
  const [kind, setKind] = useState(""),
    [city, setCity] = useState("");
  const directory = useResource(
    name
      ? null
      : "/api/stores?limit=100" +
          (kind ? "&kind=" + kind : "") +
          (city ? "&city=" + city : ""),
  );
  const store = useResource(name ? "/api/stores/" + key : null);
  const pieces = useResource(
    name ? "/api/stores/" + key + "/listings?limit=100" : null,
    (r) => r.items.map(listing),
  );
  const reviews = useResource(
    name ? "/api/stores/" + key + "/reviews?limit=20" : null,
  );
  if (!name)
    return (
      <main>
        <h1>
          Independent <em>stores.</em>
        </h1>
        <div className="tabs">
          {[
            ["", "All"],
            ["thrift", "Thrift stores"],
            ["upcycler", "Upcyclers"],
          ].map(([k, label]) => (
            <button
              key={label}
              className={kind === k ? "" : "outline"}
              aria-pressed={kind === k}
              onClick={() => setKind(k)}
            >
              {label}
            </button>
          ))}
          <hr />
          <Select
            label="All cities"
            options={["Mumbai", "Pune"]}
            value={city}
            onChange={setCity}
          />
        </div>
        {(directory.data || []).map((s) => (
          <div key={s.id} className="spot">
            <Picture name="arch" />
            <h2>{s.name}</h2>
            <StoreBadges s={s} />
            <Link className="button" to={"store/" + encodeURIComponent(s.name)}>
              View store ↗
            </Link>
          </div>
        ))}
        {directory.loading && !directory.data && (
          <p role="status">Loading stores…</p>
        )}
        {directory.data && !directory.data.length && (
          <p>No stores match this view yet.</p>
        )}
        {directory.error && <p role="alert">{directory.error}</p>}
      </main>
    );
  if (store.error)
    return (
      <main>
        <h1>{name}</h1>
        <p role="alert">{store.error}</p>
        <Link to="stores">Back to stores</Link>
      </main>
    );
  const s = store.data;
  const title = s?.name || name;
  const st = s?.stats || {};
  return (
    <main>
      <Link to="stores">← All stores</Link>
      <h1>{title}</h1>
      {s && <StoreBadges s={s} />}
      {s?.description && <p>{s.description}</p>}
      <Notify {...{ following, toggle }} store={title} />
      {s && (
        <dl className="panel">
          {[
            [
              "Price range",
              st.minPrice != null
                ? money(st.minPrice) + " – " + money(st.maxPrice)
                : "—",
            ],
            ["Sizes", st.sizes?.length ? st.sizes.join(", ") : "—"],
            ["Followers", st.followers ?? 0],
            ["Shipping", s.shippingPolicy || "Ask the store"],
            ["Customisation", s.offersCustomization ? "Available" : "—"],
            s.instagramHandle && [
              "Instagram",
              <a
                href={"https://instagram.com/" + s.instagramHandle}
                target="_blank"
                rel="noreferrer"
              >
                @{s.instagramHandle} ↗
              </a>,
            ],
          ]
            .filter(Boolean)
            .map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
        </dl>
      )}
      <h2>On the rail</h2>
      <Grid items={pieces.data || []} />
      {pieces.loading && !pieces.data && <p role="status">Loading pieces…</p>}
      {pieces.data && !pieces.data.length && (
        <p>No pieces on the rail right now.</p>
      )}
      <h2>Verified-purchase reviews</h2>
      <div className="panel">
        {(reviews.data || []).length
          ? reviews.data.map((r) => (
              <div className="reservation" key={r.id}>
                <strong>{"★".repeat(r.rating) + "☆".repeat(5 - r.rating)}</strong>
                <span>
                  {r.review || "No comment."}
                  <br />
                  <small>
                    {r.buyer} · bought {r.piece} · {dateLabel(r.reviewedAt)}
                  </small>
                </span>
              </div>
            ))
          : "No reviews yet. Reviews come only from completed purchases."}
      </div>
    </main>
  );
}

// Tailor & upcycling directory ("Need this altered?").
export function Tailors() {
  const [city, setCity] = useState(""),
    [type, setType] = useState("");
  const list = useResource(
    "/api/providers?limit=100" +
      (city ? "&city=" + city : "") +
      (type ? "&type=" + encodeURIComponent(type) : ""),
  );
  return (
    <main>
      <h1>
        Tailors &amp; <em>upcyclers.</em>
      </h1>
      <p>Get a thrifted find altered, mended or reworked near you.</p>
      <div className="tabs">
        <Select
          label="All cities"
          options={["Mumbai", "Pune"]}
          value={city}
          onChange={setCity}
        />
        <Select
          label="All services"
          options={["Alterations", "Upcycling", "Alterations / Upcycling"]}
          value={type}
          onChange={setType}
        />
      </div>
      <ProviderList rows={list.data} />
      {list.loading && !list.data && <p role="status">Loading studios…</p>}
      {list.error && <p role="alert">{list.error}</p>}
    </main>
  );
}
function ProviderList({ rows }) {
  if (!rows) return null;
  if (!rows.length) return <p>No studios listed here yet.</p>;
  return (
    <div className="panel">
      {rows.map((p) => (
        <div className="reservation" key={p.id}>
          <strong>{p.name}</strong>
          <span>
            {p.city} · {p.type}
            <br />
            <small>{(p.services || []).join(" · ")}</small>
          </span>
          <span>{p.contact || "—"}</span>
        </div>
      ))}
    </div>
  );
}

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function Detail({ id, profile, now }) {
  const valid = UUID.test(id || "");
  const result = useResource(valid ? "/api/listings/" + id : null, listing),
    item = result.data;
  const [mine, setMine] = useState(null),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false),
    [photo, setPhoto] = useState(null);
  const heldByMe = Boolean(item?.hold?.mine);
  // My own hold on this piece carries the seller's Instagram / WhatsApp links.
  useEffect(() => {
    if (!profile || !heldByMe || mine) return;
    let live = true;
    api("/api/me/reservations")
      .then(
        (rows) =>
          live &&
          setMine(
            rows.find(
              (r) => r.listingId === id && r.status === "active",
            ) || null,
          ),
      )
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [profile, heldByMe, id, mine]);
  if (valid && result.loading && !item)
    return (
      <main>
        <p role="status">Loading piece…</p>
      </main>
    );
  if (!item)
    return (
      <main>
        <h1>Piece unavailable</h1>
        <Link to="browse">Back to browse</Link>
      </main>
    );
  const until = item.hold ? Date.parse(item.hold.expiresAt) : 0;
  const hold = !item.hold
    ? null
    : item.hold.status === "completed"
      ? { status: "Completed" }
      : until > now
        ? { status: "Active", until }
        : null;
  async function reserve() {
    if (!profile) {
      go("signin");
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      setMine(
        await api("/api/listings/" + item.id + "/reservations", {
          method: "POST",
        }),
      );
    } catch (error) {
      setMessage(error.message);
    } finally {
      setBusy(false);
      result.reload();
    }
  }
  async function toggleSave() {
    if (!profile) {
      go("signin");
      return;
    }
    try {
      await api("/api/me/saved/" + item.id, {
        method: item.saved ? "DELETE" : "PUT",
      });
      setMessage(item.saved ? "Removed from your closet." : "Saved to your closet.");
    } catch (error) {
      setMessage(error.message);
    }
    result.reload();
  }
  const contact = (heldByMe && mine?.contact) || {};
  // Cover photo first, then the rest (e.g. every slide of an Instagram carousel).
  const photos = [item.image, ...(item.gallery || [])];
  const shown = photos.includes(photo) ? photo : item.image;
  return (
    <main>
      <Link to="browse">← Back to browse</Link>
      <div className="detail">
        <div className="photos">
          <img src={shown} alt={item.title} />
          {photos.length > 1 && (
            <div className="thumbs" role="group" aria-label="Photos">
              {photos.map((src, i) => (
                <button
                  key={src}
                  type="button"
                  aria-pressed={src === shown}
                  aria-label={"Photo " + (i + 1) + " of " + photos.length}
                  onClick={() => setPhoto(src)}
                >
                  <img src={src} alt="" />
                </button>
              ))}
            </div>
          )}
        </div>
        <div>
          <h1>{item.title}</h1>
          <h2>
            <em>{money(item.price)}</em>
          </h2>
          <Link to={"store/" + encodeURIComponent(item.store)}>
            {item.store} ↗
          </Link>
          <dl>
            {["city", "size", "material", "condition", "measurements"]
              .filter((k) => item[k])
              .map((k) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{item[k]}</dd>
                </div>
              ))}
          </dl>
          {hold ? (
            <div className="panel" role="status">
              {hold.status === "Completed"
                ? "Reservation completed"
                : "Reserved until " + dateLabel(hold.until)}
              {hold.status === "Active" &&
                (contact.whatsapp || contact.instagram) && (
                  <p>
                    {contact.whatsapp && (
                      <a
                        href={contact.whatsapp}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Message on WhatsApp ↗
                      </a>
                    )}{" "}
                    {contact.instagram && (
                      <a
                        href={contact.instagram}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Open Instagram ↗
                      </a>
                    )}
                  </p>
                )}
            </div>
          ) : item.status === "sold" ? (
            <div className="panel" role="status">
              Reservation completed
            </div>
          ) : (
            <button onClick={reserve} disabled={busy}>
              Reserve piece
            </button>
          )}
          {item.status !== "sold" && (
            <button className="outline" onClick={toggleSave}>
              {item.saved ? "♥ Saved" : "♡ Save to closet"}
            </button>
          )}
          {item.status !== "draft" && (
            <Link className="outline button" to={"community?listing=" + item.id}>
              Share to community
            </Link>
          )}
          {message && <p role="status">{message}</p>}
          {heldByMe && <Alterations city={item.city} />}
        </div>
      </div>
    </main>
  );
}
// Shown after a hold: nearby tailors who can alter the piece.
function Alterations({ city }) {
  const nearby = useResource(
    "/api/providers?type=Alterations&limit=3&city=" + encodeURIComponent(city),
  ).data;
  if (!nearby?.length) return null;
  return (
    <section>
      <h2>Need this altered?</h2>
      <ProviderList rows={nearby} />
      <Link to="tailors">All tailors ↗</Link>
    </section>
  );
}
