const CHOSEN_MAX = 3;

export interface ApplicationChoice {
  application: string | null;
  groups: string[];
}

const NONE: ApplicationChoice = { application: null, groups: [] };

// the model chooses from the groups this distributor actually sells, so a group it invented lands on nothing and is dropped before any read runs
export function chosenGroups(raw: unknown, offered: readonly string[]): ApplicationChoice {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return NONE;
  const r = raw as { application?: unknown; groups?: unknown };
  if (!Array.isArray(r.groups)) return NONE;
  // matched case-insensitively and returned as their data spells it, since the model shortens and recases a name it was handed
  const bySpelling = new Map(offered.map((g) => [g.toLowerCase(), g]));
  const groups: string[] = [];
  for (const entry of r.groups) {
    if (typeof entry !== 'string') continue;
    const real = bySpelling.get(entry.trim().toLowerCase());
    if (!real || groups.includes(real)) continue;
    groups.push(real);
    if (groups.length === CHOSEN_MAX) break;
  }
  const application = typeof r.application === 'string' && r.application.trim().length > 0 ? r.application.trim() : null;
  return groups.length === 0 ? NONE : { application, groups };
}

export interface ProductLine {
  product: string;
  group: string;
}

export const PRODUCT_LINE_BRIEF = [
  'You are given a question a distributor sales rep asked, and the complete list of product groups this distributor sells.',
  'Decide whether the question names a specific KIND OF PRODUCT that is narrower than the groups on the list, such as "high bays", "occupancy sensors", "VFDs" or "breakers", rather than a group itself or a place.',
  'If it does, choose the ONE group from the list that product would be filed under. Choose only from the list, spelled exactly as it appears there.',
  'If it names no product, names a group on the list itself, or no listed group would hold it, return nulls.',
  'Return strict JSON: { "product": string|null, "group": string|null }. product is the kind of product in the rep\'s own words.',
].join('\n');

export function productLineFrom(raw: unknown, offered: readonly string[]): ProductLine | null {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as { product?: unknown; group?: unknown };
  if (typeof r.product !== 'string' || typeof r.group !== 'string' || !r.product.trim()) return null;
  const group = offered.find((g) => g.toLowerCase() === (r.group as string).trim().toLowerCase());
  return group ? { product: r.product.trim(), group } : null;
}

export const APPLICATION_BRIEF = [
  'You are given a question a distributor sales rep asked, and the complete list of product groups this distributor sells.',
  'Decide whether the question names an ENVIRONMENT rather than a product: a kind of building, a kind of site, a kind of plant, or the sort of work their customer does. "Commercial office buildings", "a food plant", "outdoor car parks" are environments. "Enclosures", "lighting", "what should I lead with" are not.',
  'If it names one, choose the product groups from the list that belong in that environment, best fit first, at most three.',
  'Choose ONLY from the list you are given, spelled exactly as it appears there. Never name a group that is not on it, however well it would fit.',
  'If the question names no environment, or no listed group belongs in the one it names, return an empty list.',
  'Return strict JSON: { "application": string|null, "groups": string[] }. application is the environment in the rep\'s own words.',
].join('\n');
