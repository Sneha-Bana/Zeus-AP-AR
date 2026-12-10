export default function Topbar({ users, me, clock, mailbox, onChangeUser, onToggleMenu }) {
  return (
    <div className="top">
      <div className="row small muted">
        <button type="button" className="btn sm menu-toggle" onClick={onToggleMenu} aria-label="Open menu">☰</button>
        <span>Mailbox: {mailbox}</span>
        {clock && clock.offset_days > 0 && <span className="badge warn">Simulated clock +{clock.offset_days} days</span>}
      </div>
      <div className="who">
        <span className="small muted">Signed in as (SSO stand-in)</span>
        <select value={me} onChange={(e) => onChangeUser(e.target.value)} aria-label="Switch user">
          {users.map((u) => (
            <option key={u.username} value={u.username}>
              {u.name} — {u.roles.join(", ")}{u.entities.length ? ` (${u.entities.join(",")})` : ""}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}
