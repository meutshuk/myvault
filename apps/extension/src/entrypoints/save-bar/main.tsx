import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import "../../ui/fonts";
import "../../ui/tokens.css";
import "../../ui/ui.css";
import { SaveBar } from "../../content/SaveBar";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <SaveBar />
  </StrictMode>,
);
