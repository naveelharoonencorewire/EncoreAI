import { describe, it, expect } from 'vitest';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { SalesToolRouter } from '../src/tools/sales-tools';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { PipelineService } from '../src/pipeline/pipeline.service';
import { ClassificationService } from '../src/classification/classification.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { ConversationStateStore } from '../src/conversation/state.store';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline as buildPipeline } from './support/pipeline';

// a name typed one letter short is not told it is outside the rep's access when the only close name in their book is the one meant

// the live model hands back the name as typed, where the offline fake picks out one capitalised word, so the classifier is stubbed to do what the model does
class AsTyped extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): ReturnType<FakeLlmProvider['classify']> {
    const c = await super.classify(req);
    const named = /Wiliams Collective/.exec(req.text)?.[0] ?? null;
    return { ...c, entities: { ...c.entities, customerName: named } };
  }
}

function build(): { pipeline: PipelineService; resolver: EntityResolutionService } {
  const data = new MockDataProvider();
  const cache = new CacheService();
  const llm = new FakeLlmProvider();
  const resolver = new EntityResolutionService(data, cache);
  const pipeline = new PipelineService(
    new ClassificationService(new AsTyped()),
    resolver,
    new SalesToolRouter(data, cache),
    new AnswerGenerationService(llm),
    new ValidationService(),
    new ConversationStateStore(),
  );
  return { pipeline, resolver };
}

describe('a typed name a letter out is offered back, never answered', () => {
  it('offers the one close account as a question', async () => {
    const r = await build().resolver.resolve('Wiliams Collective', scopeFromToken('dana'));
    expect(r.status).toBe('ambiguous');
    expect(r.candidates?.map((c) => c.name)).toEqual(['Williams Collective']);
  });

  it('matches the distinctive word typed alone', async () => {
    const r = await build().resolver.resolve('Wiliams', scopeFromToken('dana'));
    expect(r.candidates?.map((c) => c.name)).toEqual(['Williams Collective']);
  });

  it('leaves a short, distant or differently started name alone', async () => {
    const { resolver } = build();
    expect((await resolver.resolve('Wlms', scopeFromToken('dana'))).status).toBe('none');
    expect((await resolver.resolve('Waltham Collective', scopeFromToken('dana'))).status).toBe('none');
    expect((await resolver.resolve('Villiams Collective', scopeFromToken('dana'))).status).toBe('none');
    // two slips in a name under ten letters is too far to offer
    expect((await resolver.resolve('Wlliam', scopeFromToken('dana'))).status).toBe('none');
  });

  it('offers a long name two letters out, as a question', async () => {
    const r = await build().resolver.resolve('Wiliams Colective', scopeFromToken('dana'));
    expect(r.status).toBe('ambiguous');
    expect(r.candidates?.map((c) => c.name)).toEqual(['Williams Collective']);
  });

  it('takes a casual yes to did you mean', async () => {
    for (const yes of ['y', 'ya', 'yup', 'yea', 'correct', "that's the one"]) {
      const { pipeline } = build();
      await pipeline.run(`slip-${yes}`, scopeFromToken('dana'), "What were Wiliams Collective's sales last year?", 'c1');
      const r = await pipeline.run(`slip-${yes}`, scopeFromToken('dana'), yes, 'c2');
      expect(r.outcome, yes).toBe('answered');
      expect(r.resolvedCustomerName).toBe('Williams Collective');
    }
  });

  it('offers a near name given in reply to which customer, rather than giving up on it', async () => {
    // the live model reads a reply that is only a misspelled name as needing clarification, with no account in it
    class NoNameInReplies extends FakeLlmProvider {
      override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): ReturnType<FakeLlmProvider['classify']> {
        const c = await super.classify(req);
        if (/sales/i.test(req.text)) return { ...c, intent: 'revenue_facts', entities: { ...c.entities, customerName: null } };
        return { ...c, intent: 'clarification_required', requiresClarification: true, entities: { ...c.entities, customerName: null } };
      }
    }
    const pipeline = buildPipeline({ classifierLlm: new NoNameInReplies() });
    const s = scopeFromToken('dana');
    expect((await pipeline.run('reply', s, 'What were their sales last year?', 'c1')).outcome).toBe('clarify');
    expect((await pipeline.run('reply', s, 'hmm', 'c2')).outcome).toBe('clarify');
    const near = await pipeline.run('reply', s, 'wiliams colective', 'c3');
    expect(near.outcome).toBe('clarify');
    expect(near.clarificationQuestion).toMatch(/^Did you mean Williams Collective/);
    const yes = await pipeline.run('reply', s, 'ya', 'c4');
    expect(yes.outcome).toBe('answered');
    expect(yes.resolvedCustomerName).toBe('Williams Collective');
  });

  it('asks what they want about an account a yes has settled, and never says there is no account', async () => {
    class OnlyNames extends FakeLlmProvider {
      override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): ReturnType<FakeLlmProvider['classify']> {
        const c = await super.classify(req);
        return { ...c, intent: 'clarification_required', requiresClarification: true, entities: { ...c.entities, customerName: null } };
      }
    }
    const pipeline = buildPipeline({ classifierLlm: new OnlyNames() });
    const s = scopeFromToken('dana');
    await pipeline.run('bare', s, 'hmm', 'c1');
    await pipeline.run('bare', s, 'hmm', 'c2');
    expect((await pipeline.run('bare', s, 'wiliams colective', 'c3')).clarificationQuestion).toMatch(/^Did you mean Williams Collective/);
    const yes = await pipeline.run('bare', s, 'ya', 'c4');
    expect(yes.outcome).toBe('clarify');
    expect(yes.clarificationQuestion).toBe('What would you like to know about Williams Collective?');
    expect(yes.clarificationOptions).toEqual(['Briefing', 'Revenue opportunities', 'Operational concerns', 'Pricing', 'Trends']);
    const picked = await pipeline.run('bare', s, 'Operational concerns', 'c4b');
    expect(picked.outcome).toBe('answered');
    expect(picked.intent).toBe('operations');
    expect(picked.resolvedCustomerName).toBe('Williams Collective');
    // the name given in full after a did you mean is taken, never offered back as a guess at itself
    await pipeline.run('bare', s, 'hmm', 'c5');
    await pipeline.run('bare', s, 'wiliams colective', 'c6');
    const full = await pipeline.run('bare', s, 'williams collective', 'c7');
    expect(full.clarificationQuestion).toBe('What would you like to know about Williams Collective?');
  });

  it('counts a swapped pair of letters as one slip', async () => {
    const { resolver } = build();
    const swapped = await resolver.resolve('Willaims Collective', scopeFromToken('dana'));
    expect(swapped.candidates?.map((c) => c.name)).toEqual(['Williams Collective']);
    const both = await resolver.resolve('Wiliams Colletcive', scopeFromToken('dana'));
    expect(both.status).toBe('ambiguous');
    expect(both.candidates?.map((c) => c.name)).toEqual(['Williams Collective']);
  });

  it('offers a misspelled account typed on its own, rather than answering it from the trade', async () => {
    // the live model reads a bare misspelled name as needing an account, and its work reading then calls it a general question
    class BareName extends FakeLlmProvider {
      override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): ReturnType<FakeLlmProvider['classify']> {
        const c = await super.classify(req);
        const named = /colective/i.test(req.text) ? 'wiliams colective' : null;
        return { ...c, intent: 'clarification_required', requiresClarification: true, entities: { ...c.entities, customerName: named } };
      }
      async workReading(): Promise<'work'> {
        return 'work';
      }
    }
    const llm = new BareName();
    const pipeline = buildPipeline({ llm });
    const s = scopeFromToken('dana');
    const asked = await pipeline.run('alone', s, 'wiliams colective', 'c1');
    expect(asked.outcome).toBe('clarify');
    expect(asked.clarificationQuestion).toMatch(/^Did you mean Williams Collective/);
    expect(asked.clarificationOptions).toHaveLength(1);
    const yes = await pipeline.run('alone', s, 'yes', 'c2');
    expect(yes.clarificationQuestion).toBe('What would you like to know about Williams Collective?');
    // a question with no name in it is still answered from the trade
    const trade = await pipeline.run('trade', s, 'how do I sell more lighting controls', 'c1');
    expect(trade.outcome).toBe('answered');
  });

  it('takes "no, I meant" another account as that account, and answers the question first asked about it', async () => {
    for (const no of ['no, I meant Hollis Partners', 'no hollis partners', 'I meant Hollis Partners']) {
      const { pipeline } = build();
      const s = scopeFromToken('dana');
      expect((await pipeline.run(`no-${no}`, s, "What were Wiliams Collective's sales last year?", 'c1')).outcome).toBe('clarify');
      const r = await pipeline.run(`no-${no}`, s, no, 'c2');
      expect(r.outcome, no).toBe('answered');
      expect(r.resolvedCustomerName, no).toBe('Hollis Partners');
    }
  });

  it('offers back a misspelled account named in a correction', async () => {
    const { pipeline } = build();
    const s = scopeFromToken('dana');
    await pipeline.run('no-slip', s, "What were Wiliams Collective's sales last year?", 'c1');
    const r = await pipeline.run('no-slip', s, 'no, I meant holis partners', 'c2');
    expect(r.outcome).toBe('clarify');
    expect(r.clarificationQuestion).toMatch(/^Did you mean Hollis Partners/);
  });

  it('offers back a name misspelled in a sentence that the model corrected itself, and answers a name typed whole or in part', async () => {
    // the live model hands back the account's own name for a misspelling inside a sentence, so nothing reaches the typo pass
    class Corrects extends FakeLlmProvider {
      override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): ReturnType<FakeLlmProvider['classify']> {
        const c = await super.classify(req);
        const named = /wil+iams?|colective/i.test(req.text) ? 'Williams Collective' : c.entities.customerName;
        return { ...c, intent: 'customer_briefing', requiresClarification: false, entities: { ...c.entities, customerName: named } };
      }
    }
    const build = (): PipelineService => buildPipeline({ classifierLlm: new Corrects() });
    const s = scopeFromToken('dana');
    const p = build();
    const asked = await p.run('fixed', s, 'ok chat ima call on wiliams colective whachu got 4 me', 'c1');
    expect(asked.outcome).toBe('clarify');
    expect(asked.clarificationQuestion).toMatch(/^Did you mean Williams Collective \(/);
    expect(asked.clarificationOptions).toHaveLength(1);
    const yes = await p.run('fixed', s, 'ya', 'c2');
    expect(yes.outcome).toBe('answered');
    expect(yes.resolvedCustomerName).toBe('Williams Collective');
    // the first word spelt right is not the name typed whole, though it is the account's alias
    const firstRight = await build().run('first-right', s, 'ok chat ima call on williams colective whachu got 4 me', 'c1');
    expect(firstRight.clarificationQuestion).toMatch(/^Did you mean Williams Collective \(/);
    for (const said of ['ok chat ima call on williams collective whachu got 4 me', 'whats up with williams lately']) {
      const r = await build().run(`whole-${said}`, s, said, 'c1');
      expect(r.clarificationQuestion ?? '', said).not.toMatch(/Did you mean/);
      expect(r.resolvedCustomerName, said).toBe('Williams Collective');
    }
  });

  it('reads a name typed without its company form as typed whole, and a slip in a sentence as only near', async () => {
    const { resolver } = build();
    const s = scopeFromToken('dana');
    const singleton = { custId: 184, name: 'Singleton Company', customerType: 'Engineering', accountNumber: null };
    expect(await resolver.spelledOnlyNear('ok chat ima call on singleton co today', singleton, s)).toBeNull();
    expect((await resolver.spelledOnlyNear('ok chat ima call on singelton compnay today', singleton, s))?.name).toBe('Singleton Company');
    expect(await resolver.spelledOnlyNear('what did they buy last month', singleton, s)).toBeNull();
  });

  it('asks did you mean, and a yes answers the question first asked about that account', async () => {
    const { pipeline } = build();
    const asked = await pipeline.run('slip', scopeFromToken('dana'), "What were Wiliams Collective's sales last year?", 'c1');
    expect(asked.outcome).toBe('clarify');
    expect(asked.clarificationQuestion).toMatch(/^Did you mean Williams Collective/);
    const yes = await pipeline.run('slip', scopeFromToken('dana'), 'yes', 'c2');
    expect(yes.outcome).toBe('answered');
    expect(yes.resolvedCustomerName).toBe('Williams Collective');
  });
});
