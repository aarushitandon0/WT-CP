import React from "react";
import { art, money } from "./data";
export function go(path) {
  location.hash = "/" + path;
}
// Each role's own workspace tabs; the first one is where sign-in lands.
export const workspace = {
  Shopper: [["closet", "My closet"]],
  Store: [
    ["inventory", "Inventory"],
    ["planner", "Drop planner"],
    ["storefront", "Store settings"],
  ],
  "Service provider": [["studio", "Studio profile"]],
  Admin: [["admin", "Admin"]],
};
export const homeFor = (profile) => workspace[profile?.role]?.[0][0] || "browse";
export function Link({ to = "", children, ...props }) {
  return (
    <a href={"#/" + to} {...props}>
      {children}
    </a>
  );
}
export function Picture({ name, alt = "", ...props }) {
  return <img src={art(name)} alt={alt} {...props} />;
}
export function Field({ label, children }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  );
}
export function Select({ label, options, value, onChange, all = true }) {
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      {all && <option value="">{label}</option>}
      {options.map((s) => (
        <option key={s}>{s}</option>
      ))}
    </select>
  );
}
export function Card({ item }) {
  return (
    <Link to={"item/" + item.id} className="product">
      <img src={item.image} alt={item.title} />
      <strong>{item.title}</strong>
      <div>
        <b>{money(item.price)}</b>
        <small>
          Size {item.size} · {item.city}
        </small>
      </div>
    </Link>
  );
}
export function Grid({ items }) {
  return (
    <div className="grid">
      {items.map((p) => (
        <Card key={p.id} item={p} />
      ))}
    </div>
  );
}
export function Notify({ following, toggle, store }) {
  const active = following.includes(store);
  return (
    <button aria-pressed={active} onClick={() => toggle(store)}>
      {active ? "✓ Following" : "♢ Notify me"}
    </button>
  );
}
