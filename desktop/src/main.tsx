import React from "react";
import ReactDOM from "react-dom/client";
import { AppShell } from "@/components/AppShell";
import { LanguageProvider } from "@/lib/LanguageContext";
import "./globals.css";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <LanguageProvider>
      <AppShell />
    </LanguageProvider>
  </React.StrictMode>,
);
