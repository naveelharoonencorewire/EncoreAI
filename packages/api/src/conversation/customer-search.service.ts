import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { ACCOUNT_SEARCH_PAGE_SIZE, ACCOUNT_SEARCH_QUERY_MAX } from '@nudge/shared';
import type { AccountSearchResponse, PermissionScope } from '@nudge/shared';
import { DATA_PROVIDER } from '../data/data-provider';
import type { NudgeDataProvider } from '../data/data-provider';
import { EntityContext } from '../data/entity-context.service';

const CACHE_TTL_MS = 30_000;
const CACHE_MAX = 200;

interface CachedPage {
  expiresAt: number;
  result: Promise<AccountSearchResponse>;
}

@Injectable()
export class CustomerSearchService {
  private readonly pages = new Map<string, CachedPage>();

  constructor(
    @Inject(DATA_PROVIDER) private readonly data: NudgeDataProvider,
    private readonly entities: EntityContext,
  ) {}

  async search(scope: PermissionScope, rawQuery: unknown = '', rawOffset: unknown = '0'): Promise<AccountSearchResponse> {
    if (typeof rawQuery !== 'string' || rawQuery.length > ACCOUNT_SEARCH_QUERY_MAX)
      throw new BadRequestException('Invalid customer search');
    if (typeof rawOffset !== 'string' || !/^\d{1,10}$/.test(rawOffset)) throw new BadRequestException('Invalid search offset');
    const offset = Number(rawOffset);
    if (offset > 2_147_483_647 - ACCOUNT_SEARCH_PAGE_SIZE) throw new BadRequestException('Invalid search offset');
    const query = rawQuery.trim().replace(/\s+/g, ' ');
    // only the accounts carrying Nudge figures, since an assigned account with no answer layer has nothing to say
    const ids = [...new Set(scope.custIds)].sort((a, b) => a - b);
    if (ids.length === 0) return { accounts: [], totalAccounts: 0, nextOffset: null };
    // a cached page is only reused for the same user, distributor, data source and the whole current assignment
    const key = createHash('sha256')
      .update(JSON.stringify([this.entities.current, scope.tenantId, scope.userId, ids, query.toLowerCase(), offset]))
      .digest('hex');
    const now = Date.now();
    const hit = this.pages.get(key);
    if (hit && hit.expiresAt > now) {
      this.pages.delete(key);
      this.pages.set(key, hit);
      return hit.result;
    }
    const entry: CachedPage = {
      expiresAt: now + CACHE_TTL_MS,
      result: this.data
        .searchCustomers(ids, query, offset, ACCOUNT_SEARCH_PAGE_SIZE)
        .then((page) => {
          const allowed = new Set(ids);
          entry.expiresAt = Date.now() + CACHE_TTL_MS;
          return {
            accounts: page.customers
              .filter((c) => allowed.has(c.custId))
              .slice(0, ACCOUNT_SEARCH_PAGE_SIZE)
              .map((c) => ({
                id: String(c.custId),
                name: c.name.trim() || c.accountNumber || 'Unnamed customer',
                accountNumber: c.accountNumber ?? null,
                customerType: c.customerType,
              })),
            totalAccounts: ids.length,
            nextOffset: page.hasMore ? offset + ACCOUNT_SEARCH_PAGE_SIZE : null,
          };
        })
        .catch((error: unknown) => {
          if (this.pages.get(key) === entry) this.pages.delete(key);
          throw error;
        }),
    };
    this.pages.delete(key);
    this.pages.set(key, entry);
    while (this.pages.size > CACHE_MAX) this.pages.delete(this.pages.keys().next().value!);
    return entry.result;
  }
}
