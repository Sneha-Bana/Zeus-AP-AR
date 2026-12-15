import { useRef, useState } from "react";
import { LuInfo, LuLoaderCircle, LuLogIn } from "react-icons/lu";
import { Link, useLocation } from "react-router-dom";
import AuthLayout from "../components/layout/AuthLayout";
import PasswordInput from "../components/PasswordInput";
import { getRememberedIdentifier } from "../auth/authService";
import { DEMO_ACCOUNTS, DEMO_PASSWORD, FEATURED_USERNAMES } from "../auth/mockCredentials";
import { useAuth } from "../hooks/useAuth";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const titleCase = (s) => s.charAt(0).toUpperCase() + s.slice(1);

function validate({ identifier, password }) {
  const e = {};
  const id = identifier.trim();
  if (!id) e.identifier = "Enter your username or email";
  else if (id.includes("@") && !EMAIL_RE.test(id)) e.identifier = "Enter a valid email address";
  if (!password) e.password = "Enter your password";
  return e;
}

export default function Login() {
  const { login } = useAuth();
  const location = useLocation();
  const remembered = getRememberedIdentifier();
  const [form, setForm] = useState({
    identifier: location.state?.identifier ?? remembered,
    password: "",
    remember: Boolean(remembered),
  });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [busy, setBusy] = useState(false);
  const idRef = useRef(null);
  const pwRef = useRef(null);
  const notice = location.state?.notice;

  const set = (k) => (e) => {
    const v = e.target.type === "checkbox" ? e.target.checked : e.target.value;
    setForm((f) => ({ ...f, [k]: v }));
    if (errors[k]) setErrors((er) => ({ ...er, [k]: undefined }));
    setFormError(null);
  };

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    const v = validate(form);
    setErrors(v);
    setFormError(null);
    if (v.identifier) { idRef.current?.focus(); return; }
    if (v.password) { pwRef.current?.focus(); return; }
    setBusy(true);
    try {
      // On success the session changes and PublicOnly (App.jsx) redirects into the app.
      await login({ identifier: form.identifier, password: form.password, remember: form.remember });
    } catch (err) {
      setBusy(false);
      if (err.field) setErrors({ [err.field]: err.message });
      else setFormError(err.message || "Sign-in failed. Please try again.");
      setForm((f) => ({ ...f, password: "" }));
      pwRef.current?.focus();
    }
  };

  const fillDemo = (a) => {
    setForm((f) => ({ ...f, identifier: a.username, password: DEMO_PASSWORD }));
    setErrors({});
    setFormError(null);
  };

  const featured = FEATURED_USERNAMES.map((u) => DEMO_ACCOUNTS.find((a) => a.username === u)).filter(Boolean);

  return (
    <AuthLayout>
      <div className="auth-head">
        <h1>Sign in</h1>
        <p>Use your AP Automation account to continue.</p>
      </div>

      {notice && <div className="okbox" role="status">{notice}</div>}
      {formError && <div className="err" role="alert">{formError}</div>}

      <form className="auth-form" onSubmit={submit} noValidate>
        <label className="fld">
          <span>Username or email</span>
          <input
            ref={idRef}
            name="username"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck="false"
            value={form.identifier}
            onChange={set("identifier")}
            placeholder="e.g. psharma or psharma@zeusinc.com"
            aria-invalid={errors.identifier ? true : undefined}
            aria-describedby={errors.identifier ? "login-id-err" : undefined}
            className={errors.identifier ? "invalid" : undefined}
            autoFocus={!form.identifier}
          />
          {errors.identifier && <span className="fld-err" id="login-id-err">{errors.identifier}</span>}
        </label>

        <div className="fld">
          <span className="fld-top">
            <label htmlFor="login-password">Password</label>
            <Link to="/forgot-password" state={{ identifier: form.identifier.trim() }} className="fld-link">Forgot password?</Link>
          </span>
          <PasswordInput
            ref={pwRef}
            id="login-password"
            name="password"
            autoComplete="current-password"
            value={form.password}
            onChange={set("password")}
            invalid={Boolean(errors.password)}
            describedBy={errors.password ? "login-pw-err" : undefined}
            autoFocus={Boolean(form.identifier)}
          />
          {errors.password && <span className="fld-err" id="login-pw-err">{errors.password}</span>}
        </div>

        <label className="check">
          <input type="checkbox" checked={form.remember} onChange={set("remember")} />
          <span>Remember me <small className="muted">(stay signed in for 30 days on this device)</small></span>
        </label>

        <button type="submit" className="btn primary auth-submit" disabled={busy}>
          {busy ? <LuLoaderCircle className="spin" aria-hidden="true" /> : <LuLogIn aria-hidden="true" />}
          {busy ? "Signing in…" : "Sign in"}
        </button>
      </form>

      <div className="demo-creds">
        <div className="demo-head">
          <LuInfo aria-hidden="true" />
          <span>Demo accounts. Password for all: <code>{DEMO_PASSWORD}</code></span>
        </div>
        <div className="demo-list">
          {featured.map((a) => (
            <button key={a.username} type="button" className="demo-opt" onClick={() => fillDemo(a)} title={`Fill in ${a.name}`}>
              <span className="mono">{a.username}</span>
              <span className="demo-name">{a.name}</span>
              <span className="role-chip">{a.roles.map(titleCase).join(", ")}</span>
            </button>
          ))}
        </div>
        <small className="muted">Click an account to fill the form. All {DEMO_ACCOUNTS.length} users in the app can sign in with their username or email.</small>
      </div>
    </AuthLayout>
  );
}
