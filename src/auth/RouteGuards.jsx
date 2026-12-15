import { Navigate, useLocation } from "react-router-dom";
import { useAuth } from "../hooks/useAuth";

/**
 * Renders its children only when signed in; otherwise replaces the URL with /login. It remembers the page
 * to return to, unless the user just signed out on purpose (then the next sign-in opens the dashboard).
 * `replace` also means Back after sign-out lands here again and is bounced to /login.
 */
export function RequireAuth({ children }) {
  const { session, signedOut } = useAuth();
  const location = useLocation();
  if (!session) return <Navigate to="/login" replace state={signedOut ? undefined : { from: location }} />;
  return children;
}

/**
 * For the sign-in and password-reset pages: a signed-in user is sent into the app - to the page they first
 * asked for (kept by RequireAuth), else the dashboard. `replace` keeps /login out of the back-button history.
 */
export function PublicOnly({ children }) {
  const { session } = useAuth();
  const location = useLocation();
  if (session) {
    const from = location.state?.from;
    const to = from && from.pathname !== "/login" ? `${from.pathname}${from.search ?? ""}${from.hash ?? ""}` : "/";
    return <Navigate to={to} replace />;
  }
  return children;
}
