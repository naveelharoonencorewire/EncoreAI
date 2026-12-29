import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { GeneratedAnswer, PermissionScope, SourceTablePage, TableSourceRef, TableSourceSnapshot } from '@nudge/shared';

function permitted(source: TableSourceSnapshot, scope: PermissionScope): boolean {
  return (
    source.tenantId === scope.tenantId &&
    scope.custIds.includes(source.customerId) &&
    source.categories.length > 0 &&
    source.categories.every((c) => scope.allowedCategories.includes(c))
  );
}

export function sourceRefs(answer: GeneratedAnswer | null, scope: PermissionScope): TableSourceRef[] {
  return (answer?.tableSnapshots ?? [])
    .filter((s) => permitted(s, scope))
    .map(({ id, title, table, asOf, capturedAt, rows }) => ({ id, title, table, asOf, capturedAt, rowCount: rows.length }));
}

export function publicAnswer(answer: GeneratedAnswer | null, scope: PermissionScope): GeneratedAnswer | null {
  if (!answer) return null;
  const { tableSnapshots: _private, tableSources: _refs, ...body } = answer;
  const refs = sourceRefs(answer, scope);
  return refs.length ? { ...body, tableSources: refs } : body;
}

export function tablePage(
  answer: GeneratedAnswer | null,
  sourceId: string,
  scope: PermissionScope,
  query: { offset?: unknown; filter?: unknown; sort?: unknown; direction?: unknown },
): SourceTablePage {
  const source = answer?.tableSnapshots?.find((s) => s.id === sourceId);
  if (!source || !permitted(source, scope)) throw new NotFoundException();
  const offsetText = query.offset ?? '0';
  const filter = query.filter ?? '';
  const direction = query.direction ?? 'asc';
  if (
    typeof offsetText !== 'string' ||
    !/^\d{1,8}$/.test(offsetText) ||
    typeof filter !== 'string' ||
    filter.length > 120 ||
    typeof direction !== 'string' ||
    !['asc', 'desc'].includes(String(direction))
  )
    throw new BadRequestException('Invalid table request');
  const offset = Number(offsetText);
  const sort = query.sort;
  if (sort !== undefined && (typeof sort !== 'string' || !source.columns.some((c) => c.id === sort)))
    throw new BadRequestException('Unknown column');
  const needle = filter.trim().toLocaleLowerCase();
  const rows = source.rows.filter(
    (r) =>
      !needle ||
      Object.values(r.cells).some((v) =>
        String(v ?? '')
          .toLocaleLowerCase()
          .includes(needle),
      ),
  );
  if (typeof sort === 'string')
    rows.sort((a, b) => {
      const av = a.sortValues?.[sort] ?? a.cells[sort],
        bv = b.sortValues?.[sort] ?? b.cells[sort];
      const compared =
        typeof av === 'number' && typeof bv === 'number'
          ? av - bv
          : String(av ?? '').localeCompare(String(bv ?? ''), undefined, { numeric: true });
      return (compared || a.id.localeCompare(b.id)) * (direction === 'desc' ? -1 : 1);
    });
  return {
    id: source.id,
    title: source.title,
    table: source.table,
    asOf: source.asOf,
    capturedAt: source.capturedAt,
    columns: source.columns,
    rows: rows.slice(offset, offset + 50),
    rowCount: rows.length,
    offset,
    nextOffset: offset + 50 < rows.length ? offset + 50 : null,
    partial: source.partial,
  };
}
