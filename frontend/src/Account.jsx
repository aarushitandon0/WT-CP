import React, { useEffect, useRef, useState } from "react";
import { Field, Link, Picture, go, homeFor } from "./ui";
import {
  api,
  dropSession,
  register as createAccount,
  restoreSession,
  signIn,
} from "./api";

// Accounts live in the Express auth service (bcrypt, JWT + refresh cookie).
export function Account({ onLogin, signin }) {
  const [role, setRole] = useState("Store"),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  async function submit(e, register) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget));
    const email = f.email.trim().toLowerCase();
    setBusy(true);
    setMessage("");
    try {
      const profile = register
        ? await createAccount({
            email,
            password: f.password,
            role,
            handle: f.handle?.trim() || email.split("@")[0],
            city: f.city,
            description: f.description || "",
          })
        : await signIn(email, f.password);
      onLogin(profile);
      go(homeFor(profile));
    } catch (error) {
      setMessage(error.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="account">
      <Picture className="accountArt" name="onboarding" />
      <section>
        <div className="eyebrow">Open a store</div>
        <h1>
          Start your own
          <br />
          <em>thrift store.</em>
        </h1>
        <p>
          Create a store on Thryft and start selling
          <br />
          pre-loved fashion in Pune and Mumbai.
        </p>
        <p>Create an account as</p>
        <div className="roles">
          {["Shopper", "Store", "Service provider"].map((r) => (
            <label key={r}>
              <input
                type="radio"
                checked={r === role}
                onChange={() => setRole(r)}
              />{" "}
              {r}
            </label>
          ))}
        </div>
        <div className="accountForms">
          <form className="panel" onSubmit={(e) => submit(e, true)}>
            <h2>{role === "Store" ? "Open a store" : "Create profile"}</h2>
            <Credentials register />
            <Field label={role === "Store" ? "Store handle" : "Display name"}>
              <input name="handle" required maxLength="64" />
            </Field>
            <Field label="City">
              <select name="city" required defaultValue="">
                <option value="" disabled>
                  Select city
                </option>
                <option>Pune</option>
                <option>Mumbai</option>
              </select>
            </Field>
            <Field label="Description">
              <textarea name="description" maxLength="300" />
            </Field>
            <button disabled={busy}>
              Create {role === "Store" ? "store" : "account"}
            </button>
          </form>
          <form className="panel" onSubmit={(e) => submit(e, false)}>
            <h2>
              Already registered?
              <br />
              <em>Sign in.</em>
            </h2>
            <Credentials focus={signin} />
            <button disabled={busy}>Sign in</button>
            <p>
              <Link to="forgot-password">Forgot your password?</Link>
            </p>
          </form>
        </div>
        <small>
          Demo accounts · e.g. shopper@thryft.example or sunday@thryft.example
          · password thryft-demo
        </small>
        <p role="status">{message}</p>
      </section>
    </main>
  );
}
function Credentials({ register, focus }) {
  return (
    <>
      <Field label="Email">
        <input
          autoFocus={focus}
          type="email"
          name="email"
          required
          autoComplete="email"
        />
      </Field>
      <Field label="Password">
        <input
          type="password"
          name="password"
          required
          minLength={register ? 8 : 1}
          autoComplete={register ? "new-password" : "current-password"}
        />
      </Field>
    </>
  );
}

// Asks for a reset link. The answer is the same whether or not the address
// has an account, so the form cannot be used to find out who is registered.
export function ForgotPassword() {
  const [sent, setSent] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function submit(e) {
    e.preventDefault();
    const email = new FormData(e.currentTarget).get("email").trim().toLowerCase();
    setBusy(true);
    setError("");
    try {
      await api("/api/auth/password/forgot", {
        method: "POST",
        body: { email },
        auth: false,
      });
      setSent(email);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="settings">
      <h1>
        Forgot your <em>password?</em>
      </h1>
      {sent ? (
        <div className="panel narrow" role="status">
          <p>
            If an account exists for <strong>{sent}</strong>, a link to choose a
            new password is on its way. It works once and expires in 30
            minutes.
          </p>
          <p>
            <Link to="signin">Back to sign in</Link>
          </p>
        </div>
      ) : (
        <form className="panel narrow" onSubmit={submit}>
          <p>Enter the email address you signed up with.</p>
          <Field label="Email">
            <input type="email" name="email" required autoComplete="email" autoFocus />
          </Field>
          <button disabled={busy}>Send reset link</button>
          {error && <p role="alert">{error}</p>}
          <p>
            <Link to="signin">Back to sign in</Link>
          </p>
        </form>
      )}
    </main>
  );
}

// Opened from the emailed link (#/reset-password?token=...).
export function ResetPassword({ token, profile, onProfile }) {
  const [done, setDone] = useState(false),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function submit(e) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget));
    if (f.newPassword !== f.confirm) {
      setError("The passwords do not match.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await api("/api/auth/password/reset", {
        method: "POST",
        body: { token, newPassword: f.newPassword },
        auth: false,
      });
      // Every session ended on the server, this one included.
      if (profile) {
        dropSession();
        onProfile(null);
      }
      setDone(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="settings">
      <h1>
        Choose a new <em>password</em>
      </h1>
      {done ? (
        <div className="panel narrow" role="status">
          <p>
            Your password has been changed and every device has been signed
            out.
          </p>
          <p>
            <Link to="signin" className="button">
              Sign in
            </Link>
          </p>
        </div>
      ) : !token ? (
        <p role="alert">
          This link is incomplete. <Link to="forgot-password">Request a new one.</Link>
        </p>
      ) : (
        <form className="panel narrow" onSubmit={submit}>
          <Field label="New password">
            <input
              type="password"
              name="newPassword"
              required
              minLength="8"
              maxLength="128"
              autoComplete="new-password"
              autoFocus
            />
          </Field>
          <Field label="Repeat new password">
            <input
              type="password"
              name="confirm"
              required
              minLength="8"
              maxLength="128"
              autoComplete="new-password"
            />
          </Field>
          <button disabled={busy}>Set new password</button>
          {error && (
            <p role="alert">
              {error}{" "}
              {/expired|invalid/i.test(error) && (
                <Link to="forgot-password">Request a new link.</Link>
              )}
            </p>
          )}
        </form>
      )}
    </main>
  );
}

// Opened from the emailed link (#/verify-email?token=...).
export function VerifyEmail({ token, profile, onProfile }) {
  const [state, setState] = useState(token ? "working" : "missing"),
    [error, setError] = useState("");
  const started = useRef(false);
  useEffect(() => {
    if (!token || started.current) return;
    started.current = true;
    api("/api/auth/verify-email", { method: "POST", body: { token }, auth: false })
      .then(async () => {
        setState("done");
        // Update the signed-in profile so the reminder disappears.
        const fresh = await restoreSession();
        if (fresh) onProfile(fresh);
      })
      .catch((err) => {
        setError(err.message);
        setState("failed");
      });
  }, [token, onProfile]);
  return (
    <main className="settings">
      <h1>
        Email <em>verification</em>
      </h1>
      <div className="panel narrow" role="status">
        {state === "working" && <p>Checking your link…</p>}
        {state === "done" && (
          <>
            <p>Thank you. Your email address is verified.</p>
            <p>
              <Link to={profile ? homeFor(profile) : "signin"} className="button">
                {profile ? "Continue" : "Sign in"}
              </Link>
            </p>
          </>
        )}
        {(state === "failed" || state === "missing") && (
          <>
            <p role="alert">{error || "This link is incomplete."}</p>
            <p>
              {profile ? (
                <Link to="settings">Send a new link from Settings</Link>
              ) : (
                <Link to="signin">Sign in to request a new link</Link>
              )}
            </p>
          </>
        )}
      </div>
    </main>
  );
}
