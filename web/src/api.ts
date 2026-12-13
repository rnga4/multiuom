type Tokens = { accessToken: string; refreshToken: string };

let access = localStorage.getItem("mu_access");
let refresh = localStorage.getItem("mu_refresh");

export function setTokens(t: Tokens | null) {
  access = t?.accessToken ?? null;
  refresh = t?.refreshToken ?? null;
  if (t) {
    localStorage.setItem("mu_access", t.accessToken);
    localStorage.setItem("mu_refresh", t.refreshToken);
  } else {
    localStorage.removeItem("mu_access");
    localStorage.removeItem("mu_refresh");
  }
}

export function hasToken() {
  return !!access;
}

async function request<T>(path: string, init: RequestInit, canRefresh: boolean): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: {
      // content-type hanya kalau ada body: Fastify menolak body JSON kosong (mis. void tanpa body)
      ...(init.body ? { "content-type": "application/json" } : {}),
      ...(access ? { authorization: `Bearer ${access}` } : {}),
      ...init.headers,
    },
  });

  // access token 15 menit: coba sekali dengan refresh token
  if (res.status === 401 && canRefresh && refresh) {
    const r = await fetch("/auth/refresh", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ refreshToken: refresh }),
    });
    if (r.ok) {
      setTokens(await r.json());
      return request<T>(path, init, false);
    }
    setTokens(null);
  }

  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((body as { error?: string }).error ?? `HTTP ${res.status}`);
  return body as T;
}

export const api = <T,>(path: string, init: RequestInit = {}) => request<T>(path, init, true);
