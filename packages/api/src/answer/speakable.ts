import { manufacturerOf } from '@nudge/shared';
import type { RecommendationBundle, SpokenItem } from '@nudge/shared';
import { looksLikeCode } from '../resolution/spoken-code';

const ISO_DATE = /\b(\d{4})-(\d{2})-(\d{2})\b/g;

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function speakDates(text: string): string {
  return text.replace(ISO_DATE, (whole, y: string, m: string, d: string) => {
    const month = MONTHS[Number(m) - 1];
    if (!month) return whole;
    const day = Number(d);
    if (day < 1 || day > 31) return whole;
    return `${day} ${month} ${y}`;
  });
}

// the category is the only speakable handle this data has, since ItemDescription equals ItemCode throughout
export function speakItemCodes(text: string, categories: ReadonlyMap<string, string>): string {
  const phrase = (code: string): string => {
    const category = categories.get(code);
    return category ? `a ${category} item` : 'one of their items';
  };
  return (
    text
      // "purchased item 176040 34 times" becomes "purchased a Lighting item 34 times"
      .replace(/\bitem\s+(\d{4,})\b/gi, (_w, code: string) => phrase(code))
      .replace(/:\s*(\d{4,})\b/g, (_w, code: string) => `: ${phrase(code)}`)
  );
}

// GPT Live spells out a name in capitals and reads its slash, so a capitalised word with a vowel is given as a word and a slash as a space
const CAPS_WORD = /\b[A-Z]{4,}\b/g;
const sayable = (word: string): boolean => /[AEIOUY]/.test(word);
export function speakableCaps(text: string): string {
  return text
    .replace(/\b([A-Z]{4,})\/([A-Z]{4,})\b/g, (whole, a: string, b: string) => (sayable(a) && sayable(b) ? `${a} ${b}` : whole))
    .replace(CAPS_WORD, (word) => (sayable(word) ? word.charAt(0) + word.slice(1).toLowerCase() : word))
    .replace(/ {2,}/g, ' ');
}

const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];

export function toSpeakable(text: string, categories: ReadonlyMap<string, string>): string {
  // dates first, since speakItemCodes looks for runs of four or more digits and would treat the year in "2025-02-07" as an item code
  return speakItemCodes(speakDates(text), categories);
}

// a place in the list tells a sentence about one item nothing, so "the second item" is just an item there
const nameless = (name: string): boolean => name === 'item' || ORDINALS.some((o) => name === `the ${o} item`);

const sameItem = (name: string): string => (nameless(name) ? 'the same item' : name.startsWith('the ') ? name : `the same ${name}`);

// an item with nothing to say of it but "item" is left out of the key item sentence, which already calls it a key item
const keyItem = (name: string): string =>
  nameless(name)
    ? 'at high volume'
    : `at high volume, ${name.startsWith('the ') ? name : `${/^[aeiou]/i.test(name) ? 'an' : 'a'} ${name}`}`;

// the same item and key item sentences name a code that can hold spaces, dots, slashes and a trailing (N) or (M), sometimes written twice
const ITEM_SENTENCES: { shape: RegExp; say: (name: string) => string }[] = [
  { shape: /the same item - (.+?), worth\b/gi, say: sameItem },
  { shape: /orders for (.+?), over the last year\b/gi, say: (name) => `orders for ${sameItem(name)}` },
  { shape: /at high volume:\s+(.+?)\.\s+They placed\b/gi, say: keyItem },
];

interface ItemMention {
  codes: string[];
  shown: string[];
  sentence: { shown: string; say: (name: string) => string } | null;
  // their key item and same item channels keep a product id or the code itself where the group would be
  groupless: boolean;
}

function itemMentions(text: string): ItemMention[] {
  const t = speakDates(text);
  const out: ItemMention[] = [];
  const taken: [number, number][] = [];
  for (const { shape, say } of ITEM_SENTENCES) {
    for (const m of t.matchAll(shape)) {
      const span = m[1].trim();
      const start = (m.index ?? 0) + m[0].indexOf(m[1]);
      taken.push([start, start + m[1].length]);
      const codes = [...new Set(span.split(/\s+-\s+/).map((c) => c.trim()))].filter((c) => c.length > 0);
      const bare = codes.map((c) => c.replace(/\s*\([A-Z]\)$/, ''));
      const shown = [...new Set([span, ...codes, ...bare].flatMap((c) => [`item ${c}`, c]))];
      out.push({ codes, shown, sentence: { shown: t.slice(m.index ?? 0, start + m[1].length).trim(), say }, groupless: true });
    }
  }
  for (const m of t.matchAll(/(?:\bitem\s+|:\s*)(\d{4,})\b/gi)) {
    const at = (m.index ?? 0) + m[0].length - m[1].length;
    if (taken.some(([a, b]) => at >= a && at < b)) continue;
    out.push({ codes: [m[1]], shown: [`item ${m[1]}`, m[1]], sentence: null, groupless: false });
  }
  return out;
}

export function itemCodesIn(text: string): string[] {
  return [...new Set(itemMentions(text).flatMap((m) => m.codes))];
}

export interface ShownItem {
  // every way the answer writes this item, each said the same way
  shown: string[];
  codes: string[];
  group: string | null;
  // a readable description or category the label already carries, said as it is
  name?: string | null;
}

// a description with a number in it is several words or written in lower case, and a code is one or two words in capitals
function isCode(text: string): boolean {
  return manufacturerOf(text) !== null || (looksLikeCode(text) && !/[a-z]/.test(text) && text.trim().split(/\s+/).length <= 2);
}

// an item label is the bare code or "Description (CODE)", and some descriptions are a code themselves
export function shownItem(label: string, code?: string | null): ShownItem {
  const m = label.match(/^(.*\S)\s*\(([^()]*)\)\s*$/);
  const before = (m ? m[1] : label).trim();
  const inside = m ? m[2].trim() : '';
  const codes = [inside, before, code ?? ''].filter((c) => c.length > 0 && isCode(c));
  return { shown: [label], codes, group: null, name: codes.includes(before) ? null : before };
}

// voice never reads a code, so an item is said by its maker and group and a repeat by its place in the list, and the code stays on screen
export function spokenItemNames(items: readonly ShownItem[]): string[] {
  const plain = items.map((it) => {
    const maker = it.codes.map((c) => manufacturerOf(c)).find((m) => m !== null)?.manufacturer ?? null;
    return it.name ? [maker, it.name].filter(Boolean).join(' ') : [maker, it.group, 'item'].filter(Boolean).join(' ');
  });
  const times = new Map<string, number>();
  for (const name of plain) times.set(name, (times.get(name) ?? 0) + 1);
  const seen = new Map<string, number>();
  return plain.map((name) => {
    if ((times.get(name) ?? 0) < 2) return name;
    const n = seen.get(name) ?? 0;
    seen.set(name, n + 1);
    return n < ORDINALS.length ? `the ${ORDINALS[n]} ${name}` : name;
  });
}

export function spokenItems(items: readonly ShownItem[]): SpokenItem[] {
  const said = spokenItemNames(items);
  return items.flatMap((it, i) => it.shown.filter((s) => s.trim().length > 0).map((shown) => ({ shown, said: said[i] })));
}

function escaped(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// a whisper names an item by its bare code, and the group it is filed under is the only other handle it has
export function whisperItems(
  whispers: readonly { text: string; productCategory: string | null; item?: { code: string; group: string | null } }[],
): SpokenItem[] {
  const seen = new Map<string, { item: ShownItem; sentences: { shown: string; say: (name: string) => string }[] }>();
  const add = (codes: string[], shown: string[], group: string | null, sentence: ItemMention['sentence']): void => {
    const key = codes[0].replace(/\s+/g, ' ');
    const held = seen.get(key) ?? { item: { shown: [], codes, group }, sentences: [] };
    held.item.shown = [...new Set([...held.item.shown, ...shown])];
    if (sentence && !held.sentences.some((s) => s.shown === sentence.shown)) held.sentences.push(sentence);
    seen.set(key, held);
  };
  for (const w of whispers) {
    if (w.item) add([w.item.code], [`item ${w.item.code}`, w.item.code], w.item.group, null);
    // a channel can keep a product id where the group would be, and that is no group to say
    const group = w.productCategory && !/^\d+$/.test(w.productCategory.trim()) ? w.productCategory : null;
    for (const m of itemMentions(w.text)) add(m.codes, m.shown, m.groupless ? null : group, m.sentence);
  }
  const held = [...seen.values()];
  const said = spokenItemNames(held.map((h) => h.item));
  return held.flatMap((h, i) => [
    ...h.item.shown.map((shown) => ({ shown, said: said[i] })),
    ...h.sentences.map((s) => ({ shown: s.shown, said: s.say(said[i]) })),
  ]);
}

// an item a title or a fact names by its label, said by its maker and group where the label is a code
export function namedItemsSaid(named: readonly { label: string; group: string | null }[]): SpokenItem[] {
  return spokenItems(named.map((n) => ({ ...shownItem(n.label), shown: [`item ${n.label}`, n.label], group: n.group })));
}

export function peerItemsSaid(bundle: RecommendationBundle): SpokenItem[] {
  const peers = spokenItems(
    (bundle.peerItems ?? []).map((i) => ({ shown: [`item ${i.code}`, i.code], codes: [i.code], group: bundle.line })),
  );
  return [...peers, ...whisperItems((bundle.whispers ?? []).map((text) => ({ text, productCategory: null })))];
}

// longest first, so "Lighting (LT-5521)" goes whole before its bare code could leave the group behind
export function itemsInWords(text: string, items: readonly SpokenItem[] | undefined): string {
  if (!items || items.length === 0) return text;
  let out = text;
  for (const it of [...items].sort((a, b) => b.shown.length - a.shown.length)) {
    // a code padded with runs of spaces in their data is read back with single ones
    const shown = escaped(it.shown.trim()).replace(/\s+/g, '\\s+');
    out = out.replace(new RegExp(`(?<![A-Za-z0-9])${shown}(?![A-Za-z0-9])`, 'g'), it.said);
  }
  return out;
}
