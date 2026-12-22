import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@xterm/xterm/css/xterm.css";
import "./styles.css";
import App from "./App";
import { DetachedTerminal } from "./DetachedTerminal";

const detachedId = new URLSearchParams(window.location.search).get("detached");

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {detachedId ? <DetachedTerminal id={detachedId} /> : <App />}
  </StrictMode>,
);
