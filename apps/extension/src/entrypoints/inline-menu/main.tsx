import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import "../../ui/fonts";
import "../../ui/tokens.css";
import "../../ui/ui.css";
import { InlineMenu } from "../../content/InlineMenu";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <InlineMenu />
  </StrictMode>,
);
