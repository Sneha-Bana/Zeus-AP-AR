import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import ToastProvider from "./components/ToastProvider";
import MockDataProvider from "./mock/MockDataProvider";
import "./styles/styles.css";
import "./styles/responsive.css";
import "./styles/auth.css";

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <MockDataProvider>
      <BrowserRouter>
        <ToastProvider><App /></ToastProvider>
      </BrowserRouter>
    </MockDataProvider>
  </StrictMode>,
);
