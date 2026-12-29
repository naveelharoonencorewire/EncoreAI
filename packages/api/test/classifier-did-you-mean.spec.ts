import { describe, expect, it } from 'vitest';
import type { Classification } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { nameOffered } from '../src/pipeline/words';
import { pipeline } from './support/pipeline';

// the classifier asks "did you mean" in its own words with no candidate, so the name it offers is held for a yes to confirm

const scope = scopeFromToken('dana');
const ASKED = 'lets look at that wiliams outfit';

class AsksDidYouMean extends FakeLlmProvider {
  constructor(private readonly offers: string) {
    super();
  }
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    if (req.text !== ASKED) return c;
    return {
      ...c,
      intent: 'clarification_required',
      entities: { ...c.entities, customerName: null },
      clarificationQuestion: `Did you mean ${this.offers}? If so, what would you like to look at for that account?`,
    };
  }
}

describe('the name offered', () => {
  it('reads the name out of the question and nothing after it', () => {
    expect(nameOffered('Did you mean Adam Incorporated? If so, what would you like to look at for that account?')).toBe(
      'Adam Incorporated',
    );
    expect(nameOffered('did you mean Williams Collective, the government account?')).toBe('Williams Collective');
    expect(nameOffered('Which customer would you like?')).toBeNull();
    expect(nameOffered(null)).toBeNull();
  });
});

describe('the pipeline', () => {
  it('offers one of their accounts as a button, and a yes confirms it', async () => {
    const p = pipeline({ classifierLlm: new AsksDidYouMean('Williams Collective') });
    const asked = await p.run('d1', scope, ASKED, 'c1');
    expect(asked.outcome).toBe('clarify');
    expect(asked.clarificationQuestion).toBe('Did you mean Williams Collective (Government)?');
    expect(asked.clarificationOptions).toEqual(['Williams Collective (Government)']);
    const yes = await p.run('d1', scope, 'yes', 'c2');
    expect(yes.clarificationQuestion).toBe('What would you like to know about Williams Collective?');
    expect(yes.clarificationOptions).toContain('Briefing');
  });

  it("keeps the model's own question where the name it offers is not one of theirs", async () => {
    const p = pipeline({ classifierLlm: new AsksDidYouMean('Nobody Anywhere Holdings') });
    const asked = await p.run('d2', scope, ASKED, 'c1');
    expect(asked.clarificationQuestion).toContain('Nobody Anywhere Holdings');
    expect(asked.clarificationOptions).toEqual([]);
  });
});
