import { useEffect, useState } from "react";
import { Route, Routes, useNavigate } from "react-router-dom";
import AuthProvider from "./auth/AuthProvider";
import { PublicOnly, RequireAuth } from "./auth/RouteGuards";
import Sidebar from "./components/layout/Sidebar";
import Topbar from "./components/layout/Topbar";
import { useAuth } from "./hooks/useAuth";
import { useToast } from "./hooks/useToast";
import { api } from "./lib/api";
import { getSidebarCollapsed, setSidebarCollapsed } from "./lib/session";
import meta from "./mock/data/meta.json";
import Admin from "./pages/Admin";
import Approvals from "./pages/Approvals";
import Dashboard from "./pages/Dashboard";
import Emails from "./pages/Emails";
import Exceptions from "./pages/Exceptions";
import ForgotPassword from "./pages/ForgotPassword";
import { Audit, Outbox } from "./pages/Logs";
import Login from "./pages/Login";
import Queue from "./pages/Queue";
import Simulator from "./pages/Simulator";
import TicketPage from "./pages/Ticket";

/** Public sign-in pages, and every application page behind RequireAuth. */
export default function App() {
  return (
    <AuthProvider>
      <Routes>
        <Route path="/login" element={<PublicOnly><Login /></PublicOnly>} />
        <Route path="/forgot-password" element={<PublicOnly><ForgotPassword /></PublicOnly>} />
        <Route path="/*" element={<RequireAuth><AppShell /></RequireAuth>} />
      </Routes>
    </AuthProvider>
  );
}

/** The signed-in application: sidebar, top bar and all AP pages (unchanged apart from auth wiring). */
function AppShell() {
  const { session, logout: signOut, switchUser } = useAuth();
  const me = session.user.username;
  const [users, setUsers] = useState([]);
  const [counts, setCounts] = useState({});
  const [clock, setClock] = useState(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(getSidebarCollapsed);
  const { tick, show } = useToast();
  const nav = useNavigate();

  useEffect(() => { api.get("/users").then(setUsers); }, [tick]);
  useEffect(() => { setSidebarCollapsed(collapsed); }, [collapsed]);
  useEffect(() => {
    Promise.all([
      api.get("/tickets?open_only=true&kind=INVOICE"),
      api.get("/approvals/mine"),
      api.get("/tickets?kind=EMAIL&status=TRACKED"),
      api.get("/clock"),
    ]).then(([open, appr, em, clk]) => {
      setCounts({
        mine: open.filter((t) => t.assigned_to === me && !["APPROVAL_PENDING", "RECEIPT_WAIT"].includes(t.status)).length,
        exceptions: open.filter((t) => ["EXCEPTION", "VENDOR_HOLD", "POSTED_ON_HOLD"].includes(t.status)).length,
        approvals: appr.filter((a) => a.approval.status === "PENDING").length,
        emails: em.length,
      });
      setClock(clk);
    }).catch(() => {});
  }, [me, tick]);

  const user = users.find((u) => u.username === me);
  const roles = user?.roles ?? [];
  const change = (u) => { switchUser(u); nav("/"); };
  // Clearing the session makes RequireAuth replace this page with /login; Back is bounced there too.
  const logout = async () => { await signOut(); show("You have been logged out"); };
  const toggleCollapse = () => setCollapsed((c) => !c);

  return (
    <div className={`app${menuOpen ? " nav-open" : ""}${collapsed ? " side-collapsed" : ""}`}>
      <Sidebar
        counts={counts}
        roles={roles}
        user={user}
        users={users}
        me={me}
        collapsed={collapsed}
        onToggleCollapse={toggleCollapse}
        onNavigate={() => setMenuOpen(false)}
        onChangeUser={(u) => { setMenuOpen(false); change(u); }}
        onLogout={() => { setMenuOpen(false); logout(); }}
      />
      <div className="nav-scrim" onClick={() => setMenuOpen(false)} aria-hidden="true" />
      <div className="main">
        <Topbar clock={clock} mailbox={meta.mailbox} onToggleMenu={() => setMenuOpen((o) => !o)} />
        <div className="content" key={me}>
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/queue" element={<Queue />} />
            <Route path="/mywork" element={<Queue mine />} />
            <Route path="/tickets/:id" element={<TicketPage user={user} />} />
            <Route path="/exceptions" element={<Exceptions />} />
            <Route path="/approvals" element={<Approvals user={user} />} />
            <Route path="/emails" element={<Emails />} />
            <Route path="/admin" element={<Admin user={user} />} />
            <Route path="/simulator" element={<Simulator />} />
            <Route path="/outbox" element={<Outbox />} />
            <Route path="/audit" element={<Audit />} />
          </Routes>
        </div>
      </div>
    </div>
  );
}
