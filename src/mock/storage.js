// localStorage persistence for the mock database, so changes survive a page refresh.
import { createSeedDb, DB_VERSION } from "./seed";

const KEY = "zeus-ap.mockdb";

export function loadDb() {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (raw) {
      const db = JSON.parse(raw);
      if (db && db.version === DB_VERSION) return db;
    }
  } catch {
    /* unreadable or blocked storage: start from the demo data */
  }
  return createSeedDb();
}

export function saveDb(db) {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(db));
    return true;
  } catch (e) {
    console.warn("Could not save demo data to localStorage", e);
    return false;
  }
}

export function clearDb() {
  try { window.localStorage.removeItem(KEY); } catch { /* ignore */ }
}
