import { afterEach, describe, expect, it, vi } from 'vitest';
import { scopeFromToken } from '../src/auth/permission';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { structuredBriefing, structuredBriefingFallback } from '../src/answer/structured-briefing';
import { OpenAiLlmProvider } from '../src/llm/openai-llm.provider';
import { router } from './support/pipeline';

const scope = scopeFromToken('dana');
afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.NUDGE_BRIEFING_SECTIONS;
});

async function sample() {
  const data = new MockDataProvider();
  const customer = (await data.listCustomers([1]))[0];
  const bundle = await router(data).run({ tool: 'GetCustomerBriefing', customer, category: null, scope });
  return { ...bundle, whispers: bundle.whispers.slice(0, 2) };
}

describe('structured evidence-backed briefings', () => {
  it('renders the supplied sections and keeps the evidence IDs', async () => {
    const bundle = await sample();
    const items = bundle.whispers.map((w) => ({ section: 'Sales and activity', text: w.text, evidenceId: w.id }));
    const answer = structuredBriefing({ spoken: `${bundle.customer.name}. ${items[0].text}`, items }, bundle);
    expect(answer?.written).toContain('### Sales and activity');
    expect(answer?.factualClaims).toHaveLength(2);
  });

  it('rejects an invented ID, an omitted row, and a number from a different evidence row', async () => {
    const bundle = await sample();
    const [a, b] = bundle.whispers;
    const make = (items: unknown[]) => ({ spoken: bundle.customer.name, items });
    const row = (text: string, evidenceId: string) => ({ section: 'Sales and activity', text, evidenceId });
    expect(structuredBriefing(make([row(a.text, 'invented'), row(b.text, b.id)]), bundle)).toBeNull();
    expect(structuredBriefing(make([row(a.text, a.id)]), bundle)).toBeNull();
    expect(structuredBriefing(make([row(`${a.text} $987654321`, a.id), row(b.text, b.id)]), bundle)).toBeNull();
    expect(structuredBriefing(make([row(a.text, a.id), row(a.text, a.id)]), bundle)).toBeNull();
  });

  it('falls back to grouped source rows without losing evidence', async () => {
    const bundle = await sample();
    const answer = structuredBriefingFallback(bundle);
    expect(answer.written).toContain('### ');
    for (const w of bundle.whispers) expect(answer.written).toContain(w.text);
  });

  it('rejects a figure taken from a different evidence row', async () => {
    const original = await sample();
    const bundle = {
      ...original,
      whispers: [
        { ...original.whispers[0], text: 'Annual sales were $120.' },
        { ...original.whispers[1], text: 'The order count was 37.' },
      ],
    };
    const [a, b] = bundle.whispers;
    const answer = structuredBriefing(
      {
        spoken: bundle.customer.name,
        items: [
          { section: 'Sales and activity', text: 'Annual sales were $120 across 37 orders.', evidenceId: a.id },
          { section: 'Orders and operations', text: b.text, evidenceId: b.id },
        ],
      },
      bundle,
    );
    expect(answer).toBeNull();
    const omitted = structuredBriefing(
      {
        spoken: bundle.customer.name,
        items: [
          { section: 'Sales and activity', text: 'There were annual sales.', evidenceId: a.id },
          { section: 'Orders and operations', text: b.text, evidenceId: b.id },
        ],
      },
      bundle,
    );
    expect(omitted).toBeNull();
  });

  it('asks the writer for sections and renders valid model output', async () => {
    process.env.NUDGE_BRIEFING_SECTIONS = 'on';
    const bundle = await sample();
    const items = bundle.whispers.map((w) => ({ section: 'Sales and activity', text: w.text, evidenceId: w.id }));
    const fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  spoken: `${bundle.customer.name}. ${items[0].text}`,
                  items,
                }),
              },
            },
          ],
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal('fetch', fetch);
    const provider = new OpenAiLlmProvider({ apiKey: 'test', fastModel: 'test', smartModel: 'test' });
    const answer = await provider.generate({ bundle, expedited: false });
    expect(answer.written).toContain('### Sales and activity');
    expect(JSON.parse(fetch.mock.calls[0][1].body).messages[0].content).toContain('evidenceId');
    // the model can only return an evidenceId it was shown, or every briefing falls back to the rows
    const shown = JSON.parse(fetch.mock.calls[0][1].body).messages[1].content as string;
    for (const w of bundle.whispers) expect(shown).toContain(`id=${w.id},`);
  });

  it('keeps the ids out of the ranked briefing the switch gives back', async () => {
    process.env.NUDGE_BRIEFING_SECTIONS = 'off';
    const bundle = await sample();
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ choices: [{ message: { content: '{}' } }] }), { status: 200 }));
    vi.stubGlobal('fetch', fetch);
    const provider = new OpenAiLlmProvider({ apiKey: 'test', fastModel: 'test', smartModel: 'test' });
    await provider.generate({ bundle, expedited: false }).catch(() => null);
    expect(JSON.parse(fetch.mock.calls[0][1].body).messages[1].content).not.toContain('id=');
  });
});
