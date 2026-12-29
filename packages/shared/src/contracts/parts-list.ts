// each part is its own search and a long paste would hold the rep for minutes
export const PARTS_MAX = 12;

const CATALOG = /[A-Z0-9][A-Z0-9./-]{3,}/i;

function catalogIn(segment: string): boolean {
  // a year is four digits and never a part, where 750-455 and 2904600 are
  return segment.split(/\s+/).some((w) => CATALOG.test(w) && /\d/.test(w) && (/[A-Za-z-]/.test(w) || w.replace(/\D/g, '').length >= 6));
}

export function partsListed(text: string): string[] {
  const segments = String(text ?? '')
    .split(/[;\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const parts = segments
    .filter(catalogIn)
    .map((s) => {
      // the instruction runs into the first part, so only the last sentence of a segment is the part
      const sentences = s.split(/(?<=[.?!:])\s+/);
      return sentences[sentences.length - 1].replace(/[.?!]+$/, '').trim();
    })
    .filter((s) => s.split(/\s+/).length <= 8);
  return parts.length >= 2 ? parts.slice(0, PARTS_MAX) : [];
}
