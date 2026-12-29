import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { AccountMention, CustomerRef, PermissionScope } from '@nudge/shared';
import type { NudgeDataProvider } from '../data/data-provider';

export async function validateAccountMentions(
  text: string,
  raw: unknown,
  scope: PermissionScope,
  data: NudgeDataProvider,
): Promise<CustomerRef[]> {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > 10 || typeof text !== 'string') throw new BadRequestException('Invalid account selections.');
  let end = 0;
  for (const m of raw as AccountMention[]) {
    if (
      !m ||
      !Number.isSafeInteger(m.custId) ||
      !Number.isSafeInteger(m.start) ||
      !Number.isSafeInteger(m.end) ||
      m.start < end ||
      m.end <= m.start ||
      m.end > text.length
    )
      throw new BadRequestException('Invalid account selections.');
    if (!scope.custIds.includes(m.custId)) throw new ForbiddenException('Account selection is not available.');
    end = m.end;
  }
  if (raw.length === 0) return [];
  const ids = [...new Set((raw as AccountMention[]).map((m) => m.custId))];
  const accounts = await data.listCustomers(ids);
  const selected: CustomerRef[] = [];
  for (const m of raw as AccountMention[]) {
    const account = accounts.find((a) => a.custId === m.custId);
    if (!account) throw new ForbiddenException('Account selection is not available.');
    if (
      text.slice(m.start, m.end) !== account.name ||
      /[\p{L}\p{N}]/u.test(text[m.start - 1] ?? '') ||
      /[\p{L}\p{N}]/u.test(text[m.end] ?? '')
    )
      throw new BadRequestException('An account selection was edited. Select it again.');
    if (!selected.some((a) => a.custId === account.custId))
      selected.push({
        custId: account.custId,
        name: account.name,
        customerType: account.customerType,
        accountNumber: account.accountNumber ?? null,
      });
  }
  return selected;
}

// the account open in the Accounts list, checked against their book before it is read
export async function validateAccountInView(raw: unknown, scope: PermissionScope, data: NudgeDataProvider): Promise<CustomerRef | null> {
  if (raw === undefined) return null;
  if (typeof raw !== 'number' || !Number.isSafeInteger(raw)) throw new BadRequestException('Invalid account selection.');
  if (!scope.custIds.includes(raw)) throw new ForbiddenException('Account selection is not available.');
  const [account] = await data.listCustomers([raw]);
  if (!account || account.custId !== raw) throw new ForbiddenException('Account selection is not available.');
  return { custId: account.custId, name: account.name, customerType: account.customerType, accountNumber: account.accountNumber ?? null };
}
