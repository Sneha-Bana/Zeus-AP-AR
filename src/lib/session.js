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
