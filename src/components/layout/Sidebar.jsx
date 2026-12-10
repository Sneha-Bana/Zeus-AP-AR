import { NavLink } from "react-router-dom";

const Count = ({ n }) => (n ? <span className="count">{n}</span> : null);

export default function Sidebar({ counts, roles, onNavigate }) {
  const canAudit = roles.includes("supervisor") || roles.includes("admin") || roles.includes("management");
  return (
    <aside className="side">
      <div className="logo"><div className="mark">AP</div><div><b>AP Automation</b><small>Zeus AP Invoice Processing</small></div></div>
      <nav onClick={onNavigate}>
        <NavLink to="/" end>Dashboard</NavLink>
        <div className="group">Work</div>
        <NavLink to="/mywork">My work <Count n={counts.mine} /></NavLink>
        <NavLink to="/queue">All invoices</NavLink>
        <NavLink to="/exceptions">Exception hub <Count n={counts.exceptions} /></NavLink>
        <NavLink to="/approvals">Approvals <Count n={counts.approvals} /></NavLink>
        <NavLink to="/emails">Tracked emails <Count n={counts.emails} /></NavLink>
        <div className="group">Control</div>
        <NavLink to="/outbox">Notifications</NavLink>
        {canAudit && <NavLink to="/audit">Audit trail</NavLink>}
        <NavLink to="/admin">Rules & configuration</NavLink>
        <div className="group">Demo</div>
        <NavLink to="/simulator">EBS & mailbox simulator</NavLink>
      </nav>
    </aside>
  );
}
