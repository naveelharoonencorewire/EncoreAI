import { describe, it, expect } from 'vitest';
import type { PermissionScope } from '@nudge/shared';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { CacheService } from '../src/cache/cache.service';
import type { CustomerRecord, NudgeDataProvider } from '../src/data/data-provider';

// an account of the rep's with no answer row must not get ten lookalikes or a different company in its place

// the accounts with figures behind them, which are not the whole book
const ANSWERABLE: Array<[number, string]> = [
  [1, 'EMTECH ELECTRONIC SERVICES'],
  [2, 'COMTEC INDUSTRIES LTD'],
  [3, 'B/E AEROSPACE/EMTEQ'],
  [4, 'MTI CORPORATION'],
  [5, 'MTS SYSTEMS MS 212'],
  [6, 'TE CONNECTIVITY'],
  [7, 'FLANDERS ELECTRIC MOTOR SERVICE INC'],
];

// theirs, assigned, and carrying no row at all, which is a large share of a real book
const UNANSWERED: Array<[number, string]> = [
  [101, 'MTE CORPORATION'],
  [102, 'CHEMTECH SERVICES INC.'],
  [103, 'SANDERS ELECTRIC MOTOR SERVICE'],
  [104, 'AMTEC'],
];

const record = ([custId, name]: [number, string]): CustomerRecord => {
  const first = name.split(/\s+/)[0];
  return { custId, name, customerType: 'OEM', aliases: first.toLowerCase() === name.toLowerCase() ? [] : [first] };
};

const scope: PermissionScope = {
  tenantId: '1002',
  userId: 'u',
  displayName: 'R',
  roles: ['rep'],
  custIds: ANSWERABLE.map(([id]) => id),
  allowedCategories: [],
  assignedCount: ANSWERABLE.length + UNANSWERED.length,
  unansweredCustIds: UNANSWERED.map(([id]) => id),
};

const answerable = ANSWERABLE.map(record);
const unanswered = UNANSWERED.map(record);

function service(): EntityResolutionService {
  const data = {
    listCustomers: async (ids: number[]) => [...answerable, ...unanswered].filter((c) => ids.includes(c.custId)),
  } as unknown as NudgeDataProvider;
  return new EntityResolutionService(data, new CacheService());
}

describe('an account of theirs with no figures behind it', () => {
  it('is named rather than matched to a lookalike', async () => {
    const r = await service().resolve('MTE CORPORATION', scope);
    expect(r.status).toBe('no_figures');
    expect(r.customer?.name).toBe('MTE CORPORATION');
  });

  it('is recognised on the spoken path too, where the fallback would otherwise take it', async () => {
    const r = await service().resolve('CHEMTECH SERVICES INC.', scope, 'voice');
    expect(r.status).toBe('no_figures');
    expect(r.customer?.name).toBe('CHEMTECH SERVICES INC.');
  });

  it('still resolves normally when the answer layer does hold it', async () => {
    const r = await service().resolve('COMTEC INDUSTRIES LTD', scope);
    expect(r.status).toBe('resolved');
    expect(r.customer?.name).toBe('COMTEC INDUSTRIES LTD');
  });
});

describe('a typed name is never rescued by what it sounds like', () => {
  // a real company must never be answered about under another company's name
  it('does not answer about EMTECH when CHEMTECH was typed and is unknown', async () => {
    const narrow: PermissionScope = { ...scope, unansweredCustIds: [] };
    const r = await service().resolve('CHEMTECH SERVICES INC.', narrow);
    expect(r.status).toBe('none');
  });

  it('does not answer about FLANDERS when SANDERS was typed and is unknown', async () => {
    const narrow: PermissionScope = { ...scope, unansweredCustIds: [] };
    const r = await service().resolve('SANDERS ELECTRIC MOTOR SERVICE', narrow);
    expect(r.status).toBe('none');
  });

  it('leaves the spoken path its fallback, since a microphone really can mishear', async () => {
    const narrow: PermissionScope = { ...scope, unansweredCustIds: [] };
    const r = await service().resolve('Sanders Electric Motor Service', narrow, 'voice');
    expect(r.status).not.toBe('none');
  });
});

describe('an exact name beats one that merely contains it', () => {
  // any answerable account carrying the word must not be taken before the one actually named
  it('prefers the account named in full over an answerable one that only contains the word', async () => {
    const rows = [...answerable, record([8, 'NORTH AMTEC SUPPLY']), ...unanswered];
    const data = {
      listCustomers: async (ids: number[]) => rows.filter((c) => ids.includes(c.custId)),
    } as unknown as NudgeDataProvider;
    const wider: PermissionScope = { ...scope, custIds: [...scope.custIds, 8] };
    const r = await new EntityResolutionService(data, new CacheService()).resolve('AMTEC', wider);
    expect(r.status).toBe('no_figures');
    expect(r.customer?.name).toBe('AMTEC');
  });

  const withRows = (extra: CustomerRecord[]): EntityResolutionService => {
    const rows = [...answerable, ...extra, ...unanswered];
    const data = { listCustomers: async (ids: number[]) => rows.filter((c) => ids.includes(c.custId)) } as unknown as NudgeDataProvider;
    return new EntityResolutionService(data, new CacheService());
  };

  // the first word of an answerable name is only a short form of it, where the unanswered AMTEC is the whole name of another account
  it.each(['text', 'voice'] as const)('names the unanswered AMTEC rather than the answerable AMTEC SUPPLY, %s', async (channel) => {
    const wider: PermissionScope = { ...scope, custIds: [...scope.custIds, 8] };
    const r = await withRows([record([8, 'AMTEC SUPPLY'])]).resolve('AMTEC', wider, channel);
    expect(r.status).toBe('no_figures');
    expect(r.customer?.name).toBe('AMTEC');
  });

  it('names the unanswered AMTEC when it is heard as two words', async () => {
    const wider: PermissionScope = { ...scope, custIds: [...scope.custIds, 8] };
    const r = await withRows([record([8, 'AMTEC SUPPLY'])]).resolve('am tec', wider, 'voice');
    expect(r.status).toBe('no_figures');
    expect(r.customer?.name).toBe('AMTEC');
  });

  it('takes the account named in full when another answerable one only starts with it', async () => {
    const both: PermissionScope = { ...scope, custIds: [...scope.custIds, 8, 9], unansweredCustIds: [] };
    const r = await withRows([record([8, 'AMTEC SUPPLY']), record([9, 'AMTEC'])]).resolve('AMTEC', both);
    expect(r.status).toBe('resolved');
    expect(r.customer?.name).toBe('AMTEC');
  });

  it('still finds an account by the first word of its name when nothing has that whole name', async () => {
    const r = await service().resolve('COMTEC', scope);
    expect(r.status).toBe('resolved');
    expect(r.customer?.name).toBe('COMTEC INDUSTRIES LTD');
  });
});
