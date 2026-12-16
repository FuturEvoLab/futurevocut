import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { StudioApp } from "@hyperframes/studio";
import "@hyperframes/studio/styles.css";
import { FecShell } from "./shell";
import "./fec.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <FecShell>
      <StudioApp />
    </FecShell>
  </StrictMode>,
);
