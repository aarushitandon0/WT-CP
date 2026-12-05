import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Catalogue, Detail, Drops, Store, Tailors } from "./Shop";
import { Inventory, Planner, Storefront, Studio } from "./Studio";
import { Admin, Settings } from "./Settings";
import { Community } from "./Community";
import { Donate } from "./Donate";
import { Account, ForgotPassword, ResetPassword, VerifyEmail } from "./Account";
import { Closet } from "./Closet";
import { Link, go, homeFor, workspace } from "./ui";
import {
  api,
  enablePush,
  onSessionChange,
  restoreSession,
  signOut,
} from "./api";
import "./styles.css";

const links = [
  ["browse", "Browse"],
  ["stores", "Stores"],
  ["drops", "Drops"],
  ["tailors", "Tailors"],
  ["community", "Community"],
  ["donate", "Donate"],
];
function App() {
  const [route, setRoute] = useState(location.hash.slice(2)),
    [now, setNow] = useState(Date.now),
    [warning, setWarning] = useState("");
  const [following, setFollowing] = useState([]),
    [profile, setProfile] = useState(null),
    [ready, setReady] = useState(false);
  // Resume the signed-in session (refresh cookie) on load.
  useEffect(() => {
    restoreSession().then((p) => {
      setProfile(p);
      setReady(true);
    });
  }, []);
  // Keep every tab in step: signing in or out in one tab applies to all, and
  // a session ended elsewhere (revoked device, password change) signs out here.
  useEffect(
    () =>
      onSessionChange((type) => {
        if (type === "signin") restoreSession().then(setProfile);
        else {
          setProfile(null);
          if (type === "expired")
            setWarning("Your session ended. Please sign in again.");
        }
      }),
    [],
  );
  // Followed stores come from the API; names match the links used in the UI.
  useEffect(() => {
    if (!profile) {
      setFollowing([]);
      return;
    }
    let live = true;
    api("/api/me/follows")
      .then((rows) => live && setFollowing(rows.map((s) => s.name)))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [profile]);
  useEffect(() => {
    function navigate() {
      setRoute(location.hash.slice(2));
      window.scrollTo(0, 0);
    }
    function full() {
      setWarning(
        "Browser storage is full. Recent changes will last for this session only.",
      );
    }
    window.addEventListener("hashchange", navigate);
    window.addEventListener("storage-full", full);
    const timer = setInterval(() => setNow(Date.now()), 10000);
    return () => {
      clearInterval(timer);
      window.removeEventListener("hashchange", navigate);
      window.removeEventListener("storage-full", full);
    };
  }, []);
  const [path, query] = route.split("?"),
    [page, id] = path.split("/");
  // Signed-in people skip the sign-in page and land in their own workspace.
  useEffect(() => {
    if (ready && profile && (page === "signin" || page === "account"))
      go(homeFor(profile));
  }, [ready, profile, page]);
  const tabs = workspace[profile?.role] || [];
  async function toggle(store) {
    if (!profile) {
      go("signin");
      return;
    }
    const active = following.includes(store);
    setFollowing((prev) =>
      active ? prev.filter((s) => s !== store) : [...prev, store],
    );
    try {
      const res = await api(
        "/api/stores/" + encodeURIComponent(store) + "/follow",
        { method: active ? "DELETE" : "PUT" },
      );
      if (!active) enablePush();
      // Keep the name the UI used, even if the API returns different casing.
      if (res?.store?.name && res.store.name !== store)
        setFollowing((prev) =>
          prev.map((s) => (s === store ? res.store.name : s)),
        );
    } catch (error) {
      setFollowing((prev) =>
        active
          ? [...new Set([...prev, store])]
          : prev.filter((s) => s !== store),
      );
      setWarning(error.message);
    }
  }
  const shared = {
    following,
    toggle,
    profile,
    now,
  };
  let view;
  switch (page) {
    case "":
    case "browse":
      view = (
        <Catalogue
          key={route}
          {...shared}
          home={!page}
          initial={new URLSearchParams(query).get("q") || ""}
        />
      );
      break;
    case "stores":
    case "store":
      view = <Store {...shared} name={id ? decodeURIComponent(id) : ""} />;
      break;
    case "item":
      view = <Detail key={id} {...shared} id={id} />;
      break;
    case "drops":
      view = <Drops {...shared} />;
      break;
    case "account":
    case "signin":
      view = (
        <Account key={page} onLogin={setProfile} signin={page === "signin"} />
      );
      break;
    case "forgot-password":
      view = <ForgotPassword />;
      break;
    case "reset-password":
      view = (
        <ResetPassword
          key={query}
          token={new URLSearchParams(query).get("token") || ""}
          profile={profile}
          onProfile={setProfile}
        />
      );
      break;
    case "verify-email":
      view = (
        <VerifyEmail
          key={query}
          token={new URLSearchParams(query).get("token") || ""}
          profile={profile}
          onProfile={setProfile}
        />
      );
      break;
    case "inventory":
      view = <Inventory key={profile?.email} {...shared} />;
      break;
    case "planner":
      view = <Planner key={profile?.email} {...shared} />;
      break;
    case "closet":
      view = <Closet key={profile?.email} {...shared} />;
      break;
    case "studio":
      view = <Studio key={profile?.email} profile={profile} />;
      break;
    case "storefront":
      view = <Storefront key={profile?.email} profile={profile} />;
      break;
    case "tailors":
      view = <Tailors />;
      break;
    case "community":
      view = (
        <Community
          key={route}
          profile={profile}
          tag={new URLSearchParams(query).get("listing") || ""}
        />
      );
      break;
    case "donate":
      view = <Donate key={profile?.email} profile={profile} />;
      break;
    case "settings":
      view = (
        <Settings
          key={profile?.email}
          profile={profile}
          onProfile={setProfile}
        />
      );
      break;
    case "admin":
      view = <Admin key={profile?.email} profile={profile} />;
      break;
    default:
      view = (
        <main>
          <h1>Page not found</h1>
          <Link>Back home</Link>
        </main>
      );
  }
  return (
    <>
      <a
        className="skip"
        href="#content"
        onClick={(e) => {
          e.preventDefault();
          document.querySelector("#content").focus();
        }}
      >
        Skip to content
      </a>
      <header>
        <Link className="brand" aria-label="Thryft home">
          thryft
        </Link>
        <nav aria-label="Main navigation">
          {links.map(([to, label]) => (
            <Link
              key={to}
              to={to}
              aria-current={page === to ? "page" : undefined}
            >
              {label}
            </Link>
          ))}
          {tabs.map(([to, label]) => (
            <Link
              key={to}
              to={to}
              className="workspaceTab"
              aria-current={page === to ? "page" : undefined}
            >
              {label}
            </Link>
          ))}
        </nav>
        <div className="accountLinks">
          {profile ? (
            <>
              <Link to={homeFor(profile)} title={profile.role + " account"}>
                {profile.handle}
              </Link>
              <Link
                to="settings"
                aria-current={page === "settings" ? "page" : undefined}
              >
                Settings
              </Link>
              <button
                className="pill"
                onClick={async () => {
                  await signOut();
                  setProfile(null);
                  go("");
                }}
              >
                Sign out
              </button>
            </>
          ) : !ready ? null : (
            <>
              <Link to="account">Open a store</Link>
              <Link to="signin" className="pill">
                Sign in
              </Link>
            </>
          )}
        </div>
      </header>
      {profile && !profile.emailVerified && page !== "verify-email" && (
        <p className="verifyNotice">
          Please confirm your email address using the link we sent to{" "}
          {profile.email}. <Link to="settings">Send a new link</Link>
        </p>
      )}
      <div id="content" tabIndex="-1">
        {ready && view}
      </div>
      {warning && (
        <p role="alert" onClick={() => setWarning("")}>
          {warning}
        </p>
      )}
      <footer>
        <Link className="brand">thryft</Link>
        <nav aria-label="Workspace previews">
          <Link to="closet">My closet</Link>
          <Link to="inventory">Inventory</Link>
          <Link to="planner">Drop planner</Link>
          <Link to="storefront">Store settings</Link>
          <Link to="studio">Studio profile</Link>
        </nav>
      </footer>
    </>
  );
}
createRoot(document.getElementById("root")).render(<App />);
if ("serviceWorker" in navigator)
  navigator.serviceWorker
    .register("/sw.js")
    .catch((error) => console.warn("Push handler unavailable:", error.message));
