// a custom scheme's URL.origin is "null", so the packaged app's origin is built from its protocol and host and the literal null is never allowed
export function canonicalOrigin(raw: string): string | null {
  try {
    if (raw !== raw.trim()) return null;
    const url = new URL(raw);
    if (
      !['http:', 'https:', 'capacitor:'].includes(url.protocol) ||
      !url.host ||
      url.username ||
      url.password ||
      (url.pathname !== '' && url.pathname !== '/') ||
      url.search ||
      url.hash
    ) {
      return null;
    }
    return url.protocol === 'capacitor:' ? `${url.protocol}//${url.host}` : url.origin;
  } catch {
    return null;
  }
}

// kept out of main so importing it does not start a server
export function corsOrigins(raw: string | undefined): string[] {
  const origins = (raw ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return [
    ...new Set(
      origins.map((origin) => {
        const canonical = canonicalOrigin(origin);
        if (!canonical) throw new Error(`Invalid NUDGE_CORS_ORIGINS entry: ${origin}`);
        return canonical;
      }),
    ),
  ];
}
