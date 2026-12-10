import { useCallback, useEffect, useState } from "react";

/** Runs a loader on mount and whenever `deps` change; same contract as the original useLoad. */
export function useLoad(fn, deps = []) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  // `deps` is supplied by the caller, like the original hook; the loader re-runs when they change.
  const reload = useCallback(() => {
    setLoading(true);
    fn()
      .then((d) => { setData(d); setError(null); })
      .catch((e) => setError(String(e.message ?? e)))
      .finally(() => setLoading(false));
  }, deps); // eslint-disable-line react/use-memo, react-hooks/exhaustive-deps
  useEffect(() => { reload(); }, [reload]);
  return { data, error, loading, reload, setData };
}
