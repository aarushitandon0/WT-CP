import React, { useEffect, useRef, useState } from "react";
import Papa from "papaparse";
import { Field, Picture, Card, Link, Select, go } from "./ui";
import { art, money, dateLabel } from "./data";
import { api, drop, listing, useResource } from "./api";
import { DonationInbox } from "./Donate";

const blank = {
  title: "Gingham Check Shirt",
  size: "M",
  condition: "Gently used",
  material: "Cotton",
  category: "Shirts",
  measurements: "Chest 40 · Length 27 · Sleeve 24",
  price: 1650,
  image: art("shirt"),
};
const TEXT_FIELDS = [
  "title",
  "size",
  "condition",
  "category",
  "material",
  "measurements",
];
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_IMAGE = 2 * 1024 * 1024;

export function SignInNote({ what, role }) {
  return (
    <p role="status">
      Preview workspace ·{" "}
      <Link to="signin">Sign in with a {role} account</Link> to {what}.
    </p>
  );
}

export function Inventory({ profile }) {
  const isStore = profile?.role === "Store";
  const [form, setForm] = useState(blank),
    [status, setStatus] = useState(""),
    [busy, setBusy] = useState(false);
  const mine = useResource(isStore ? "/api/stores/me" : null),
    all = useResource(isStore ? "/api/stores/me/listings" : null, (rows) =>
      rows.map(listing),
    ),
    drafts = {
      data: (all.data || []).filter((l) => l.status === "draft"),
      reload: all.reload,
    };
  const store = mine.data?.name || profile?.handle || "Sunday Archive";
  function needStore(what) {
    if (isStore) return false;
    setStatus("Sign in with a store account to " + what + ".");
    return true;
  }
  function field(k, v) {
    setForm((prev) => ({ ...prev, [k]: v }));
  }
  async function upload(file) {
    if (!file) return;
    if (!IMAGE_TYPES.includes(file.type) || file.size > MAX_IMAGE) {
      setStatus("Choose a JPEG, PNG or WebP image smaller than 2 MB.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () =>
      setForm((prev) => ({
        ...prev,
        image: reader.result,
        file,
        keepImage: false,
      }));
    reader.onerror = () => setStatus("Image could not be read.");
    reader.readAsDataURL(file);
  }
  function report(result) {
    setStatus(
      [
        result.created.length + " drafts imported",
        ...result.errors.map((e) => "Row " + e.row + ": " + e.message),
      ].join(" · "),
    );
    drafts.reload();
  }
  async function importRows(file) {
    if (!file || needStore("import listings")) return;
    const parsed = Papa.parse(await file.text(), {
      header: true,
      skipEmptyLines: "greedy",
      transformHeader: (h) => h.trim().toLowerCase(),
    });
    if (!parsed.data.length) {
      setStatus("That spreadsheet has no rows.");
      return;
    }
    try {
      report(
        await api("/api/listings/import", {
          method: "POST",
          body: { rows: parsed.data.slice(0, 500) },
        }),
      );
    } catch (error) {
      if (error.body?.errors) report(error.body);
      else setStatus(error.message);
    }
  }
  async function instagram() {
    if (needStore("connect Instagram")) return;
    try {
      const ig = await api("/api/stores/me/instagram");
      // Instagram Login: approve access on instagram.com, then come back to
      // Store settings. A connection Instagram rejected is renewed the same way.
      if (ig.oauthAvailable && (!ig.connected || ig.error)) {
        setStatus("Opening Instagram…");
        const { url } = await api("/api/stores/me/instagram/authorize", {
          method: "POST",
        });
        location.assign(url);
        return;
      }
      // Servers without an Instagram app accept a pasted developer token.
      if (!ig.connected) {
        const handle = window.prompt(
          "Instagram handle (Business or Creator account)",
          mine.data?.instagramHandle || "",
        );
        if (!handle) return;
        const accessToken = window.prompt(
          "Instagram Graph API access token for @" + handle.replace(/^@/, ""),
        );
        if (!accessToken) return;
        await api("/api/stores/me/instagram", {
          method: "POST",
          body: { handle: handle.trim(), accessToken: accessToken.trim() },
        });
        mine.reload();
      }
      setStatus("Importing Instagram posts…");
      const result = await api("/api/stores/me/instagram/sync", {
        method: "POST",
      });
      setStatus(
        result.imported +
          (result.imported === 1 ? " draft" : " drafts") +
          " imported from Instagram" +
          (result.skipped ? " · " + result.skipped + " already imported" : ""),
      );
      drafts.reload();
    } catch (error) {
      setStatus(error.message);
    }
  }
  function edit(d) {
    setStatus(d.status === "draft" ? "Editing draft" : "Editing " + d.status + " listing");
    setForm({
      ...Object.fromEntries(TEXT_FIELDS.map((k) => [k, d[k] ?? ""])),
      price: d.price ?? "",
      image: d.imageFilename ? d.image : blank.image,
      keepImage: Boolean(d.imageFilename),
      draftId: d.id,
    });
  }
  async function remove(l) {
    if (!window.confirm("Delete “" + l.title + "”? This cannot be undone."))
      return;
    try {
      await api("/api/listings/" + l.id, { method: "DELETE" });
      if (form.draftId === l.id) setForm(blank);
      setStatus("Listing deleted.");
    } catch (error) {
      setStatus(error.message);
    }
    all.reload();
  }
  async function save(e) {
    e.preventDefault();
    if (needStore("save listings")) return;
    const asDraft = e.nativeEvent.submitter?.value === "draft";
    setBusy(true);
    setStatus("");
    try {
      const body = new FormData();
      TEXT_FIELDS.forEach((k) => body.append(k, String(form[k] ?? "").trim()));
      body.append("price", String(form.price).trim());
      body.append("status", asDraft ? "draft" : "live");
      let file = form.file;
      // The preview shows a sample photo until one is uploaded; send it too.
      if (!file && !form.keepImage) {
        const blob = await (await fetch(form.image)).blob();
        file = new File([blob], "listing.webp", {
          type: blob.type || "image/webp",
        });
      }
      if (file) body.append("image", file);
      await api(form.draftId ? "/api/listings/" + form.draftId : "/api/listings", {
        method: form.draftId ? "PATCH" : "POST",
        form: body,
      });
      setForm(blank);
      setStatus(asDraft ? "Draft saved." : "Listing saved to the rail.");
      drafts.reload();
    } catch (error) {
      setStatus(error.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main>
      <h1>Inventory</h1>
      {!isStore && <SignInNote role="store" what="save listings" />}
      <div className="inventory">
        <aside>
          <h2>Import listings</h2>
          <button onClick={instagram}>
            ◎ {mine.data?.instagramConnected ? "Import from Instagram" : "Connect Instagram"}
          </button>
          <label className="file outline">
            ↑ Upload spreadsheet
            <input
              type="file"
              accept=".csv,text/csv"
              onChange={(e) => {
                importRows(e.target.files[0]);
                e.target.value = "";
              }}
            />
          </label>
          <small>
            CSV ·{" "}
            <a href="/listings-template.csv" download>
              Download template
            </a>
          </small>
          <p role="status">{status}</p>
          {(drafts.data || []).map((d) => (
            <button className="outline" key={d.id} onClick={() => edit(d)}>
              {d.title} ↗
            </button>
          ))}
          <Picture name="seller" />
        </aside>
        <div>
          <img
            className="inventoryPhoto"
            src={form.image}
            alt="Listing preview"
          />
          <label className="file outline">
            ↑ Upload image
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={(e) => {
                upload(e.target.files[0]);
                e.target.value = "";
              }}
            />
          </label>
        </div>
        <form onSubmit={save}>
          <Field label="Title">
            <input
              required
              value={form.title}
              onChange={(e) => field("title", e.target.value)}
            />
          </Field>
          <div className="pair">
            {[
              ["size", "Size", ["XS", "S", "M", "L", "XL", "One Size"]],
              ["condition", "Condition", ["Gently used", "Like new", "Good"]],
              [
                "material",
                "Material",
                ["Cotton", "Denim", "Silk", "Suede", "Rayon"],
              ],
              [
                "category",
                "Category",
                ["Shirts", "Tops", "Dresses", "Jackets", "Bags"],
              ],
            ].map(([key, label, opts]) => (
              <Field key={key} label={label}>
                <Select
                  label={label}
                  all={false}
                  options={[...new Set([...opts, form[key]])]}
                  value={form[key]}
                  onChange={(v) => field(key, v)}
                />
              </Field>
            ))}
          </div>
          <Field label="Measurements (in)">
            <input
              required
              value={form.measurements}
              onChange={(e) => field("measurements", e.target.value)}
            />
          </Field>
          <div className="pair">
            <Field label="Price (₹)">
              <input
                required
                type="number"
                min="1"
                step="1"
                value={form.price}
                onChange={(e) => field("price", e.target.value)}
              />
            </Field>
            <Field label="Store">
              <input readOnly value={store} />
            </Field>
          </div>
          <div className="actions">
            <button disabled={busy} value="live">
              {form.draftId ? "Save & publish" : "Publish listing"}
            </button>{" "}
            <button className="outline" disabled={busy} value="draft">
              Save as draft
            </button>
            {form.draftId && (
              <button
                type="button"
                className="outline"
                onClick={() => {
                  setForm(blank);
                  setStatus("");
                }}
              >
                New listing
              </button>
            )}
          </div>
        </form>
      </div>
      {isStore && (
        <>
          <h2>Your listings</h2>
          <div className="panel">
            {(all.data || []).length
              ? all.data.map((l) => (
                  <div className="reservation" key={l.id}>
                    <Link to={"item/" + l.id}>
                      <strong>{l.title}</strong>
                    </Link>
                    <span>
                      {l.price ? money(l.price) : "—"} · {l.status}
                    </span>
                    <span className="closetActions">
                      {(l.status === "draft" || l.status === "live") && (
                        <button className="outline" onClick={() => edit(l)}>
                          Edit
                        </button>
                      )}
                      {l.status !== "sold" && (
                        <button className="outline" onClick={() => remove(l)}>
                          Delete
                        </button>
                      )}
                    </span>
                  </div>
                ))
              : all.loading
                ? "Loading…"
                : "No listings yet. Publish your first piece above."}
          </div>
        </>
      )}
      <Link to="planner">Open drop planner ↗</Link>
    </main>
  );
}
export function Planner({ profile, now }) {
  const isStore = profile?.role === "Store";
  const on = (path) => (isStore ? path : null);
  const mine = useResource(on("/api/stores/me")),
    listings = useResource(on("/api/stores/me/listings"), (rows) =>
      rows.map(listing),
    ),
    drops = useResource(on("/api/stores/me/drops"), (rows) => rows.map(drop)),
    insights = useResource(on("/api/stores/me/insights")),
    holds = useResource(on("/api/stores/me/reservations"));
  const store = mine.data?.name || profile?.handle || "Sunday Archive";
  // Pieces that can join a drop: live, or complete drafts held back for it.
  const owned = (listings.data || []).filter(
    (p) => p.status === "live" || p.status === "draft",
  );
  const [selected, setSelected] = useState([]),
    [status, setStatus] = useState(""),
    picked = useRef(false);
  useEffect(() => {
    if (picked.current || !listings.data) return;
    picked.current = true;
    setSelected(owned.slice(0, 2).map((i) => i.id));
  }, [listings.data]);
  async function schedule(e) {
    e.preventDefault();
    const f = new FormData(e.currentTarget),
      now = f.get("publishNow") === "on",
      when = new Date(f.get("date") + "T" + f.get("time") + ":00+05:30");
    if (
      !selected.length ||
      (!now && (!Number.isFinite(+when) || +when <= Date.now()))
    ) {
      setStatus("Choose at least one piece and a future time in IST.");
      return;
    }
    if (!isStore) {
      setStatus("Sign in with a store account to schedule drops.");
      return;
    }
    setStatus("");
    try {
      await api("/api/drops", {
        method: "POST",
        body: {
          name: String(f.get("name")).trim(),
          ...(now
            ? { publishNow: true }
            : { scheduledAt: when.toISOString() }),
          listingIds: selected,
        },
      });
      setSelected([]);
      setStatus(
        now ? "Drop is live. Followers are being notified." : "Drop scheduled.",
      );
      listings.reload();
      drops.reload();
    } catch (error) {
      setStatus(error.message);
    }
  }
  async function cancelDrop(id) {
    if (!window.confirm("Cancel this drop? Its pieces return to your drafts."))
      return;
    try {
      await api("/api/drops/" + id, { method: "DELETE" });
      setStatus("Drop cancelled.");
    } catch (error) {
      setStatus(error.message);
    }
    drops.reload();
    listings.reload();
  }
  async function complete(id) {
    try {
      await api("/api/reservations/" + id + "/complete", { method: "POST" });
    } catch (error) {
      setStatus(error.message);
    }
    holds.reload();
    insights.reload();
    listings.reload();
  }
  const stats = insights.data;
  const reservations = holds.data || [];
  return (
    <main>
      {!isStore && <SignInNote role="store" what="plan drops" />}
      <div className="planner">
        <section>
          <h1>
            Drop <em>planner</em>
          </h1>
          <div className="plan panel">
            <div className="pick">
              {owned.map((p) => (
                <label key={p.id}>
                  <input
                    type="checkbox"
                    checked={selected.includes(p.id)}
                    onChange={() =>
                      setSelected((prev) =>
                        prev.includes(p.id)
                          ? prev.filter((id) => id !== p.id)
                          : [...prev, p.id],
                      )
                    }
                  />
                  <img src={p.image} alt="" />
                  <strong>{p.title}</strong>
                  <b>{p.price ? money(p.price) : "—"}</b>
                  <small>
                    Size {p.size || "—"} · {p.city}
                  </small>
                </label>
              ))}
              {!owned.length && (
                <Link to="inventory">Add your first listing ↗</Link>
              )}
            </div>
            <form onSubmit={schedule}>
              <Field label="Drop name">
                <input
                  key={store}
                  name="name"
                  defaultValue={store}
                  required
                  maxLength="80"
                />
              </Field>
              <Field label="Date">
                <input type="date" name="date" />
              </Field>
              <Field label="Time (IST)">
                <input type="time" name="time" defaultValue="19:00" />
              </Field>
              <label>
                <input type="checkbox" name="publishNow" /> Publish now
                (one-tap announcement)
              </label>
              <button>Schedule drop</button>
              <small role="status">{status}</small>
            </form>
          </div>
        </section>
        <aside>
          <h2>Store insights</h2>
          <dl className="panel">
            {[
              ["Catalogue size", stats?.catalogueSize ?? 0],
              ["Drafts", stats?.drafts ?? 0],
              ["Sold", stats?.sold ?? 0],
              ["Views", stats?.views ?? 0],
              ["Saves", stats?.saves ?? 0],
              ["Subscribers", stats?.subscribers ?? 0],
              ["Active holds", stats?.reservations?.active ?? 0],
              ["Completed reservations", stats?.reservations?.completed ?? 0],
              [
                "Rating",
                stats?.rating
                  ? "★ " + stats.rating + " (" + stats.reviews + ")"
                  : "No reviews yet",
              ],
              [
                "Most-wanted sizes",
                stats?.mostWantedSizes?.length
                  ? stats.mostWantedSizes.map((w) => w.size).join(", ")
                  : "—",
              ],
              [
                "Most-wanted categories",
                stats?.mostWantedCategories?.length
                  ? stats.mostWantedCategories.map((w) => w.category).join(", ")
                  : "—",
              ],
              [
                "Impact",
                stats?.impact
                  ? stats.impact.itemsGivenSecondLife +
                    " pieces · " +
                    stats.impact.kgWasteDiverted +
                    " kg diverted · " +
                    (stats.impact.piecesDonated ?? 0) +
                    " donated"
                  : "—",
              ],
            ].map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        </aside>
      </div>
      <h2>Upcoming</h2>
      {(drops.data || [])
        .filter((d) => !d.publishedAt && Date.parse(d.scheduledAt) > now)
        .map((d) => (
          <div className="upcoming panel" key={d.id}>
            {d.listings.slice(0, 2).map((p) => (
              <img key={p.id} src={p.image} alt="" />
            ))}
            <div>
              <strong>{d.name}</strong>
              <p>{dateLabel(d.scheduledAt)}</p>
            </div>
            <button className="outline" onClick={() => cancelDrop(d.id)}>
              Cancel drop
            </button>
          </div>
        ))}
      <h2>Reservations</h2>
      <div className="panel">
        {reservations.length
          ? reservations.map((h) => {
              const p = h.listing;
              const active =
                h.status === "active" && Date.parse(h.expiresAt) > now;
              return (
                <div className="reservation" key={h.id}>
                  <strong>{p.title}</strong>
                  <span>{money(p.price)}</span>
                  <span>
                    {active
                      ? "Active hold"
                      : h.status === "completed"
                        ? "Completed"
                        : h.status === "cancelled"
                          ? "Cancelled"
                          : "Expired"}
                  </span>
                  {active && (
                    <button onClick={() => complete(h.id)}>
                      Mark completed
                    </button>
                  )}
                </div>
              );
            })
          : "Reservations for your pieces will appear here."}
      </div>
    </main>
  );
}
export function Studio({ profile }) {
  const isProvider = profile?.role === "Service provider";
  const fallback = {
    name: profile?.handle || "Hem House",
    city: profile?.city || "Pune",
    type: "Alterations / Upcycling",
    services: "Alterations\nUpcycling",
    contact: "",
  };
  const saved = useResource(isProvider ? "/api/providers/me" : null);
  const [draft, setDraft] = useState(fallback),
    [msg, setMsg] = useState(""),
    [busy, setBusy] = useState(false),
    loaded = useRef(false);
  useEffect(() => {
    const p = saved.data;
    if (!p || loaded.current) return;
    loaded.current = true;
    setDraft({
      name: p.name,
      city: p.city,
      type: p.type,
      services: p.services?.length ? p.services.join("\n") : fallback.services,
      contact: p.contact || "",
    });
  }, [saved.data]);
  function edit(k, v) {
    setDraft({ ...draft, [k]: v });
    setMsg("");
  }
  async function submit(e) {
    e.preventDefault();
    if (!isProvider) {
      setMsg("Sign in with a service provider account to save your studio.");
      return;
    }
    setBusy(true);
    try {
      await api("/api/providers/me", {
        method: "PUT",
        body: {
          name: draft.name.trim(),
          city: draft.city,
          type: draft.type,
          services: draft.services,
          contact: draft.contact,
        },
      });
      setMsg("Profile saved.");
    } catch (error) {
      setMsg(error.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="studio">
      <form onSubmit={submit}>
        <h1>
          <i>Your studio profile</i>
        </h1>
        {!isProvider && (
          <SignInNote role="service provider" what="save your studio" />
        )}
        <Field label="Studio name">
          <input
            required
            maxLength="64"
            value={draft.name}
            onChange={(e) => edit("name", e.target.value)}
          />
        </Field>
        <div className="pair">
          {[
            ["city", "City", ["Pune", "Mumbai"]],
            [
              "type",
              "Service type",
              ["Alterations / Upcycling", "Alterations", "Upcycling"],
            ],
          ].map(([k, label, opts]) => (
            <Field label={label} key={k}>
              <Select
                all={false}
                label={label}
                value={draft[k]}
                options={opts}
                onChange={(v) => edit(k, v)}
              />
            </Field>
          ))}
        </div>
        <Field label="Offered services">
          <textarea
            required
            rows="3"
            value={draft.services}
            onChange={(e) => edit("services", e.target.value)}
          />
        </Field>
        <p>Location · {draft.city}</p>
        <Picture name="map" alt="Illustrative neighbourhood map" />
        <button disabled={busy}>Save profile</button>{" "}
        <span role="status">{msg}</span>
      </form>
      <section>
        <h2>
          <em>Public preview</em>
        </h2>
        <p>This is how your studio will appear on Thryft.</p>
        <Picture name="sewing" alt="Sewing tools beside folded denim" />
        <h1>{draft.name}</h1>
        <p>⌖ {draft.city}</p>
        <p>
          {draft.services
            .split("\n")
            .filter((s) => s.trim())
            .join(" · ")}
        </p>
      </section>
    </main>
  );
}

// Store owner's public profile: what shoppers see on the storefront and where
// reservations are routed (WhatsApp / Instagram).
export function Storefront({ profile }) {
  const isStore = profile?.role === "Store";
  const mine = useResource(isStore ? "/api/stores/me" : null);
  const [msg, setMsg] = useState(""),
    [busy, setBusy] = useState(false);
  if (!isStore)
    return (
      <main>
        <h1>Store settings</h1>
        <SignInNote role="store" what="edit your storefront" />
      </main>
    );
  const s = mine.data;
  if (!s)
    return (
      <main>
        <h1>Store settings</h1>
        <p role={mine.error ? "alert" : "status"}>
          {mine.error || "Loading…"}
        </p>
      </main>
    );
  async function submit(e) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget));
    setBusy(true);
    setMsg("");
    try {
      await api("/api/stores/me", {
        method: "PATCH",
        body: {
          name: f.name.trim(),
          city: f.city,
          kind: f.kind,
          description: f.description,
          shippingPolicy: f.shippingPolicy,
          whatsapp: f.whatsapp.trim() || undefined,
          instagramHandle: f.instagramHandle.trim() || undefined,
          offersCustomization: f.offersCustomization === "on",
          acceptsDonations: f.acceptsDonations === "on",
        },
      });
      setMsg("Storefront saved.");
      mine.reload();
    } catch (error) {
      setMsg(error.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="studio">
      <form onSubmit={submit} key={s.id + s.createdAt}>
        <h1>
          <i>Store settings</i>
        </h1>
        <Field label="Store name">
          <input name="name" required maxLength="64" defaultValue={s.name} />
        </Field>
        <div className="pair">
          <Field label="City">
            <select name="city" defaultValue={s.city}>
              <option>Pune</option>
              <option>Mumbai</option>
            </select>
          </Field>
          <Field label="Store type">
            <select name="kind" defaultValue={s.kind}>
              <option value="thrift">Thrift store</option>
              <option value="upcycler">Upcycler</option>
            </select>
          </Field>
        </div>
        <Field label="Description">
          <textarea
            name="description"
            maxLength="300"
            defaultValue={s.description}
          />
        </Field>
        <Field label="Shipping policy">
          <textarea
            name="shippingPolicy"
            maxLength="500"
            defaultValue={s.shippingPolicy}
            placeholder="Ships in 3–5 days · ₹80 flat across India"
          />
        </Field>
        <div className="pair">
          <Field label="WhatsApp (with country code)">
            <input
              name="whatsapp"
              defaultValue={s.whatsapp || ""}
              placeholder="+91 98765 43210"
            />
          </Field>
          <Field label="Instagram handle">
            <input
              name="instagramHandle"
              defaultValue={s.instagramHandle || ""}
              placeholder="@yourstore"
            />
          </Field>
        </div>
        <label>
          <input
            type="checkbox"
            name="offersCustomization"
            defaultChecked={s.offersCustomization}
          />{" "}
          We also take customisation / alteration requests
        </label>
        <label>
          <input
            type="checkbox"
            name="acceptsDonations"
            defaultChecked={s.acceptsDonations}
          />{" "}
          We accept clothing donations (listed on the Donate page)
        </label>
        <p>
          <button disabled={busy}>Save storefront</button>{" "}
          <span role="status">{msg}</span>
        </p>
      </form>
      <section>
        <h2>
          <em>Status</em>
        </h2>
        <dl className="panel">
          {[
            ["Verified badge", s.verified ? "✓ Verified" : "Not yet verified"],
            ["Followers", s.stats?.followers ?? 0],
            ["Live pieces", s.stats?.liveListings ?? 0],
          ].map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
        <Link className="button" to={"store/" + encodeURIComponent(s.name)}>
          View public storefront ↗
        </Link>
        <InstagramConnection onChange={mine.reload} />
        <DonationInbox />
      </section>
    </main>
  );
}

// What the browser was sent back with after Instagram Login, if anything:
// #/storefront?instagram=connected&handle=... or ?instagram=error&message=...
function instagramLanding() {
  const q = new URLSearchParams(location.hash.split("?")[1] || "");
  if (q.get("instagram") === "connected")
    return (
      "Instagram connected" +
      (q.get("handle") ? " as @" + q.get("handle") : "") +
      ". Import your posts below or from Inventory."
    );
  if (q.get("instagram") === "error")
    return "Instagram was not connected. " + (q.get("message") || "");
  return "";
}

// Store owner's Instagram connection: connect through Instagram Login, import
// posts as drafts (now or on a schedule), and disconnect.
function InstagramConnection({ onChange }) {
  const ig = useResource("/api/stores/me/instagram");
  const [msg, setMsg] = useState(instagramLanding),
    [busy, setBusy] = useState(false);
  // Drop the one-time result from the address bar.
  useEffect(() => {
    if (/[?&]instagram=/.test(location.hash))
      history.replaceState(null, "", location.pathname + location.search + "#/storefront");
  }, []);
  async function run(action) {
    setBusy(true);
    setMsg("");
    try {
      await action();
    } catch (error) {
      setMsg(error.message);
    } finally {
      setBusy(false);
    }
  }
  const connect = () =>
    run(async () => {
      const { url } = await api("/api/stores/me/instagram/authorize", {
        method: "POST",
      });
      location.assign(url);
    });
  const importNow = () =>
    run(async () => {
      const r = await api("/api/stores/me/instagram/sync", { method: "POST" });
      setMsg(
        r.imported +
          (r.imported === 1 ? " new draft" : " new drafts") +
          " imported" +
          (r.imported ? ". Review them in Inventory." : "."),
      );
      ig.reload();
      onChange();
    });
  const setAutoSync = (autoSync) =>
    run(async () => {
      await api("/api/stores/me/instagram", { method: "PATCH", body: { autoSync } });
      ig.reload();
    });
  const disconnect = () =>
    run(async () => {
      if (!window.confirm("Disconnect Instagram? Imported listings stay in your inventory.")) return;
      await api("/api/stores/me/instagram", { method: "DELETE" });
      setMsg("Instagram disconnected.");
      ig.reload();
      onChange();
    });
  const s = ig.data;
  return (
    <section className="instagramConnection">
      <h2>Instagram</h2>
      {!s ? (
        <p role={ig.error ? "alert" : "status"}>{ig.error || "Loading…"}</p>
      ) : (
        <div className="panel">
          <dl>
            {[
              ["Account", s.connected ? "@" + s.handle : "Not connected"],
              ...(s.connected
                ? [
                    [
                      "Access",
                      s.error
                        ? "Needs reconnecting"
                        : s.tokenExpiresAt
                          ? "Renewed automatically"
                          : "Developer token, not renewed",
                    ],
                    ...(s.tokenExpiresAt && !s.error
                      ? [["Valid until", dateLabel(s.tokenExpiresAt)]]
                      : []),
                    ["Last import", s.syncedAt ? dateLabel(s.syncedAt) : "Not yet"],
                  ]
                : []),
            ].map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
          {s.error && <p role="alert">{s.error}</p>}
          {s.connected && (
            <label>
              <input
                type="checkbox"
                checked={s.autoSync}
                disabled={busy}
                onChange={(e) => setAutoSync(e.target.checked)}
              />{" "}
              Import new posts automatically (every {s.syncEveryHours} hours)
            </label>
          )}
          <p className="closetActions">
            {s.oauthAvailable && (!s.connected || s.error) && (
              <button disabled={busy} onClick={connect}>
                {s.connected ? "Reconnect Instagram" : "Connect with Instagram"}
              </button>
            )}
            {s.connected && (
              <button className="outline" disabled={busy} onClick={importNow}>
                Import now
              </button>
            )}
            {s.connected && (
              <button className="outline" disabled={busy} onClick={disconnect}>
                Disconnect
              </button>
            )}
          </p>
          {!s.oauthAvailable && !s.connected && (
            <small>
              Instagram Login is not set up on this server. A developer access
              token can be connected from Inventory instead.
            </small>
          )}
          <small>
            Photo and carousel posts from a Business or Creator account become
            drafts in Inventory, with every carousel photo kept. A caption such
            as “Size: M | Price: ₹1,200 | Condition: Gently used” fills in the
            listing template.
          </small>
        </div>
      )}
      {msg && <p role="status">{msg}</p>}
    </section>
  );
}
