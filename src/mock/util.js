/** Python-style "{:,.2f}" number formatting used in generated messages. */
export const fmtNum = (v) =>
  Number(v ?? 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Python-style "{:g}" for quantities. */
export const fmtG = (v) => String(Number(v));

export const MINUTE_MS = 60 * 1000;

export const round2 = (v) => Math.round((Number(v) + Number.EPSILON) * 100) / 100;

/** Python's round(v, digits): exact halves round to the even neighbour (531.25 -> 531.2). */
export function pyRound(v, digits = 0) {
  const f = 10 ** digits;
  const m = v * f;
  const r = Math.round(m);
  return (Math.abs(m % 1) === 0.5 ? 2 * Math.round(m / 2) : r) / f;
}

export const countBy = (items, keyFn) => {
  const out = {};
  for (const x of items) {
    const k = keyFn(x);
    out[k] = (out[k] ?? 0) + 1;
  }
  return out;
};

/** Counter(items).most_common(1)[0][0]: highest count, first seen wins ties. */
export function mostCommon(items) {
  const counts = new Map();
  for (const x of items) counts.set(x, (counts.get(x) ?? 0) + 1);
  let best = null, n = 0;
  for (const [k, v] of counts) if (v > n) { best = k; n = v; }
  return best;
}
