import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@xyflow/react/dist/style.css";
import "./styles/tokens.css";
import "./styles/layout.css";
import "./styles/graph.css";
import "./styles/views.css";
import "./styles/knowledge.css";
import "./styles/quickpad.css";
import "./styles/appearance.css";
import { App } from "./App";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
