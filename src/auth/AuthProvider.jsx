import { useCallback, useEffect, useMemo, useState } from "react";
import * as auth from "./authService";
import { AuthContext } from "./authContext";

/**
 * Holds the signed-in session in React state. It re-checks the stored session when the tab regains focus,
 * when the page is restored from the back/forward cache, every minute (expiry), and when another tab
 * signs out (storage event), so a stale page never keeps showing protected data.
 */
export default function AuthProvider({ children }) {
  const [session, setSession] = useState(auth.getSession);
  // True after an explicit sign-out, so the next sign-in starts at the dashboard rather than the last page.
  const [signedOut, setSignedOut] = useState(false);

  const login = useCallback(async (creds) => {
    const s = await auth.login(creds);
    setSignedOut(false);
    setSession(s);
    return s;
  }, []);

  const logout = useCallback(async () => {
    await auth.logout();
    setSignedOut(true);
    setSession(null);
  }, []);

  const switchUser = useCallback((username) => {
    const s = auth.switchUser(username);
    if (s) setSession(s);
    return s;
  }, []);

  useEffect(() => {
    const recheck = () => {
      const s = auth.getSession();
      setSession((prev) => (prev?.user.username === s?.user.username && prev?.expiresAt === s?.expiresAt ? prev : s));
    };
    const onStorage = (e) => { if (auth.isSessionStorageKey(e.key)) recheck(); };
    const onVisible = () => { if (document.visibilityState === "visible") recheck(); };
    window.addEventListener("storage", onStorage);
    window.addEventListener("focus", recheck);
    window.addEventListener("pageshow", recheck);
    document.addEventListener("visibilitychange", onVisible);
    const timer = window.setInterval(recheck, 60 * 1000);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("focus", recheck);
      window.removeEventListener("pageshow", recheck);
      document.removeEventListener("visibilitychange", onVisible);
      window.clearInterval(timer);
    };
  }, []);

  const value = useMemo(() => ({ session, signedOut, login, logout, switchUser }), [session, signedOut, login, logout, switchUser]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
