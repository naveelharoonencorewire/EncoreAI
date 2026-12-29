import { describe, expect, it, vi } from 'vitest';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { CacheService } from '../src/cache/cache.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { TRADE_ANSWER_TTL_MS, tradeCacheKey } from '@nudge/shared';
import type { ResearchProvider, TradeSearchResult } from '../src/research/research.provider';

// a trade answer takes many seconds to search, so the same question asked a minute later is not searched fresh

function searching(result: TradeSearchResult | null): ResearchProvider & { calls: number } {
  const p = {
    calls: 0,
    look: async () => ({ findings: [], message: null }),
    explain: async () => {
      p.calls += 1;
      return result;
    },
  };
  return p;
}

const FOUND: TradeSearchResult = {
  text: 'Payback runs about two to four years.---WRITTEN---Payback runs about two to four years on the usual assumptions.',
  sources: [{ name: 'DOE', url: 'https://energy.gov/a' }],
};

const ASKED = 'What is the typical payback on upgrading to LED high bays in a warehouse?';

describe('a trade answer is held, since it carries nothing of theirs', () => {
  it('searches once and serves the second ask from what it held', async () => {
    const research = searching(FOUND);
    const answers = new AnswerGenerationService(new FakeLlmProvider(), research, new CacheService());
    const first = await answers.industry(ASKED);
    const again = await answers.industry(ASKED);
    expect(research.calls).toBe(1);
    expect(again.written).toBe(first.written);
  });

  // the same question typed differently is the same question, and a rep does not retype punctuation the same way twice
  it('reads past the punctuation and the capitals', () => {
    expect(tradeCacheKey('What is the payback on LED high bays?')).toBe(tradeCacheKey('what is the payback on led high bays'));
    expect(tradeCacheKey('  what   is the payback ')).toBe(tradeCacheKey('What is the payback'));
  });

  it('keeps a sign or a comparison that changes the requirement', () => {
    expect(tradeCacheKey('Which drive supports -10 V?')).not.toBe(tradeCacheKey('Which drive supports +10 V?'));
    expect(tradeCacheKey('Which drive supports -10 V?')).not.toBe(tradeCacheKey('Which drive supports 10 V?'));
    expect(tradeCacheKey('Is it rated to -40 C?')).not.toBe(tradeCacheKey('Is it rated to 40 C?'));
    expect(tradeCacheKey('a breaker > 100 A')).not.toBe(tradeCacheKey('a breaker < 100 A'));
    expect(tradeCacheKey('a breaker >= 100 A')).not.toBe(tradeCacheKey('a breaker > 100 A'));
    expect(tradeCacheKey('Is it rated to -40 C?')).toBe(tradeCacheKey('is it rated to minus 40 c'));
  });

  it('still reads a hyphen inside a model name as punctuation', () => {
    expect(tradeCacheKey('Is the S7-1200 still sold?')).toBe(tradeCacheKey('is the s7 1200 still sold'));
  });

  it('keeps two different questions apart', async () => {
    const research = searching(FOUND);
    const answers = new AnswerGenerationService(new FakeLlmProvider(), research, new CacheService());
    await answers.industry(ASKED);
    await answers.industry('What problems do food plants have with compressed air?');
    expect(research.calls).toBe(2);
  });

  // the key carries no rep and no distributor on purpose, which is true of nothing else cached here
  it('serves one distributor what another asked for, because there is nothing of theirs in it', async () => {
    const research = searching(FOUND);
    const shared = new CacheService();
    await new AnswerGenerationService(new FakeLlmProvider(), research, shared).industry(ASKED);
    await new AnswerGenerationService(new FakeLlmProvider(), research, shared).industry(ASKED);
    expect(research.calls).toBe(1);
  });

  // a search that failed once must not be pinned for a day, so only the searched answer is held
  it('does not hold the unsearched answer', async () => {
    const research = searching(null);
    const answers = new AnswerGenerationService(new FakeLlmProvider(), research, new CacheService());
    await answers.industry(ASKED);
    await answers.industry(ASKED);
    expect(research.calls).toBe(2);
  });

  it('lets go after a day', async () => {
    const research = searching(FOUND);
    const cache = new CacheService();
    const answers = new AnswerGenerationService(new FakeLlmProvider(), research, cache);
    await answers.industry(ASKED);
    const later = Date.now() + TRADE_ANSWER_TTL_MS + 1;
    vi.spyOn(cache, 'now').mockReturnValue(later);
    await answers.industry(ASKED);
    expect(research.calls).toBe(2);
  });
});
