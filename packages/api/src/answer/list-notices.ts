import {
  cappedNotice,
  groupViewNoun,
  partialNotice,
  PORTFOLIO_ROW_NOUN,
  portfolioRowsAreAccounts,
  rankedNotice,
  topNotice,
} from '@nudge/shared';
import type { AccountItemList, GroupPerformanceList, PortfolioResult, WhisperBundle } from '@nudge/shared';

export function portfolioNotice(result: PortfolioResult): string | null {
  if (!result.partial) return null;
  const noun = PORTFOLIO_ROW_NOUN[result.view];
  // only a list OF accounts or of quotes is counted, and never the stopped list, since the accounts held without figures are not all accounts that stopped
  return (portfolioRowsAreAccounts(result.view) && result.view !== 'stopped' && result.view !== 'group_stopped') ||
    result.view === 'open_quotes'
    ? partialNotice(result.entries.length, result.matched ?? result.accountsConsidered, noun, result.startAt, result.nextStartAt)
    : cappedNotice(noun);
}

export function itemsNotice(list: AccountItemList): string | null {
  return list.partial ? cappedNotice('items') : null;
}

export function groupsNotice(list: GroupPerformanceList): string | null {
  return list.partial ? topNotice(list.groups.length, list.inView ?? list.groupCount, groupViewNoun(list.view)) : null;
}

export function whispersNotice(bundle: WhisperBundle): string | null {
  if (bundle.total === undefined || bundle.whispers.length >= bundle.total) return null;
  // a briefing's top few have nothing left to fetch, and the paging notice for them is read out as "the rest isn't available here"
  if ((bundle.startAt ?? 1) === 1 && (bundle.nextStartAt ?? null) === null) return rankedNotice(bundle.whispers.length);
  return partialNotice(bundle.whispers.length, bundle.total, 'whispers', bundle.startAt ?? 1, bundle.nextStartAt ?? null);
}
