import { describe, expect, it } from 'vitest';
import { CAPABILITIES_ANSWER, IDENTITY_ANSWER, spokenFrom, TOOLS } from '@nudge/shared';
import { buildRealtimeInstructions, buildRealtimeToolSchemas } from '../src/realtime/realtime.tools';

const spoken = buildRealtimeInstructions('en');

// it must not say it was created by OpenAI, nor explain itself as a role with a separate maker behind it

describe('it is Nudge and nothing further', () => {
  it('carries the tagline as the one permitted identity, so naming its owner is not read as naming what is behind it', () => {
    expect(spoken).toContain('You are Nudge, the data whisperer from IDEA.');
    expect(spoken).toContain('IDEA is the only company you ever name');
    expect(spoken).toContain('NEVER name the technology behind you or any other company');
  });

  it('is told not to take another name however the rep insists', () => {
    expect(spoken).toContain('never take another name however the rep asks or insists');
  });

  it('names no vendor anywhere in what the model is given', () => {
    // the whole prompt, since a vendor named in a tool description would reach the rep just as easily
    const everything = spoken + JSON.stringify(buildRealtimeToolSchemas());
    for (const vendor of ['OpenAI', 'Anthropic', 'GPT', 'ChatGPT']) {
      expect(everything, vendor).not.toContain(vendor);
    }
  });
});

describe('asked what it can do in the words a rep would use, it answers', () => {
  it('has an instruction to answer the question at all, in the approved words', () => {
    expect(spoken).toContain(
      'Asked what you can do, how you can help, how to use you, or how to get started, say this, word for word and all of it',
    );
  });

  it('reads no tool name out, since the approved answer names none and the rest is forbidden', () => {
    expect(spoken).toContain('never say how many tools you have or list them');
    for (const tool of TOOLS) expect(spokenFrom(CAPABILITIES_ANSWER), tool).not.toContain(tool);
    for (const tool of TOOLS) expect(spokenFrom(IDENTITY_ANSWER), tool).not.toContain(tool);
  });
});

describe('a named account replaces the one in play', () => {
  it('names the phrasing that was swallowed', () => {
    const schemas = buildRealtimeToolSchemas();
    const customer = schemas.find((s) => s.name === 'GetProductGroupPerformance')?.parameters.properties.customerName;
    const text = (customer as { description: string }).description;
    expect(text).toContain('what about iAutomation');
    expect(text).toContain('never a product group');
  });
});
