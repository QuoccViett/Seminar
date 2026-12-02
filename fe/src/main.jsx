import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import "./index.css";
import { themeVariables } from "./theme.js";

Object.entries(themeVariables).forEach(([name, value]) => {
  document.documentElement.style.setProperty(name, value);
});

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
