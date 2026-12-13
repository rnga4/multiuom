import { createRoot } from "react-dom/client";
import { Toaster } from "sonner";
import type { FormEvent, MouseEvent } from "react";
import App from "./App";
import "./styles.css";
import { vibrateForAction } from "./feedback";

function handleActionClick(event: MouseEvent<HTMLDivElement>) {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const control = target.closest("button, [role='button'], [role='tab'], [data-haptic]");
  if (!control || control.getAttribute("aria-disabled") === "true" || control.hasAttribute("disabled")) return;
  vibrateForAction();
}

function handleFormSubmit(event: FormEvent<HTMLDivElement>) {
  if (event.target instanceof HTMLFormElement) vibrateForAction();
}

createRoot(document.getElementById("root")!).render(
  <div className="app-interaction-scope" onClickCapture={handleActionClick} onSubmitCapture={handleFormSubmit}>
    <App />
    <Toaster position="top-right" richColors closeButton />
  </div>,
);
