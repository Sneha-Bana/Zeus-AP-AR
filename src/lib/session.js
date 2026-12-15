// User the mock data API acts as. Sign-in is handled by src/auth/authService.js, which keeps this in
// step with the session (login, logout, refresh and the "Switch user" SSO stand-in). Same storage key as the original app.
const KEY = "dlpm.user";

function read() {
  try { return window.localStorage.getItem(KEY); } catch { return null; }
}

let currentUser = read() || "psharma";

export function getUser() {
  return currentUser;
}

export function setUser(u) {
  currentUser = u;
  try { window.localStorage.setItem(KEY, u); } catch { /* storage unavailable */ }
}

// Sign out: forget the stored user. The app is behind the sign-in page while signed out, so the default is
// never used to load data.
export function clearUser() {
  currentUser = "psharma";
  try { window.localStorage.removeItem(KEY); } catch { /* storage unavailable */ }
  return currentUser;
}

// Sidebar collapsed/expanded preference.
const SIDE_KEY = "ap.sidebarCollapsed";

export function getSidebarCollapsed() {
  try { return window.localStorage.getItem(SIDE_KEY) === "1"; } catch { return false; }
}

export function setSidebarCollapsed(v) {
  try { window.localStorage.setItem(SIDE_KEY, v ? "1" : "0"); } catch { /* storage unavailable */ }
}
