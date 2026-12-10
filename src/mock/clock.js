// Application clock. Time starts at the moment the demo data was captured and runs forward in real
// time from when the data was first loaded; the simulator can add an offset (like the original clock).
import meta from "./data/meta.json";

export const SEED_NOW_MS = Date.parse(meta.seed_now + "Z");
export const HOUR = 3600 * 1000;
export const DAY = 24 * HOUR;

export function nowMs(db) {
  return SEED_NOW_MS + (Date.now() - db.seeded_at) + (db.clock?.offset_ms ?? 0);
}

/** Naive UTC ISO timestamp (seconds), the format the original API used. */
export const iso = (ms) => new Date(ms).toISOString().slice(0, 19);
export const isoDate = (ms) => iso(ms).slice(0, 10);

/** Parses a naive UTC timestamp or a YYYY-MM-DD date into epoch ms. */
export const parseTs = (s) => (s ? Date.parse(s.length === 10 ? `${s}T00:00:00Z` : `${s}Z`) : null);

export const addDays = (dateStr, days) => isoDate(parseTs(dateStr) + days * DAY);
