import { describe, expect, it } from 'vitest';
import { nearNamedProfile, webLookupQuestion } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import type { PipelineService } from '../src/pipeline/pipeline.service';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// a web profile of a company a letter or two off the one asked is put to the rep before it is served under the name asked

const PROFILE =
  'Wirton Systems is based in Vista, CA, and installs fire alarm and access control systems.\n\nLead with availability and project packages.';

class Profiled extends FakeLlmProvider {
  constructor(private readonly profile: string) {
    super();
  }
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): ReturnType<FakeLlmProvider['classify']> {
    const c = await super.classify(req);
    if (!/werton/i.test(req.text)) return c;
    return { ...c, intent: 'customer_briefing', requiresClarification: false, entities: { ...c.entities, customerName: 'Werton Systems' } };
  }
  override async industry(question: string): ReturnType<FakeLlmProvider['industry']> {
    const a = await super.industry(question);
    return { ...a, spoken: this.profile.replace(/\n+/g, ' '), written: this.profile };
  }
}

const scope = scopeFromToken('dana');

async function profiled(p: PipelineService, session: string) {
  const asked = await p.run(session, scope, 'How do I position us against Eaton at Werton Systems?', 'c1');
  expect(asked.clarificationQuestion).toBe(webLookupQuestion('Werton Systems'));
  return p.run(session, scope, 'yes', 'c2');
}

describe('a trade profile of a near-named company', () => {
  it('reads the near name from the opening subject or mid-sentence, and nothing for the name asked', () => {
    expect(nearNamedProfile('Werton Systems', PROFILE)).toBe('Wirton Systems');
    expect(nearNamedProfile('Adkins Systems', 'We cover the area. Wheelock gives Atkins Systems a wide range.')).toBe('Atkins Systems');
    expect(nearNamedProfile('Wirton Systems', PROFILE)).toBeNull();
    expect(nearNamedProfile('wirton systems', PROFILE)).toBeNull();
    expect(nearNamedProfile('Wirton Systems Co', PROFILE)).toBeNull();
    expect(nearNamedProfile('Werton Systems', `${PROFILE} Werton Systems also bid the job.`)).toBeNull();
    expect(nearNamedProfile('Superior Electric', 'Superior Electric is based in Vista, CA.')).toBeNull();
  });

  it('reads a profile that quotes the name asked as not the company found, or opens on another company of the same first word', () => {
    expect(
      nearNamedProfile(
        'Adkins Systems',
        'The published site identifies Atkins Systems, not "Adkins Systems", as based in Holly Springs, GA.',
      ),
    ).toBe('Atkins Systems');
    expect(
      nearNamedProfile('Adkins Systems', 'The published company is Atkins Systems, not "Adkins Systems." Its site gives Holly Springs.'),
    ).toBe('Atkins Systems');
    expect(nearNamedProfile('Adkins Systems', 'Adkins Printing is based in New Britain, CT, and prints election materials.')).toBe(
      'Adkins Printing',
    );
    expect(nearNamedProfile('Adkins Systems', 'Adkins Electrical Services is based in Loveland, CO.')).toBe('Adkins Electrical Services');
    expect(nearNamedProfile('Adkins Systems', 'Adkins Systems Inc is based in Loveland, CO, and "Adkins" is its founder.')).toBeNull();
    expect(nearNamedProfile('Adapta Controls', 'Adapta is based in Midvale, Utah, and builds control panels.')).toBeNull();
    expect(nearNamedProfile('Adapta Controls', 'Adapta Controls LLC is based in Midvale, Utah.')).toBeNull();
    expect(nearNamedProfile('Adapta', 'Adapta Controls is based in Midvale, Utah.')).toBeNull();
  });

  it('asks whether the company profiled is the one meant, naming it and its town', async () => {
    const r = await profiled(pipeline({ llm: new Profiled(PROFILE) }), 'near-ask');
    expect(r.outcome).toBe('clarify');
    expect(r.answer).toBeNull();
    expect(r.clarificationQuestion).toBe('Did you mean Wirton Systems in Vista, CA?');
  });

  it('serves the profile on a yes, led by the company it is about', async () => {
    const p = pipeline({ llm: new Profiled(PROFILE) });
    await profiled(p, 'near-yes');
    const r = await p.run('near-yes', scope, 'yes', 'c3');
    expect(r.outcome).toBe('answered');
    expect(r.answer?.written ?? '').toMatch(
      /^Wirton Systems in Vista, CA isn't one of your accounts, so this is from their published pages\./,
    );
    expect(r.answer?.written ?? '').not.toContain('Werton');
  });

  it('asks which company on a no and serves nothing', async () => {
    const p = pipeline({ llm: new Profiled(PROFILE) });
    await profiled(p, 'near-no');
    const r = await p.run('near-no', scope, 'no', 'c3');
    expect(r.outcome).toBe('clarify');
    expect(r.answer).toBeNull();
    expect(r.clarificationQuestion ?? '').toMatch(/^Which company did you mean\?/);
  });

  it('answers straight away when the profile is of the company asked', async () => {
    const same = PROFILE.replace('Wirton', 'Werton');
    const r = await profiled(pipeline({ llm: new Profiled(same) }), 'same');
    expect(r.outcome).toBe('answered');
    expect(r.answer?.written ?? '').toMatch(/^Werton Systems in Vista, CA isn't one of your accounts/);
  });
});
