import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { RealtimeToolCallRequest } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { RealtimeService, changeInWords } from '../src/realtime/realtime.service';
import { checkSpoken } from '../src/realtime/spoken-check';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline, router } from './support/pipeline';

function voice(): RealtimeService {
  const data = new MockDataProvider();
  const cache = new CacheService();
  return new RealtimeService(
    new EntityResolutionService(data, cache),
    router(data, cache),
    new AnswerGenerationService(new FakeLlmProvider()),
    new ValidationService(),
  );
}

function call(name: string, args: RealtimeToolCallRequest['arguments']): RealtimeToolCallRequest {
  return { sessionId: randomUUID(), callId: 'c1', name, arguments: args };
}

const SIGNED_CHANGE = /change[^,\n]*?[:\s][-+]\$?\d/i;

describe('a change handed to voice says its direction in words rather than with a sign', () => {
  it('turns a signed change into down or up, keeping the digits', () => {
    expect(changeInWords('VAN ERT ELECTRIC COMPANY INC Year-over-year change: -$6,168,390')).toBe(
      'VAN ERT ELECTRIC COMPANY INC Year-over-year change: down $6,168,390',
    );
    expect(changeInWords('Change in percent: +4.0%')).toBe('Change in percent: up 4.0%');
    expect(changeInWords('Change in margin: -1.2 points')).toBe('Change in margin: down 1.2 points');
    expect(changeInWords('Sales change on September 2026: -0.9%')).toBe('Sales change on September 2026: down 0.9%');
  });

  it('turns each change in a line from the screen, and nothing else in it', () => {
    expect(changeInWords('REHLKO VMI-GEN1 - Change on last year -$1,211,680, Change in percent -12.5%, Sales $8,476,001')).toBe(
      'REHLKO VMI-GEN1 - Change on last year down $1,211,680, Change in percent down 12.5%, Sales $8,476,001',
    );
  });

  // a negative profit is a loss and not a fall, so only a figure labelled a change is touched
  it('leaves a signed figure that is not a change alone', () => {
    expect(changeInWords('Gross profit: -$1,204')).toBe('Gross profit: -$1,204');
    expect(changeInWords('Sales in the last 12 months, Oct 2025 to Sep 2026: $27,434,320')).toBe(
      'Sales in the last 12 months, Oct 2025 to Sep 2026: $27,434,320',
    );
  });

  it('still lets the grounding check match the figure said with its direction', () => {
    const served = [changeInWords('VAN ERT Year-over-year change: -$6,168,390')];
    expect(checkSpoken('Van Ert is down $6,168,390 on the year.', served).ok).toBe(true);
  });
});

describe('the declines on the voice path', () => {
  it('hands the model no signed change, from the figures or the lines on screen', async () => {
    const { result } = await voice().executeToolCall(scopeFromToken('dana'), call('GetPortfolio', { view: 'declines' }), randomUUID());
    expect(result.outcome).toBe('answered');
    expect(result.figures.some((f) => /change[^,\n]*?[:\s]down \$\d/i.test(f))).toBe(true);
    expect(result.figures.filter((f) => SIGNED_CHANGE.test(f))).toEqual([]);
    expect(result.spoken).not.toMatch(/-\$\d/);
  });

  // the page keeps its signs, only what is said changes
  it('keeps the sign on the typed answer', async () => {
    const r = await pipeline().run('d1', scopeFromToken('dana'), 'where am I losing business', 'c1');
    expect(r.answer?.written).toMatch(/-\$\d/);
  });
});
