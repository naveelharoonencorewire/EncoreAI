// a packaged app serves its interface locally and calls the hosted API, while a browser keeps relative URLs unless another API origin is set
export function apiUrl(path: string): string {
  const configured = import.meta.env.VITE_API_BASE_URL?.trim();
  if (!configured) return path;
  const base = new URL(configured);
  if (
    (base.protocol !== 'https:' && !(import.meta.env.DEV && base.protocol === 'http:')) ||
    base.username ||
    base.password ||
    base.pathname !== '/' ||
    base.search ||
    base.hash
  ) {
    throw new Error('VITE_API_BASE_URL must be an HTTPS origin without credentials, a path, query, or fragment.');
  }
  return new URL(path, base).href;
}

export function socketUrl(path: string): string {
  const url = new URL(apiUrl(path), window.location.href);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  return url.href;
}
