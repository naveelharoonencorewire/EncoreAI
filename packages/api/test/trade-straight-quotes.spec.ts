import { describe, it, expect } from 'vitest';
import { TRADE_FORM_MARKER } from '@nudge/shared';
import type { IndustryDraft } from '@nudge/shared';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { CacheService } from '../src/cache/cache.service';
import type { ResearchProvider, TradeSearchResult } from '../src/research/research.provider';

const [OPEN, CLOSE, APOSTROPHE] = [0x201c, 0x201d, 0x2019].map((c) => String.fromCharCode(c));
const CURLY = new RegExp(`[${[0x2018, 0x2019, 0x201c, 0x201d].map((c) => String.fromCharCode(c)).join('')}]`);
const ASKED = `Ask them: ${OPEN}What${APOSTROPHE}s holding the project up?${CLOSE}`;

class Searched implements ResearchProvider {
  async look(): Promise<never> {
    throw new Error('not used');
  }
  async explain(): Promise<TradeSearchResult> {
    return { text: `Lead times are long. ${ASKED}\n${TRADE_FORM_MARKER}\nLead times are long.\n\n${ASKED}`, sources: [] };
  }
}

class Unsearched extends Searched {
  override async explain(): Promise<TradeSearchResult> {
    return null as unknown as TradeSearchResult;
  }
}

class CurlyTrade extends FakeLlmProvider {
  override async industry(): Promise<IndustryDraft> {
    return { spoken: `Lead times are long. ${ASKED}`, written: `Lead times are long.\n\n${ASKED}` };
  }
}

describe('a trade answer keeps the straight quotes every other line uses', () => {
  it('when it was searched', async () => {
    const a = await new AnswerGenerationService(new FakeLlmProvider(), new Searched(), new CacheService()).industry(
      'what about lead times',
    );
    expect(a.written).toContain(`Ask them: "What's holding the project up?"`);
    expect(a.spoken).not.toMatch(CURLY);
    expect(a.written).not.toMatch(CURLY);
  });

  it('when the search found nothing and the model answered alone', async () => {
    const a = await new AnswerGenerationService(new CurlyTrade(), new Unsearched(), new CacheService()).industry('what about lead times');
    expect(a.written).toContain(`Ask them: "What's holding the project up?"`);
    expect(a.spoken).not.toMatch(CURLY);
  });
});
