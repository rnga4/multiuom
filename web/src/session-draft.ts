interface DraftEnvelope<T> {
  version: 1;
  savedAt: number;
  value: T;
}

const draftLifetimeMs = 7 * 24 * 60 * 60 * 1000;

export function sessionDraftKey(userId: string, section: string): string {
  return `multi-uom:draft:v1:${userId}:${section}`;
}

export function readSessionDraft<T>(key: string, fallback: T): T {
  try {
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return fallback;
    const envelope = JSON.parse(raw) as Partial<DraftEnvelope<T>>;
    if (envelope.version !== 1 || typeof envelope.savedAt !== "number" || Date.now() - envelope.savedAt > draftLifetimeMs || envelope.value === undefined) {
      window.sessionStorage.removeItem(key);
      return fallback;
    }
    return envelope.value;
  } catch {
    return fallback;
  }
}

export function saveSessionDraft<T>(key: string, value: T): void {
  try {
    const envelope: DraftEnvelope<T> = { version: 1, savedAt: Date.now(), value };
    window.sessionStorage.setItem(key, JSON.stringify(envelope));
  } catch {
    // UI tetap berjalan jika penyimpanan sesi tidak tersedia atau penuh.
  }
}

export function clearSessionDraft(key: string): void {
  try {
    window.sessionStorage.removeItem(key);
  } catch {
    // Tidak perlu menghalangi aksi utama ketika storage tidak tersedia.
  }
}
