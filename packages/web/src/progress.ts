export function newRequestId(): string {
  return typeof crypto?.randomUUID === 'function'
    ? crypto.randomUUID()
    : `r-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e9).toString(36)}`;
}
