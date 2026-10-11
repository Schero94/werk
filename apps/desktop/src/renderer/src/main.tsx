import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { TooltipProvider } from "@/components/ui/tooltip";
import { showScrollbarsWhileScrolling } from "@/lib/scrollbars";
import { applyTheme } from "@/lib/theme";
import { App } from "./app/app";
import "./styles/index.css";

document.body.dataset.platform = window.rokura.platform;
applyTheme();
showScrollbarsWhileScrolling();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <TooltipProvider>
      <App />
    </TooltipProvider>
  </StrictMode>,
);
