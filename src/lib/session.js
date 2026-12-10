// Signed-in user (the top-bar switcher stands in for SSO). Same storage key as the original app.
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

// Sign out: forget the stored user. There is no real auth yet, so the app falls back to the default user.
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
