export default function Topbar({ clock, mailbox, onToggleMenu }) {
  return (
    <div className="top">
      <div className="row small muted">
        <button type="button" className="btn sm menu-toggle" onClick={onToggleMenu} aria-label="Open menu">☰</button>
        <span>Mailbox: {mailbox}</span>
        {clock && clock.offset_days > 0 && <span className="badge warn">Simulated clock +{clock.offset_days} days</span>}
      </div>
    </div>
  );
}
