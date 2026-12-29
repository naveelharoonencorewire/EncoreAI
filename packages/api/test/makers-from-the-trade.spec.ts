import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { Classification, GeneratedAnswer } from '@nudge/shared';
import { makersNotInTheirData, makersQuestionFor, splitBasis, splitSources, TRADE_ASIDE_HEADING } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import type { ClassifyInput, LlmProvider } from '../src/llm/llm.provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import type { ManufacturerItemRow } from '../src/data/data-provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// asked which makers to lead with where their data names none, the recommendation stays and makers from the trade follow in their own section

const TRADE_SAYS = 'Lutron and Acuity are known for lighting control.';

// codes the prefix map knows nobody behind, which is how the item data reads at most distributors
class NoMakers extends MockDataProvider {
  override async getGroupItemCodes(): Promise<ManufacturerItemRow[]> {
    return [
      { code: '7290', sales: 9000, accounts: 20 },
      { code: '7306', sales: 8000, accounts: 20 },
    ];
  }
}

class WithMakers extends MockDataProvider {
  override async getGroupItemCodes(): Promise<ManufacturerItemRow[]> {
    return [
      { code: 'SQD -A1', sales: 9000, accounts: 20 },
      { code: 'SIEM -B2', sales: 8000, accounts: 20 },
    ];
  }
}

class Recommending implements LlmProvider {
  private readonly inner = new FakeLlmProvider();
  readonly tradeAsked: string[] = [];
  async classify(input: ClassifyInput): Promise<Classification> {
    return {
      intent: 'recommendation',
      confidence: 0.9,
      candidateIntents: ['recommendation'],
      recommendedTool: null,
      entities: { customerName: 'Williams Collective', productName: 'Lighting' },
      requiresClarification: false,
      text: input.text,
    } as unknown as Classification;
  }
  industry: LlmProvider['industry'] = async (q) => {
    this.tradeAsked.push(q);
    return { spoken: TRADE_SAYS, written: TRADE_SAYS };
  };
  lineForApplication: LlmProvider['lineForApplication'] = (i) => this.inner.lineForApplication(i);
  recommend: LlmProvider['recommend'] = (i) => this.inner.recommend(i);
  generate: LlmProvider['generate'] = (i): Promise<GeneratedAnswer> => this.inner.generate(i);
}

const scope = scopeFromToken('dana');

async function asked(text: string, data = new NoMakers()) {
  const llm = new Recommending();
  const r = await pipeline({ llm, data }).run(randomUUID(), scope, text, 'c1');
  return { r, llm };
}

describe('makers asked for where their data names none', () => {
  it('keeps the recommendation, says their data records no maker, then names makers from the trade apart', async () => {
    const { r, llm } = await asked('Which manufacturers should I lead with on lighting for Williams Collective?');
    expect(r.intent).toBe('recommendation');
    const written = r.answer?.written ?? '';
    const said = makersNotInTheirData('Lighting');
    expect(written).toContain(`${said}\n\n${TRADE_ASIDE_HEADING}`);
    expect(written).toContain(TRADE_SAYS);
    expect(written.indexOf(said)).toBeGreaterThan(0);
    // what the screen shows, since it drops everything past the basis row
    const shown = splitBasis(splitSources(written).body).body;
    expect(shown).toContain(said);
    expect(shown).toContain(TRADE_SAYS);
    expect(r.answer?.spoken).toContain(said);
    expect(llm.tradeAsked).toEqual([makersQuestionFor('Lighting', 'Government')]);
    expect(llm.tradeAsked[0]).not.toContain('Williams');
  });

  it('is left alone where their data names makers for the line', async () => {
    const { r, llm } = await asked('Which manufacturers should I lead with on lighting for Williams Collective?', new WithMakers());
    expect(r.answer?.written ?? '').not.toContain(makersNotInTheirData('Lighting'));
    expect(llm.tradeAsked).toEqual([]);
  });

  it('is left alone where no maker is asked for', async () => {
    const { r, llm } = await asked('What should I sell Williams Collective in lighting?');
    expect(r.answer?.written ?? '').not.toContain(TRADE_ASIDE_HEADING);
    expect(llm.tradeAsked).toEqual([]);
  });

  it('answers the recommendation alone when the trade half fails', async () => {
    class Failing extends Recommending {
      override industry: LlmProvider['industry'] = async () => {
        throw new Error('trade down');
      };
    }
    const r = await pipeline({ llm: new Failing(), data: new NoMakers() }).run(
      randomUUID(),
      scope,
      'Which manufacturers should I lead with on lighting for Williams Collective?',
      'c1',
    );
    expect(r.outcome).toBe('answered');
    expect(r.answer?.written ?? '').not.toContain(TRADE_ASIDE_HEADING);
  });
});
