export type ReceiptPaperWidth = "58" | "80";

const paperWidthStorageKey = "multi-uom.receipt-paper-width";

export function getReceiptPaperWidth(): ReceiptPaperWidth {
  try {
    return window.localStorage.getItem(paperWidthStorageKey) === "58" ? "58" : "80";
  } catch {
    return "80";
  }
}

export function saveReceiptPaperWidth(width: ReceiptPaperWidth) {
  try {
    window.localStorage.setItem(paperWidthStorageKey, width);
  } catch {
    // Printing still works with the selected width for this session.
  }
}

export function printReceipt(element: HTMLElement | null, width: ReceiptPaperWidth) {
  if (!element) return;
  element.classList.add("print-target");
  const root = document.documentElement;
  const previousWidth = root.dataset.receiptWidth;
  root.dataset.receiptWidth = width;
  const originalElementStyle = element.getAttribute("style");
  const measurementElements = Array.from(element.querySelectorAll<HTMLElement>(".print-controls, .receipt-print-only"));
  const originalDisplays = measurementElements.map((item) => item.style.display);
  const pageStyle = document.createElement("style");
  const receiptWidthMm = width === "58" ? 50 : 72;

  element.style.display = "block";
  element.style.width = `${receiptWidthMm}mm`;
  element.style.maxWidth = "none";
  element.style.margin = "0";
  element.style.padding = "0";
  element.style.border = "0";
  element.style.font = width === "58" ? "8pt/1.35 system-ui, sans-serif" : "9pt/1.35 system-ui, sans-serif";
  element.style.animation = "none";
  for (const item of measurementElements) {
    item.style.display = item.classList.contains("receipt-print-only") ? "flex" : "none";
  }
  const contentHeightMm = Math.ceil(element.getBoundingClientRect().height * (25.4 / 96) + 6);
  pageStyle.media = "print";
  pageStyle.textContent = `@page { size: ${width}mm ${contentHeightMm}mm; margin: 3mm; }`;
  document.head.append(pageStyle);

  let fallback: number | undefined;
  const cleanup = () => {
    element.classList.remove("print-target");
    if (originalElementStyle === null) element.removeAttribute("style");
    else element.setAttribute("style", originalElementStyle);
    for (const [index, item] of measurementElements.entries()) item.style.display = originalDisplays[index] ?? "";
    pageStyle.remove();
    if (previousWidth === undefined) delete root.dataset.receiptWidth;
    else root.dataset.receiptWidth = previousWidth;
    if (fallback !== undefined) window.clearTimeout(fallback);
    window.removeEventListener("afterprint", cleanup);
  };

  window.addEventListener("afterprint", cleanup, { once: true });
  fallback = window.setTimeout(cleanup, 120_000);
  try {
    window.print();
  } catch (error) {
    cleanup();
    throw error;
  }
}
