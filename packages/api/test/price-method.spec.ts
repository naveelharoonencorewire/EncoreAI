import { describe, it, expect } from 'vitest';
import { TOPIC_GAPS } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline, router } from './support/pipeline';

const williams = { custId: 1, name: 'Williams Collective', customerType: 'Government' };

describe('the split across normal, agreement and override pricing', () => {
  it('gives each method its sales, its share and its own margin', async () => {
    const mix = await router().runPriceMethod({ customer: williams, scope: scopeFromToken('dana') });
    const fact = (key: string): string | null => mix.facts.find((f) => f.key === key)?.display ?? null;
    expect(fact('agreement_sales')).toBe('$830,000');
    expect(fact('agreement_share')).toBe('74.9%');
    expect(fact('agreement_margin')).toBe('23.0%');
    expect(fact('normal_margin')).toBe('34.0%');
  });

  it('drops a method with nothing on it rather than reporting a zero', async () => {
    // a zero reads as a finding, and "no agreement sales" is a different claim from "an agreement worth nothing"
    const mix = await router().runPriceMethod({
      customer: { custId: 165, name: 'Northgate Utilities', customerType: 'Utility' },
      scope: scopeFromToken('dana'),
    });
    const keys = mix.facts.map((f) => f.key);
    expect(keys).toContain('normal_sales');
    expect(keys).not.toContain('agreement_sales');
    expect(keys).not.toContain('override_sales');
  });

  it('is gated whole on the Pricing feed', async () => {
    const scope = { ...scopeFromToken('priya'), allowedCategories: ['Revenue' as const] };
    const mix = await router().runPriceMethod({ customer: williams, scope });
    expect(mix.facts).toEqual([]);
    const answer = new AnswerGenerationService(new FakeLlmProvider()).priceMethod(mix);
    expect(answer.written).toContain("sits in the Pricing feed, which your login doesn't have");
  });

  it('validates: every figure spoken traces to a served fact', async () => {
    const mix = await router().runPriceMethod({ customer: williams, scope: scopeFromToken('dana') });
    const answer = new AnswerGenerationService(new FakeLlmProvider()).priceMethod(mix);
    const v = new ValidationService().validatePriceMethod(answer, mix);
    expect(v.violations).toEqual([]);
  });
});

describe('an SPA question is answered and still says what it cannot rule on', () => {
  it('routes to the split and carries the caveat with it', async () => {
    const r = await pipeline().run('p1', scopeFromToken('dana'), 'is my SPA correct for Williams Collective', 'c1');
    expect(r.intent).toBe('price_method');
    expect(r.tool).toBe('GetPriceMethodMix');
    // the figures are held and the ruling on them is not, so this is a qualified answer, with part of it missing
    expect(r.outcome).toBe('partial');
    expect(r.answer?.written).toContain('$830,000');
    expect(r.answer?.written).toContain(TOPIC_GAPS.spa_arrangement.asked);
  });

  it('answers what is being overridden without claiming to name the lines', async () => {
    const r = await pipeline().run('p2', scopeFromToken('dana'), "what's being overridden for Williams Collective", 'c2');
    expect(r.intent).toBe('price_method');
    expect(r.answer?.written).toContain('$130,000');
    expect(r.answer?.written).toContain(TOPIC_GAPS.price_overrides.asked);
  });

  it('leaves a plain margin question with the pricing whispers', async () => {
    const r = await pipeline().run('p3', scopeFromToken('dana'), 'where should I be asking for more price at Williams Collective', 'c3');
    expect(r.intent).toBe('pricing');
  });
});
