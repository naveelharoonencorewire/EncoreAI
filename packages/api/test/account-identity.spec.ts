import { describe, it, expect } from 'vitest';
import { identityLine, shownCustomerType, spokenIdentity } from '@nudge/shared';
import { ValidationService } from '../src/validation/validation.service';
import { PipelineService } from '../src/pipeline/pipeline.service';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';
import { withIdentity } from '../src/answer/identity-answer';
import { MockDataProvider } from '../src/data/mock-data.provider';

// a briefing that opens on the whispers never says which account was found

const brief = (text = 'Give me a briefing on Williams Collective', session = 'identity'): ReturnType<PipelineService['run']> =>
  pipeline().run(session, scopeFromToken('dana'), text, 'corr');

describe('a briefing says which account it found before it says anything about it', () => {
  it('names the account number, the type and what they buy, under the title', async () => {
    const r = await brief();
    const rows = (r.answer?.written ?? '').split('\n');
    expect(rows[0]).toContain('Williams Collective');
    expect(rows[1]).toContain('Account 209245-03');
    expect(rows[1]).toContain('Government');
    expect(rows[1]).toContain('buying ');
  });

  // the group read returns gaps too, ordered by sales, so an account buying fewer than three would have its gaps fill the line
  it('names only the groups the account buys, never a gap', async () => {
    const data = new MockDataProvider();
    const real = await data.getProductGroups(1);
    const [bought] = real.filter((g) => g.buying);
    data.getProductGroups = async () => [
      { ...bought, name: 'Control' },
      { ...bought, name: 'Lighting', buying: false, sales: null },
      { ...bought, name: 'Wire', buying: false, sales: null },
    ];
    const r = await pipeline({ data }).run('identity-gaps', scopeFromToken('dana'), 'Give me a briefing on Williams Collective', 'corr');
    const line = (r.answer?.written ?? '').split('\n')[1];
    expect(line).toContain('buying Control.');
    expect(line).not.toContain('Lighting');
    expect(line).not.toContain('Wire');
    expect(r.answer?.spoken ?? '').not.toMatch(/buying [^.]*(Lighting|Wire)/);
  });

  // the group tools hold their names back from a scope without Revenue, so the briefing does too
  it('names no groups to a scope without Revenue, and still names the account and its type', async () => {
    const dana = scopeFromToken('dana');
    const briefingOnly = { ...dana, allowedCategories: dana.allowedCategories.filter((c) => c !== 'Revenue') };
    const r = await pipeline().run('identity-no-revenue', briefingOnly, 'Give me a briefing on Williams Collective', 'corr');
    const line = (r.answer?.written ?? '').split('\n')[1];
    expect(line).toContain('Account 209245-03');
    expect(line).toContain('Government');
    expect(`${r.answer?.written ?? ''} ${r.answer?.spoken ?? ''}`).not.toContain('buying ');
  });

  it('leaves the account number out of what is spoken', async () => {
    const r = await brief();
    // a rep who is driving cannot write a number down, so hearing one is dead air
    expect(r.answer?.spoken ?? '').not.toContain('209245');
    expect(r.answer?.spoken ?? '').toContain('Government');
  });

  // the number carries digits, and every digit in an answer has to trace to something served
  it('does not read as an invented figure to the validator', async () => {
    const r = await brief();
    const v = new ValidationService().validate(r.answer!, {
      customer: { custId: 1, name: 'Williams Collective', customerType: 'Government' },
      category: null,
      identity: { accountNumber: '209245-03', customerType: 'Government', topGroups: [] },
      whispers: [],
      asOf: 'June 2025',
      partial: false,
    });
    expect(v.violations.filter((x) => x.includes('209245'))).toHaveLength(0);
  });

  it('does not read a digit in a product group or a type as an invented figure', () => {
    const bundle = {
      customer: { custId: 1, name: 'Acme Glass', customerType: 'OEM-Glass 2000' },
      identity: { accountNumber: '4410', customerType: 'OEM-Glass 2000', topGroups: ['Sow Sowa Soow 600v Cord & Cable', 'Lighting'] },
      category: null,
      whispers: [],
      asOf: 'June 2025',
      partial: false,
    };
    const answer = (written: string) => ({ spoken: written, written, factualClaims: [], suggestedTalkingPoints: [] });
    const v = new ValidationService();
    const named = withIdentity(answer('Acme Glass: lead with Sow Sowa Soow 600v Cord & Cable and Lighting.'), bundle);
    expect(v.validate(named, bundle).violations).toEqual([]);
    const invented = withIdentity(answer('Acme Glass: they bought 600 reels of Sow Sowa Soow 600v Cord & Cable.'), bundle);
    expect(v.validate(invented, bundle).violations).toContain('unsupported number: 600');
  });

  it('says nothing at all when their record carries no account number', async () => {
    const r = await brief('Give me a briefing on Singleton Company', 'identity-none');
    expect(r.answer?.written ?? '').not.toContain('Account null');
    expect(r.answer?.written ?? '').not.toContain('Account undefined');
  });

  it('puts the name before the account number when the answer has no title', () => {
    const bundle = {
      customer: { custId: 1, name: 'Shelton Enterprises', customerType: 'Retrofitter' },
      identity: { accountNumber: '101', customerType: 'Retrofitter', topGroups: ['Plumbing Supplies', 'Lighting'] },
      category: null,
      whispers: [],
      asOf: 'June 2025',
      partial: false,
    };
    const answer = (written: string) => ({ spoken: 'Lead with Lighting.', written, factualClaims: [], suggestedTalkingPoints: [] });
    const headed = withIdentity(answer('Shelton Enterprises: lead with revenue expansion and Lighting.\n- A gap in Lighting.'), bundle);
    expect(headed.written.split('\n').slice(0, 2)).toEqual([
      'Shelton Enterprises: lead with revenue expansion and Lighting.',
      'Account 101, Retrofitter, buying Plumbing Supplies and Lighting.',
    ]);
    const bare = withIdentity(answer('Lead with revenue expansion and Lighting.\n- A gap in Lighting.'), bundle);
    expect(bare.written.split('\n')[0]).toBe('Shelton Enterprises, account 101, Retrofitter, buying Plumbing Supplies and Lighting.');
    expect(bare.factualClaims).toContain('Shelton Enterprises, account 101, Retrofitter, buying Plumbing Supplies and Lighting.');
  });

  it('shows a type placeholder as nothing and an empty subtype without its dash', () => {
    expect(shownCustomerType('No Type Listed-')).toBeNull();
    expect(shownCustomerType('N/A')).toBeNull();
    expect(shownCustomerType('No Type Listed-Food Processing')).toBe('Food Processing');
    expect(shownCustomerType('OEM-')).toBe('OEM');
    expect(shownCustomerType('OEM-Air Handling')).toBe('OEM-Air Handling');
    expect(shownCustomerType('Retrofitter')).toBe('Retrofitter');
    expect(shownCustomerType(null)).toBeNull();
    const identity = { accountNumber: '56245', customerType: 'No Type Listed-', topGroups: ['Control', 'App Supply'] };
    expect(identityLine(identity)).toBe('Account 56245, buying Control and App Supply.');
    expect(spokenIdentity(identity)).toBe('buying Control and App Supply.');
  });

  // a category answer is already about a topic the rep named, so opening it with an identity line would be noise
  it('only opens a briefing, not every account answer', async () => {
    const r = await brief('What are the pricing concerns for Williams Collective', 'identity-cat');
    expect(r.answer?.written ?? '').not.toContain('Account 209245-03');
  });
});
