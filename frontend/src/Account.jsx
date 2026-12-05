import React, { useState } from "react";
import { Field, Picture, go, homeFor } from "./ui";
import { register as createAccount, signIn } from "./api";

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
