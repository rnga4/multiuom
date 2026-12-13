export type CsvCell = string | number | null | undefined;

export function downloadCsv(fileName: string, headers: string[], rows: CsvCell[][]): void {
  const encode = (cell: CsvCell) => {
    let value = cell === null || cell === undefined ? "" : String(cell);
    if (/^[\s]*[=+@]/.test(value) || /^[\s]*-(?!\d+(?:\.\d+)?$)/.test(value)) value = `'${value}`;
    return `"${value.replaceAll('"', '""')}"`;
  };
  const content = `\uFEFF${[headers, ...rows].map((row) => row.map(encode).join(",")).join("\r\n")}`;
  const url = URL.createObjectURL(new Blob([content], { type: "text/csv;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
