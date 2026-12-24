// Authentication service (mock). The UI talks only to the functions exported here, so swapping this file
// for real API calls (POST /auth/login, /auth/logout, /auth/password-reset...) needs no UI changes.
// Every function is async to match the shape a real API would have.
//
// Sessions: "Remember me" stores the session in localStorage for 30 days (survives closing the browser);
// otherwise it goes to sessionStorage for this tab only, expiring after 12 hours.
import { clearUser, setUser } from "../lib/session";
import { DEMO_ACCOUNTS } from "./mockCredentials";

const SESSION_KEY = "zeus-ap.auth.session";
const REMEMBERED_ID_KEY = "zeus-ap.auth.rememberedId";
const PASSWORDS_KEY = "zeus-ap.auth.passwords"; // demo password changes, stored as hashes
const ATTEMPTS_KEY = "zeus-ap.auth.attempts";
const RESET_KEY = "zeus-ap.auth.reset";

const REMEMBER_MS = 30 * 24 * 60 * 60 * 1000;
const SESSION_MS = 12 * 60 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const LOCKOUT_MS = 60 * 1000;
const RESET_CODE_MS = 10 * 60 * 1000;
const NETWORK_DELAY_MS = 350; // makes the loading state visible, as with a real request

export const PASSWORD_RULES = "At least 8 characters, with a letter and a number";

export class AuthError extends Error {
  constructor(message, field) {
    super(message);
    this.field = field; // "identifier" | "password" | "code" | undefined (form-level)
  }
}

// ---- storage helpers --------------------------------------------------------------------------------
const store = (kind) => {
  try { return kind === "local" ? window.localStorage : window.sessionStorage; } catch { return null; }
};
function readJson(kind, key, fallback) {
  try { const raw = store(kind)?.getItem(key); return raw ? JSON.parse(raw) : fallback; } catch { return fallback; }
}
function writeJson(kind, key, value) {
  try { store(kind)?.setItem(key, JSON.stringify(value)); } catch { /* storage unavailable */ }
}
function remove(kind, key) {
  try { store(kind)?.removeItem(key); } catch { /* storage unavailable */ }
}

const delay = () => new Promise((r) => setTimeout(r, NETWORK_DELAY_MS));
const norm = (s) => String(s ?? "").trim().toLowerCase();

function findAccount(identifier) {
  const id = norm(identifier);
  return DEMO_ACCOUNTS.find((a) => a.username === id || a.email === String(identifier ?? "").trim()) ?? null;
}

// Hash for passwords changed through the reset flow, so they are not kept as plain text. SHA-256 needs a
// secure context (https or localhost); a plain-http LAN address falls back to a simple non-crypto hash.
async function hash(text) {
  const subtle = globalThis.crypto?.subtle;
  if (subtle) {
    const buf = await subtle.digest("SHA-256", new TextEncoder().encode(text));
    return "sha256:" + [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return "fnv:" + h.toString(16);
}

async function passwordMatches(account, password) {
  const changed = readJson("local", PASSWORDS_KEY, {})[account.username];
  if (!changed) return password === account.password;
  return changed === await hash(password);
}

// ---- session ----------------------------------------------------------------------------------------
function profileOf(account) {
  return { username: account.username, name: account.name, email: account.email, roles: account.roles };
}

function createSession(account, remember) {
  const now = Date.now();
  const session = { user: profileOf(account), remember, issuedAt: now, expiresAt: now + (remember ? REMEMBER_MS : SESSION_MS) };
  remove(remember ? "session" : "local", SESSION_KEY);
  writeJson(remember ? "local" : "session", SESSION_KEY, session);
  setUser(account.username); // the mock data API acts as this user
  return session;
}

/** The current valid session, or null. Expired or tampered sessions are cleared. */
export function getSession() {
  for (const kind of ["session", "local"]) {
    const s = readJson(kind, SESSION_KEY, null);
    if (!s) continue;
    const account = s.user && findAccount(s.user.username);
    if (!account || !(s.expiresAt > Date.now())) { remove(kind, SESSION_KEY); continue; }
    return { ...s, user: profileOf(account) };
  }
  return null;
}

export const isAuthenticated = () => getSession() !== null;

// Keep the mock data API's acting user in step with a session restored after a refresh.
{
  const s = getSession();
  if (s) setUser(s.user.username);
}

// ---- sign in / out ----------------------------------------------------------------------------------
function lockState(username) {
  const all = readJson("local", ATTEMPTS_KEY, {});
  const rec = all[username] ?? { count: 0, lockedUntil: 0 };
  return { all, rec };
}

export async function login({ identifier, password, remember = false }) {
  await delay();
  if (!String(identifier ?? "").trim()) throw new AuthError("Enter your username or email", "identifier");
  if (!password) throw new AuthError("Enter your password", "password");

  const account = findAccount(identifier);
  // Same message for unknown user and wrong password, so the form does not reveal which accounts exist.
  const invalid = new AuthError("Incorrect username/email or password");
  if (!account) throw invalid;

  const { all, rec } = lockState(account.username);
  if (rec.lockedUntil > Date.now()) {
    const secs = Math.ceil((rec.lockedUntil - Date.now()) / 1000);
    throw new AuthError(`Too many failed attempts. Try again in ${secs} seconds or reset your password.`);
  }

  if (!(await passwordMatches(account, password))) {
    const count = rec.count + 1;
    if (count > MAX_ATTEMPTS) {
      all[account.username] = { count: 0, lockedUntil: Date.now() + LOCKOUT_MS };
      writeJson("local", ATTEMPTS_KEY, all);
      throw new AuthError(`Too many failed attempts. This account is locked for ${LOCKOUT_MS / 1000} seconds.`);
    }
    all[account.username] = { count, lockedUntil: 0 };
    writeJson("local", ATTEMPTS_KEY, all);
    const left = MAX_ATTEMPTS - count;
    invalid.message += left <= 2 ? `. ${left} attempt${left === 1 ? "" : "s"} left before a temporary lock.` : "";
    throw invalid;
  }

  delete all[account.username];
  writeJson("local", ATTEMPTS_KEY, all);
  if (remember) writeJson("local", REMEMBERED_ID_KEY, String(identifier).trim());
  else remove("local", REMEMBERED_ID_KEY);
  return createSession(account, remember);
}

export async function logout() {
  remove("local", SESSION_KEY);
  remove("session", SESSION_KEY);
  clearUser();
}

/** The demo "Switch user" menu (an SSO stand-in): moves the current session to another account. */
export function switchUser(username) {
  const current = getSession();
  const account = findAccount(username);
  if (!current || !account) return null;
  return createSession(account, current.remember);
}

/** Identifier saved by "Remember me", to pre-fill the sign-in form. */
export const getRememberedIdentifier = () => readJson("local", REMEMBERED_ID_KEY, "");

// ---- forgot password (simulated email) --------------------------------------------------------------
const maskEmail = (email) => email.replace(/^(.)(.*)(@.*)$/, (_m, a, b, c) => a + "•".repeat(Math.max(2, b.length)) + c);

/**
 * Step 1: issue a 6-digit reset code. A real backend would email it; the demo returns it so the page can
 * show it. Unknown accounts get an error here (a production API should answer the same either way).
 */
export async function requestPasswordReset(identifier) {
  await delay();
  if (!String(identifier ?? "").trim()) throw new AuthError("Enter your username or email", "identifier");
  const account = findAccount(identifier);
  if (!account) throw new AuthError("No account matches that username or email", "identifier");
  const code = String(Math.floor(100000 + Math.random() * 900000));
  writeJson("session", RESET_KEY, { username: account.username, code, expiresAt: Date.now() + RESET_CODE_MS, tries: 0 });
  return { username: account.username, maskedEmail: maskEmail(account.email), demoCode: code, expiresInMinutes: RESET_CODE_MS / 60000 };
}

export function validateNewPassword(pw) {
  if (!pw || pw.length < 8 || !/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return PASSWORD_RULES;
  return null;
}

/** Step 2: check the code and set the new password. Clears any lockout on the account. */
export async function resetPassword({ username, code, newPassword }) {
  await delay();
  const req = readJson("session", RESET_KEY, null);
  if (!req || req.username !== username) throw new AuthError("This reset request is no longer valid. Request a new code.");
  if (req.expiresAt < Date.now()) { remove("session", RESET_KEY); throw new AuthError("The code has expired. Request a new one."); }
  if (!/^\d{6}$/.test(String(code ?? "").trim())) throw new AuthError("Enter the 6-digit code", "code");
  if (String(code).trim() !== req.code) {
    req.tries += 1;
    if (req.tries >= MAX_ATTEMPTS) { remove("session", RESET_KEY); throw new AuthError("Too many wrong codes. Request a new one."); }
    writeJson("session", RESET_KEY, req);
    throw new AuthError("That code is not correct", "code");
  }
  const problem = validateNewPassword(newPassword);
  if (problem) throw new AuthError(problem, "password");

  const pw = readJson("local", PASSWORDS_KEY, {});
  pw[username] = await hash(newPassword);
  writeJson("local", PASSWORDS_KEY, pw);
  const attempts = readJson("local", ATTEMPTS_KEY, {});
  delete attempts[username];
  writeJson("local", ATTEMPTS_KEY, attempts);
  remove("session", RESET_KEY);
  return { username };
}

/** Used by the cross-tab listener: true when a storage event concerns the session. */
export const isSessionStorageKey = (key) => key === null || key === SESSION_KEY;
