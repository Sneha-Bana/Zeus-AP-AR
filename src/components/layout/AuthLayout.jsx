import { LuCircleCheck } from "react-icons/lu";

const POINTS = [
  "Mailbox intake, document splitting and data capture",
  "PO matching, GL coding and approval routing",
  "Exception hub, EBS posting and a full audit trail",
];

/** Two-panel frame for the sign-in and password-reset pages, in the sidebar's brand colours. */
export default function AuthLayout({ children }) {
  return (
    <div className="auth">
      <aside className="auth-brand">
        <div className="logo">
          <div className="mark">AP</div>
          <div className="logo-text"><b>AP Automation</b><small>Zeus AP Invoice Processing</small></div>
        </div>
        <div className="auth-pitch">
          <h2>Every supplier invoice, from inbox to EBS.</h2>
          <ul>
            {POINTS.map((p) => (
              <li key={p}><LuCircleCheck aria-hidden="true" /> <span>{p}</span></li>
            ))}
          </ul>
        </div>
        <small className="auth-foot">Demo environment · sign-in uses built-in test accounts</small>
      </aside>
      <main className="auth-main">
        <div className="auth-card card">{children}</div>
      </main>
    </div>
  );
}
