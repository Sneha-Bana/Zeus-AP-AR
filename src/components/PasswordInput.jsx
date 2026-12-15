import { forwardRef, useState } from "react";
import { LuEye, LuEyeOff } from "react-icons/lu";

/** Password field with a Show/Hide toggle and a Caps Lock hint. Extra props go to the <input>. */
const PasswordInput = forwardRef(function PasswordInput({ invalid, describedBy, ...props }, ref) {
  const [visible, setVisible] = useState(false);
  const [caps, setCaps] = useState(false);
  const onKey = (e) => setCaps(Boolean(e.getModifierState?.("CapsLock")));
  return (
    <>
      <div className={`pw-wrap${invalid ? " invalid" : ""}`}>
        <input
          ref={ref}
          type={visible ? "text" : "password"}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          onKeyUp={onKey}
          onKeyDown={onKey}
          onBlur={() => setCaps(false)}
          {...props}
        />
        <button
          type="button"
          className="pw-toggle"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? "Hide password" : "Show password"}
          aria-pressed={visible}
          title={visible ? "Hide password" : "Show password"}
        >
          {visible ? <LuEyeOff aria-hidden="true" /> : <LuEye aria-hidden="true" />}
        </button>
      </div>
      {caps && <span className="fld-hint warn-text">Caps Lock is on</span>}
    </>
  );
});

export default PasswordInput;
