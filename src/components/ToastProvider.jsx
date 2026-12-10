import { useCallback, useEffect, useRef, useState } from "react";
import { ToastContext } from "./toastContext";

export default function ToastProvider({ children }) {
  const [msg, setMsg] = useState(null);
  const [tick, setTick] = useState(0);
  const timer = useRef(null);
  const show = useCallback((m) => {
    setMsg(m);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setMsg(null), 4200);
  }, []);
  const bump = useCallback(() => setTick((t) => t + 1), []);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return (
    <ToastContext.Provider value={{ show, bump, tick }}>
      {children}
      {msg && <div className="toast" role="status">{msg}</div>}
    </ToastContext.Provider>
  );
}
