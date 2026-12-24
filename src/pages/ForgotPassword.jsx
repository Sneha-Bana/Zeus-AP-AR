import { useRef, useState } from "react";
import { LuArrowLeft, LuKeyRound, LuLoaderCircle, LuMail } from "react-icons/lu";
import { Link, useLocation, useNavigate } from "react-router-dom";
import AuthLayout from "../components/layout/AuthLayout";
import PasswordInput from "../components/PasswordInput";
import { PASSWORD_RULES, requestPasswordReset, resetPassword, validateNewPassword } from "../auth/authService";

/** Two steps: 1) find the account and "email" a code (shown on screen in the demo); 2) code + new password. */
export default function ForgotPassword() {
  const location = useLocation();
  const navigate = useNavigate();
  const [step, setStep] = useState("request");
  const [identifier, setIdentifier] = useState(location.state?.identifier ?? "");
  const [reset, setReset] = useState(null); // { username, maskedEmail, demoCode, expiresInMinutes }
  const [form, setForm] = useState({ code: "", password: "", confirm: "" });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [busy, setBusy] = useState(false);
  const firstRef = useRef(null);

  const setField = (k) => (e) => {
    setForm((f) => ({ ...f, [k]: e.target.value }));
    if (errors[k]) setErrors((er) => ({ ...er, [k]: undefined }));
    setFormError(null);
  };

  const sendCode = async (e) => {
    e?.preventDefault();
    if (busy) return;
    setFormError(null);
    if (!identifier.trim()) { setErrors({ identifier: "Enter your username or email" }); firstRef.current?.focus(); return; }
    setBusy(true);
    try {
      const r = await requestPasswordReset(identifier);
      setReset(r);
      setForm({ code: "", password: "", confirm: "" });
      setErrors({});
      setStep("verify");
    } catch (err) {
      if (err.field) setErrors({ [err.field]: err.message });
      else setFormError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const submitReset = async (e) => {
    e.preventDefault();
    if (busy) return;
    const v = {};
    if (!/^\d{6}$/.test(form.code.trim())) v.code = "Enter the 6-digit code";
    const pwProblem = validateNewPassword(form.password);
    if (pwProblem) v.password = pwProblem;
    if (!v.password && form.confirm.toLowerCase() !== form.password.toLowerCase()) v.confirm = "Passwords do not match";
    setErrors(v);
    setFormError(null);
    if (Object.keys(v).length) return;
    setBusy(true);
    try {
      await resetPassword({ username: reset.username, code: form.code, newPassword: form.password });
      navigate("/login", {
        replace: true,
        state: { identifier: reset.username, notice: "Your password has been reset. Sign in with your new password." },
      });
    } catch (err) {
      setBusy(false);
      if (err.field === "code" || err.field === "password") setErrors({ [err.field]: err.message });
      else setFormError(err.message);
    }
  };

  return (
    <AuthLayout>
      <Link to="/login" className="auth-back"><LuArrowLeft aria-hidden="true" /> Back to sign in</Link>

      {step === "request" ? (
        <>
          <div className="auth-head">
            <h1>Reset your password</h1>
            <p>Enter your username or email and we'll send you a verification code.</p>
          </div>
          {formError && <div className="err" role="alert">{formError}</div>}
          <form className="auth-form" onSubmit={sendCode} noValidate>
            <label className="fld">
              <span>Username or email</span>
              <input
                ref={firstRef}
                autoComplete="username"
                autoCapitalize="none"
                spellCheck="false"
                autoFocus
                value={identifier}
                onChange={(e) => { setIdentifier(e.target.value); setErrors({}); setFormError(null); }}
                className={errors.identifier ? "invalid" : undefined}
                aria-invalid={errors.identifier ? true : undefined}
                aria-describedby={errors.identifier ? "fp-id-err" : undefined}
              />
              {errors.identifier && <span className="fld-err" id="fp-id-err">{errors.identifier}</span>}
            </label>
            <button type="submit" className="btn primary auth-submit" disabled={busy}>
              {busy ? <LuLoaderCircle className="spin" aria-hidden="true" /> : <LuMail aria-hidden="true" />}
              {busy ? "Sending…" : "Send verification code"}
            </button>
          </form>
        </>
      ) : (
        <>
          <div className="auth-head">
            <h1>Choose a new password</h1>
            <p>We sent a 6-digit code to <b>{reset.maskedEmail}</b>. It expires in {reset.expiresInMinutes} minutes.</p>
          </div>
          <div className="note demo-code" role="status">
            <span>Demo: email is simulated. Your code is</span> <code>{reset.demoCode}</code>
          </div>
          {formError && <div className="err" role="alert">{formError}</div>}
          <form className="auth-form" onSubmit={submitReset} noValidate>
            <label className="fld">
              <span>Verification code</span>
              <input
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                autoFocus
                value={form.code}
                onChange={(e) => setField("code")({ target: { value: e.target.value.replace(/\D/g, "") } })}
                className={`mono${errors.code ? " invalid" : ""}`}
                aria-invalid={errors.code ? true : undefined}
                aria-describedby={errors.code ? "fp-code-err" : undefined}
              />
              {errors.code && <span className="fld-err" id="fp-code-err">{errors.code}</span>}
            </label>
            <div className="fld">
              <label htmlFor="fp-new">New password</label>
              <PasswordInput
                id="fp-new"
                autoComplete="new-password"
                value={form.password}
                onChange={setField("password")}
                invalid={Boolean(errors.password)}
                describedBy={errors.password ? "fp-pw-err" : "fp-pw-hint"}
              />
              {errors.password
                ? <span className="fld-err" id="fp-pw-err">{errors.password}</span>
                : <span className="fld-hint" id="fp-pw-hint">{PASSWORD_RULES}</span>}
            </div>
            <div className="fld">
              <label htmlFor="fp-confirm">Confirm new password</label>
              <PasswordInput
                id="fp-confirm"
                autoComplete="new-password"
                value={form.confirm}
                onChange={setField("confirm")}
                invalid={Boolean(errors.confirm)}
                describedBy={errors.confirm ? "fp-confirm-err" : undefined}
              />
              {errors.confirm && <span className="fld-err" id="fp-confirm-err">{errors.confirm}</span>}
            </div>
            <button type="submit" className="btn primary auth-submit" disabled={busy}>
              {busy ? <LuLoaderCircle className="spin" aria-hidden="true" /> : <LuKeyRound aria-hidden="true" />}
              {busy ? "Saving…" : "Reset password"}
            </button>
          </form>
          <div className="auth-alt small">
            Didn't get it?{" "}
            <button type="button" className="linkish" onClick={() => sendCode()} disabled={busy}>Send a new code</button>
            {" · "}
            <button type="button" className="linkish" onClick={() => { setStep("request"); setErrors({}); setFormError(null); }}>Use a different account</button>
          </div>
        </>
      )}
    </AuthLayout>
  );
}
