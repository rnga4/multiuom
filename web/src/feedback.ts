import { toast } from "sonner";

let lastVibrationAt = 0;

export function notifySuccess(message: string, description?: string) {
  toast.success(message, description ? { description } : undefined);
}

export function notifyError(message: string, error?: unknown) {
  const description = error instanceof Error ? error.message : undefined;
  toast.error(message, description ? { description } : undefined);
}

export function vibrateForAction() {
  if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
    const now = Date.now();
    if (now - lastVibrationAt < 90) return;
    lastVibrationAt = now;
    navigator.vibrate(18);
  }
}
