// Thin JSON-over-HTTPS helper shared by the platform adapters. `fetchImpl` is injectable for tests.

export class UpstreamError extends Error {
  constructor(platform, status, detail) {
    super(`${platform} responded ${status}: ${detail}`);
    this.platform = platform;
    this.status = status;
  }
}

export async function requestJson(fetchImpl, platform, url, { method = 'GET', headers = {}, body, form } = {}) {
  const init = { method, headers: { Accept: 'application/json', ...headers } };
  if (form) {
    init.body = new URLSearchParams(form).toString();
    init.headers['Content-Type'] = 'application/x-www-form-urlencoded';
  } else if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers['Content-Type'] = 'application/json';
  }
  const res = await fetchImpl(url, init);
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (!res.ok) {
    // Platform error bodies never echo our tokens, but trim them so logs stay readable.
    const detail = data?.error?.message || data?.error_description || text.slice(0, 300);
    throw new UpstreamError(platform, res.status, detail);
  }
  return data;
}
