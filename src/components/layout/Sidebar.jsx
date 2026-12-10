import { useEffect, useRef, useState } from "react";
import { NavLink } from "react-router-dom";
import {
  LuBell,
  LuCheck,
  LuChevronsUpDown,
  LuCircleCheckBig,
  LuClipboardList,
  LuFileText,
  LuFlaskConical,
  LuLayoutDashboard,
  LuLogOut,
  LuMail,
  LuPanelLeftClose,
  LuPanelLeftOpen,
  LuShieldCheck,
  LuSlidersHorizontal,
  LuTriangleAlert,
} from "react-icons/lu";

const Count = ({ n }) => (n ? <span className="count">{n}</span> : null);

const initials = (name = "") =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0].toUpperCase()).join("") || "?";

const titleCase = (s) => s.charAt(0).toUpperCase() + s.slice(1);

function Item({ to, icon: Icon, label, count, end, collapsed }) {
  return (
    <NavLink to={to} end={end} title={collapsed ? label : undefined} aria-label={label}>
      <Icon className="nav-icon" aria-hidden="true" />
      <span className="nav-label">{label}</span>
      <Count n={count} />
    </NavLink>
  );
}

function UserMenu({ user, users, me, collapsed, onChangeUser, onLogout }) {
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);


  const name = user?.name ?? me;
  const role = user?.roles?.map(titleCase).join(", ") ?? "";

  return (
    <div className={`user-menu${open ? " open" : ""}`} ref={ref}>
      {open && (
        <div className="user-pop" role="menu">
          <div className="user-pop-head">
            <div className="avatar lg">{initials(name)}</div>
            <div className="user-meta">
              <b>{name}</b>
              {user?.email && <small>{user.email}</small>}
              {role && <span className="role-chip">{role}</span>}
            </div>
          </div>

          {users.length > 1 && (
            <>
              <div className="pop-label">Switch user (SSO stand-in)</div>
              <div className="user-list">
                {users.map((u) => (
                  <button
                    key={u.username}
                    type="button"
                    className={`user-opt${u.username === me ? " current" : ""}`}
                    onClick={() => { setOpen(false); if (u.username !== me) onChangeUser(u.username); }}
                  >
                    <span className="avatar sm">{initials(u.name)}</span>
                    <span className="user-opt-text">
                      <span>{u.name}</span>
                      <small>{u.roles.join(", ")}{u.entities.length ? ` · ${u.entities.join(", ")}` : ""}</small>
                    </span>
                    {u.username === me && <LuCheck className="tick" aria-hidden="true" />}
                  </button>
                ))}
              </div>
            </>
          )}

          <div className="pop-foot">
            {confirming ? (
              <div className="logout-confirm">
                <span>Log out of AP Automation?</span>
                <div className="row-btns">
                  <button type="button" className="ghost" onClick={() => setConfirming(false)}>Cancel</button>
                  <button type="button" className="danger" onClick={() => { setOpen(false); onLogout(); }}>
                    <LuLogOut aria-hidden="true" /> Log out
                  </button>
                </div>
              </div>
            ) : (
              <button type="button" className="logout-btn" onClick={() => setConfirming(true)}>
                <LuLogOut aria-hidden="true" /> <span>Log out</span>
              </button>
            )}
          </div>
        </div>
      )}

      <button
        type="button"
        className="user-card"
        onClick={() => { setConfirming(false); setOpen((o) => !o); }}
        aria-haspopup="menu"
        aria-expanded={open}
        title={collapsed ? `${name} — account` : undefined}
      >
        <span className="avatar">
          {initials(name)}
          <i className="presence" aria-hidden="true" />
        </span>
        <span className="user-text">
          <b>{name}</b>
          <small>{role}</small>
        </span>
        <LuChevronsUpDown className="user-caret" aria-hidden="true" />
      </button>
    </div>
  );
}

export default function Sidebar({ counts, roles, user, users = [], me, collapsed, onToggleCollapse, onNavigate, onChangeUser, onLogout }) {
  const canAudit = roles.includes("supervisor") || roles.includes("admin") || roles.includes("management");
  const p = { collapsed };

  return (
    <aside className={`side${collapsed ? " collapsed" : ""}`}>
      <div className="side-head">
        <div className="logo">
          <div className="mark">AP</div>
          <div className="logo-text"><b>AP Automation</b><small>Zeus AP Invoice Processing</small></div>
        </div>
        <button
          type="button"
          className="collapse-btn"
          onClick={onToggleCollapse}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        >
          {collapsed ? <LuPanelLeftOpen /> : <LuPanelLeftClose />}
        </button>
      </div>

      <nav onClick={onNavigate}>
        <Item to="/" end icon={LuLayoutDashboard} label="Dashboard" {...p} />
        <div className="group"><span>Work</span></div>
        <Item to="/mywork" icon={LuClipboardList} label="My work" count={counts.mine} {...p} />
        <Item to="/queue" icon={LuFileText} label="All invoices" {...p} />
        <Item to="/exceptions" icon={LuTriangleAlert} label="Exception hub" count={counts.exceptions} {...p} />
        <Item to="/approvals" icon={LuCircleCheckBig} label="Approvals" count={counts.approvals} {...p} />
        <Item to="/emails" icon={LuMail} label="Tracked emails" count={counts.emails} {...p} />
        <div className="group"><span>Control</span></div>
        <Item to="/outbox" icon={LuBell} label="Notifications" {...p} />
        {canAudit && <Item to="/audit" icon={LuShieldCheck} label="Audit trail" {...p} />}
        <Item to="/admin" icon={LuSlidersHorizontal} label="Rules & configuration" {...p} />
        <div className="group"><span>Demo</span></div>
        <Item to="/simulator" icon={LuFlaskConical} label="EBS & mailbox simulator" {...p} />
      </nav>

      <UserMenu user={user} users={users} me={me} collapsed={collapsed} onChangeUser={onChangeUser} onLogout={onLogout} />
    </aside>
  );
}
