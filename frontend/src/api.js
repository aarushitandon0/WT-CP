// Client for the Thryft Express API (../backend).
//
// Sessions:
// - The refresh token is an httpOnly cookie (path /api/auth) set by the API.
//   Page scripts never see it.
// - The short-lived access token is kept in memory only, never in storage, so
//   an injected script cannot lift it from sessionStorage/localStorage. A page
//   load gets a fresh one from the cookie (restoreSession).
// - localStorage holds only a "probably signed in" flag, to skip a pointless
//   refresh call for visitors who never signed in.
// - Tabs coordinate: refreshes are serialised with the Web Locks API (so two
//   tabs never race one rotation), and sign-in / sign-out is broadcast.
//
// The app calls /api on its own origin: Vite proxies it to the backend in
// development and preview, so the cookie is first-party. Set VITE_API_URL
// for an API on another host (see README).
import { useCallback, useEffect, useState } from "react";
import { art } from "./data";

const BASE = (import.meta.env.VITE_API_URL || "").replace(/\/+$/, "");
const HINT_KEY = "thryft.signedIn";

function hint(on) {
  try {
    if (on) localStorage.setItem(HINT_KEY, "1");
    else localStorage.removeItem(HINT_KEY);
  } catch {
    // Storage can be blocked; restoreSession then always asks the API.
  }
}
function hinted() {
  try {
    return localStorage.getItem(HINT_KEY) === "1";
  } catch {
    return true;
  }
}

// ── Session state and cross-tab sync ──
let accessToken = null;
let refreshTimer = null;
const listeners = new Set();
const channel =
  typeof BroadcastChannel !== "undefined"
    ? new BroadcastChannel("thryft-auth")
    : null;

// Subscribe to "signin" / "signout" / "expired" events. Returns unsubscribe.
export function onSessionChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
function emit(type, broadcast = true) {
  listeners.forEach((l) => l(type));
  if (broadcast) channel?.postMessage(type);
}
channel?.addEventListener("message", (e) => {
  // The cookie is shared by every tab, so a session that ended in one tab
  // ended in all of them.
  if (e.data === "signout" || e.data === "expired") setToken(null);
  emit(e.data, false);
});

// exp (seconds) from the JWT payload; only used for scheduling, not trust.
function expiresAt(token) {
  try {
    const part = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(part)).exp * 1000;
  } catch {
    return 0;
  }
}
function setToken(token) {
  accessToken = token || null;
  clearTimeout(refreshTimer);
  if (accessToken) {
    hint(true);
    // Renew a minute before expiry so requests rarely meet a 401.
    const wait = expiresAt(accessToken) - Date.now() - 60_000;
    if (wait > 0)
      refreshTimer = setTimeout(() => {
        refreshSession().then((user) => user || emit("expired"));
      }, wait);
  } else hint(false);
}

export class ApiError extends Error {
  constructor(status, body) {
    const error = body?.error;
    const details = error?.details?.length
      ? ": " +
        error.details
          .map((d) => (d.field && d.field !== "body" ? d.field + " – " : "") + d.message)
          .join("; ")
      : "";
    super((error?.message || "Request failed (" + status + ").") + details);
    this.status = status;
    this.body = body;
  }
}

async function send(path, { method = "GET", body, form, auth = true } = {}) {
  const headers = {};
  if (auth && accessToken) headers.Authorization = "Bearer " + accessToken;
  let payload;
  if (form) payload = form;
  else if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  try {
    return await fetch(BASE + path, {
      method,
      headers,
      body: payload,
      credentials: "include",
    });
  } catch {
    throw new ApiError(0, {
      error: {
        message:
          "Could not reach the Thryft API. Check that the backend is running.",
      },
    });
  }
}

async function parse(res) {
  if (res.status === 204) return null;
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return {
      error: {
        message: text.trimStart().startsWith("<")
          ? "The Thryft API is not reachable. Start the backend (npm run dev in backend)."
          : "Unexpected response from the server.",
      },
    };
  }
}

async function rotate() {
  const res = await send("/api/auth/refresh", {
    method: "POST",
    body: {},
    auth: false,
  });
  const data = await parse(res);
  if (!res.ok) {
    setToken(null);
    return null;
  }
  setToken(data.accessToken);
  return data.user;
}

// Refresh is single-flight within a tab, and serialised across tabs with a
// Web Lock so two tabs never present the same refresh token at once.
let refreshing = null;
export function refreshSession() {
  refreshing ||= (
    navigator.locks?.request
      ? navigator.locks.request("thryft-refresh", rotate)
      : rotate()
  )
    .catch(() => null)
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

export async function api(path, options = {}) {
  let res = await send(path, options);
  if (res.status === 401 && options.auth !== false && accessToken) {
    if (await refreshSession()) res = await send(path, options);
    // The session was ended elsewhere (signed out, revoked, password changed).
    else emit("expired");
  }
  const data = await parse(res);
  if (!res.ok || data?.error) throw new ApiError(res.status, data);
  return data;
}

export const isSignedIn = () => Boolean(accessToken);

// ── Accounts ──
const LABELS = {
  shopper: "Shopper",
  store: "Store",
  provider: "Service provider",
  admin: "Admin",
};
export function toProfile(user) {
  return {
    id: user.id,
    email: user.email,
    role: LABELS[user.role] || user.role,
    handle: user.store?.name || user.handle,
    city: user.store?.city || user.city,
    emailVerified: Boolean(user.emailVerified),
  };
}
async function me() {
  const { user } = await api("/api/auth/me");
  return toProfile(user);
}
export async function restoreSession() {
  if (!accessToken && !hinted()) return null;
  try {
    if (!accessToken && !(await refreshSession())) return null;
    return await me();
  } catch {
    setToken(null);
    return null;
  }
}
export async function signIn(email, password) {
  const data = await api("/api/auth/login", {
    method: "POST",
    body: { email, password },
    auth: false,
  });
  setToken(data.accessToken);
  const profile = await me();
  emit("signin");
  return profile;
}
export async function register(fields) {
  const data = await api("/api/auth/register", {
    method: "POST",
    body: fields,
    auth: false,
  });
  setToken(data.accessToken);
  const profile = await me();
  emit("signin");
  return profile;
}
export async function signOut() {
  try {
    await api("/api/auth/logout", { method: "POST", body: {}, auth: false });
  } catch {
    // The local session is cleared either way.
  }
  setToken(null);
  emit("signout");
}
// After this device's session was ended server-side (e.g. "sign out everywhere").
export function dropSession() {
  setToken(null);
  emit("signout");
}

// ── Records ──
export function media(url) {
  if (!url) return art("paper");
  return /^https?:|^data:|^blob:/.test(url) || url.startsWith("/art/")
    ? url
    : BASE + url;
}
export const listing = (l) =>
  l && { ...l, image: media(l.image), gallery: (l.gallery || []).map(media) };
export const drop = (d) =>
  d && { ...d, listings: (d.listings || []).map(listing) };

// Fetches a resource and keeps it in state. `path` null skips the request.
export function useResource(path, map = (x) => x) {
  const [state, setState] = useState({ data: null, error: "", loading: true });
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (!path) {
      setState({ data: null, error: "", loading: false });
      return;
    }
    let live = true;
    setState((s) => ({ ...s, error: "", loading: true }));
    api(path)
      .then((data) => live && setState({ data: map(data), error: "", loading: false }))
      .catch((e) => live && setState({ data: null, error: e.message, loading: false }));
    return () => {
      live = false;
    };
    // `map` is a pure transform; re-running on identity changes would loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, version]);
  const reload = useCallback(() => setVersion((v) => v + 1), []);
  return { ...state, reload };
}

// ── Web Push (best effort) ──
function keyBytes(base64) {
  const padded = (base64 + "=".repeat((4 - (base64.length % 4)) % 4))
    .replace(/-/g, "+")
    .replace(/_/g, "/");
  return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
}
export async function enablePush() {
  try {
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) return;
    const { enabled, publicKey } = await api("/api/push/public-key", {
      auth: false,
    });
    if (!enabled || !publicKey) return;
    if ((await Notification.requestPermission()) !== "granted") return;
    const reg = await navigator.serviceWorker.ready;
    const sub =
      (await reg.pushManager.getSubscription()) ||
      (await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: keyBytes(publicKey),
      }));
    const { endpoint, keys } = sub.toJSON();
    await api("/api/push/subscriptions", {
      method: "POST",
      body: { endpoint, keys },
    });
  } catch {
    // Email remains the fallback channel for drop alerts.
  }
}
