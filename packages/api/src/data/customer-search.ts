import type { CustomerRecord, CustomerSearchPage } from './data-provider';

function folded(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

export function customerSearchTerms(query: string): string[] {
  return query.trim().split(/\s+/).filter(Boolean);
}

// the fixtures search word by word and rank the same way as the SQL read
export function searchCustomerRecords(records: CustomerRecord[], query: string, offset: number, limit: number): CustomerSearchPage {
  const q = folded(query.trim());
  const words = customerSearchTerms(q);
  const rank = (customer: CustomerRecord): number => {
    if (!q) return 4;
    const name = folded(customer.name);
    const number = folded(customer.accountNumber ?? '');
    if (number === q) return 0;
    if (name === q) return 1;
    if (number.startsWith(q)) return 2;
    if (name.startsWith(q)) return 3;
    return 4;
  };
  const collator = new Intl.Collator('en', { sensitivity: 'base' });
  const found = records.filter((c) => words.every((word) => folded(`${c.name} ${c.accountNumber ?? ''}`).includes(word)));
  found.sort(
    (a, b) =>
      rank(a) - rank(b) ||
      collator.compare(a.name, b.name) ||
      collator.compare(a.accountNumber ?? '', b.accountNumber ?? '') ||
      a.custId - b.custId,
  );
  return { customers: found.slice(offset, offset + limit), hasMore: offset + limit < found.length };
}
