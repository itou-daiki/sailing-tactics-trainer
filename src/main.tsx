import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./dit-foundation.css";
import "./styles.css";
import "./training.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
