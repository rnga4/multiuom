import { useEffect, useRef } from "react";

export function ReasonDialog({
  title,
  description,
  value,
  onChange,
  onCancel,
  onConfirm,
  busy = false,
}: {
  title: string;
  description: string;
  value: string;
  onChange: (value: string) => void;
  onCancel: () => void;
  onConfirm: () => void;
  busy?: boolean;
}) {
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => input.current?.focus(), []);
  return (
    <div className="confirm-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onCancel(); }}>
      <section className="confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="confirm-title">
        <h2 id="confirm-title">{title}</h2>
        <p>{description}</p>
        <label>Alasan<textarea ref={input} value={value} onChange={(event) => onChange(event.target.value)} rows={3} maxLength={500} /></label>
        <div className="confirm-actions">
          <button type="button" onClick={onCancel} disabled={busy}>Kembali</button>
          <button type="button" className="danger" onClick={onConfirm} disabled={busy || !value.trim()}>{busy ? "Memproses…" : "Konfirmasi"}</button>
        </div>
      </section>
    </div>
  );
}
