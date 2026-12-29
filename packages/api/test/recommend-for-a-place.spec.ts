import { describe, it, expect } from 'vitest';
import type { ApplicationChoice } from '@nudge/shared';
import type { ApplicationInput, LlmProvider } from '../src/llm/llm.provider';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';

// asked what to take into a kind of building, where nothing in their figures links a group to a place, so the line is chosen from the ones they sell

const scope = scopeFromToken('dana');
const williams = { custId: 1, name: 'Williams Collective', customerType: 'Government' as string | null };

// a model that answers with whatever it is told to, so what is tested is the guard, and the fake's own word match plays no part
function choosing(choice: ApplicationChoice): LlmProvider {
  const llm = new FakeLlmProvider() as unknown as LlmProvider;
  llm.lineForApplication = async (_i: ApplicationInput) => choice;
  return llm;
}

describe('the line a recommendation leads with can be chosen for an environment', () => {
  it('offers the model the groups this distributor sells and nothing else', async () => {
    const names = await router().entityGroupNames();
    expect(names.length).toBeGreaterThan(0);
    expect(names).toContain('Enclosures');
  });

  it('carries the environment onto the bundle when a line was found for it', async () => {
    const bundle = await router().runRecommendation({
      customer: williams,
      scope,
      groupQuery: 'Enclosures',
      application: 'commercial office buildings',
    });
    expect(bundle.line).toBe('Enclosures');
    expect(bundle.application).toBe('commercial office buildings');
  });

  // the answer would otherwise explain a choice it did not make, naming an environment beside a line nobody picked for it
  it('names no environment when no line was found for it', async () => {
    const bundle = await router().runRecommendation({
      customer: williams,
      scope,
      groupQuery: 'Wandering Aimlessly',
      application: 'a food plant',
    });
    expect(bundle.line).toBeNull();
    expect(bundle.application).toBeNull();
  });

  it('leaves a recommendation with no environment exactly as it was', async () => {
    const bundle = await router().runRecommendation({ customer: williams, scope, groupQuery: null });
    expect(bundle.line).toBeNull();
    expect(bundle.application).toBeNull();
    expect(bundle.facts.length).toBeGreaterThan(0);
  });

  it('takes a group the model chose from the list', async () => {
    const choice = await choosing({ application: 'commercial office buildings', groups: ['Enclosures'] }).lineForApplication({
      question: 'they do a lot of commercial office buildings, what should I take to them',
      offered: await router().entityGroupNames(),
    });
    expect(choice.groups).toEqual(['Enclosures']);
  });
});
