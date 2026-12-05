import React, { useState } from "react";
import { Field, Link, Select, go } from "./ui";
import { dateLabel } from "./data";
import { api, dropSession, signOut, useResource } from "./api";

// "Chrome on Windows" from a user-agent string. Display only.
function deviceName(ua = "") {
  if (!ua) return "Unknown device";
  const browser =
    (/Edg\//.test(ua) && "Edge") ||
    (/OPR\//.test(ua) && "Opera") ||
    (/Firefox\//.test(ua) && "Firefox") ||
    (/Chrome\//.test(ua) && "Chrome") ||
    (/Safari\//.test(ua) && "Safari") ||
    (/PostmanRuntime/.test(ua) && "Postman") ||
    ua.split(/[ /]/)[0];
  const os =
    (/Windows/.test(ua) && "Windows") ||
    (/Android/.test(ua) && "Android") ||
    (/iPhone|iPad/.test(ua) && "iOS") ||
    (/Mac OS X/.test(ua) && "macOS") ||
    (/Linux/.test(ua) && "Linux") ||
    "";
  return os ? browser + " on " + os : browser;
}

function NeedSignIn({ what }) {
  return (
    <main>
      <h1>Settings</h1>
      <p role="status">
        <Link to="signin">Sign in</Link> to {what}.
      </p>
    </main>
  );
}

// Account settings: password and signed-in devices (server-side sessions).
export function Settings({ profile, onProfile }) {
  const sessions = useResource(profile ? "/api/auth/sessions" : null);
  const [status, setStatus] = useState(""),
    [busy, setBusy] = useState(false);
  if (!profile) return <NeedSignIn what="manage your account" />;

  async function changePassword(e) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = Object.fromEntries(new FormData(form));
    if (f.newPassword !== f.confirm) {
      setStatus("The new passwords do not match.");
      return;
    }
    setBusy(true);
    setStatus("");
    try {
      await api("/api/auth/password", {
        method: "POST",
        body: { currentPassword: f.currentPassword, newPassword: f.newPassword },
      });
      form.reset();
      setStatus("Password changed. Other devices have been signed out.");
      sessions.reload();
    } catch (error) {
      setStatus(error.message);
    } finally {
      setBusy(false);
    }
  }
  async function resendVerification() {
    setBusy(true);
    setStatus("");
    try {
      await api("/api/auth/verify-email/resend", { method: "POST" });
      setStatus("A new link has been sent to " + profile.email + ". It expires in 48 hours.");
    } catch (error) {
      setStatus(error.message);
    } finally {
      setBusy(false);
    }
  }
  async function revoke(s) {
    setStatus("");
    try {
      await api("/api/auth/sessions/" + s.id, { method: "DELETE" });
      if (s.current) {
        dropSession();
        onProfile(null);
        go("signin");
        return;
      }
      sessions.reload();
    } catch (error) {
      setStatus(error.message);
    }
  }
  async function everywhere(keepCurrent) {
    setStatus("");
    try {
      await api("/api/auth/logout-all", {
        method: "POST",
        body: { keepCurrent },
      });
      if (keepCurrent) {
        setStatus("Signed out of every other device.");
        sessions.reload();
      } else {
        dropSession();
        onProfile(null);
        go("signin");
      }
    } catch (error) {
      setStatus(error.message);
    }
  }
  const rows = sessions.data || [];
  return (
    <main className="settings">
      <h1>
        Account <em>settings</em>
      </h1>
      <dl className="panel">
        {[
          ["Email", profile.email],
          ["Email status", profile.emailVerified ? "Verified" : "Not verified"],
          ["Account type", profile.role],
          ["Name", profile.handle],
          ["City", profile.city || "—"],
        ].map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      {!profile.emailVerified && (
        <p>
          <button className="outline" disabled={busy} onClick={resendVerification}>
            Send a new verification link
          </button>
        </p>
      )}
      {status && <p role="status">{status}</p>}
      <h2>Signed-in devices</h2>
      <p>
        Each device you sign in on keeps its own session. Sessions last up to
        30 days; ending one signs that device out straight away.
      </p>
      <div className="panel">
        {sessions.loading && !sessions.data && (
          <p role="status">Loading sessions…</p>
        )}
        {sessions.error && <p role="alert">{sessions.error}</p>}
        {rows.map((s) => (
          <div className="reservation" key={s.id}>
            <strong>
              {deviceName(s.userAgent)}
              {s.current && " · this device"}
            </strong>
            <span>
              Signed in {dateLabel(s.startedAt)}
              <br />
              <small>
                Last active {dateLabel(s.lastActiveAt)}
                {s.ip ? " · " + s.ip : ""}
              </small>
            </span>
            <button className="outline" onClick={() => revoke(s)}>
              {s.current ? "Sign out" : "End session"}
            </button>
          </div>
        ))}
      </div>
      <p className="actions">
        <button
          className="outline"
          disabled={rows.length < 2}
          onClick={() => everywhere(true)}
        >
          Sign out other devices
        </button>{" "}
        <button onClick={() => everywhere(false)}>Sign out everywhere</button>
      </p>
      <h2>Change password</h2>
      <form className="panel narrow" onSubmit={changePassword}>
        <Field label="Current password">
          <input
            type="password"
            name="currentPassword"
            required
            autoComplete="current-password"
          />
        </Field>
        <Field label="New password">
          <input
            type="password"
            name="newPassword"
            required
            minLength="8"
            autoComplete="new-password"
          />
        </Field>
        <Field label="Repeat new password">
          <input
            type="password"
            name="confirm"
            required
            minLength="8"
            autoComplete="new-password"
          />
        </Field>
        <button disabled={busy}>Change password</button>
      </form>
      <p>
        <button
          className="pill"
          onClick={async () => {
            await signOut();
            onProfile(null);
            go("");
          }}
        >
          Sign out of this device
        </button>
      </p>
    </main>
  );
}

const ROLES = ["shopper", "store", "provider", "admin"];

// Admin workspace: the verified badge and account roles.
export function Admin({ profile }) {
  const isAdmin = profile?.role === "Admin";
  const [role, setRole] = useState(""),
    [status, setStatus] = useState("");
  const stores = useResource(isAdmin ? "/api/admin/stores?limit=100" : null);
  const users = useResource(
    isAdmin ? "/api/admin/users?limit=100" + (role ? "&role=" + role : "") : null,
  );
  if (!isAdmin)
    return (
      <main>
        <h1>Admin</h1>
        <p role="status">
          <Link to="signin">Sign in with an admin account</Link> to verify
          stores and manage roles.
        </p>
      </main>
    );
  async function run(path, body, reload) {
    setStatus("");
    try {
      await api(path, { method: "PATCH", body });
      reload();
    } catch (error) {
      setStatus(error.message);
    }
  }
  return (
    <main>
      <h1>
        Admin <em>desk</em>
      </h1>
      {status && <p role="alert">{status}</p>}
      <h2>Stores</h2>
      <div className="panel">
        {(stores.data || []).map((s) => (
          <div className="reservation" key={s.id}>
            <Link to={"store/" + encodeURIComponent(s.name)}>
              <strong>{s.name}</strong>
            </Link>
            <span>
              {s.city} · {s.kind}
              {s.verified ? " · ✓ Verified" : ""}
            </span>
            <button
              className={s.verified ? "outline" : ""}
              onClick={() =>
                run(
                  "/api/admin/stores/" + s.id,
                  { verified: !s.verified },
                  stores.reload,
                )
              }
            >
              {s.verified ? "Remove badge" : "Verify"}
            </button>
          </div>
        ))}
        {stores.error && <p role="alert">{stores.error}</p>}
      </div>
      <h2>Accounts</h2>
      <div className="tabs">
        <Select
          label="All roles"
          options={ROLES}
          value={role}
          onChange={setRole}
        />
      </div>
      <div className="panel">
        {(users.data || []).map((u) => (
          <div className="reservation" key={u.id}>
            <strong>{u.handle}</strong>
            <span>
              {u.email}
              <br />
              <small>Joined {dateLabel(u.createdAt)}</small>
            </span>
            <Select
              label={"Role for " + u.email}
              all={false}
              options={ROLES}
              value={u.role}
              onChange={(next) =>
                u.id === profile.id
                  ? setStatus("You cannot change your own role here.")
                  : run("/api/admin/users/" + u.id, { role: next }, users.reload)
              }
            />
          </div>
        ))}
        {users.error && <p role="alert">{users.error}</p>}
      </div>
    </main>
  );
}
