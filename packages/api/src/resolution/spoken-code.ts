// recognition spaces codes out, lowercases the prefix and writes "point" for the dot

export function normaliseSpokenCode(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\s+(?:point|dot)\s+/g, '.')
    .replace(/[,\s]+/g, '')
    .replace(/\.$/, '')
    .toUpperCase();
}

export function looksLikeCode(value: string): boolean {
  const v = normaliseSpokenCode(value);
  return v.length >= 3 && /\d/.test(v) && /^[A-Z0-9.-]+$/.test(v);
}
