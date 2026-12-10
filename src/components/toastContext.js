import { createContext } from "react";

// show(message) pops a toast; bump() increments `tick`, which pages use as a reload trigger.
export const ToastContext = createContext({ show: () => {}, bump: () => {}, tick: 0 });
