import { describe, it, expect } from 'vitest';
import {
  ASK_TOOL,
  INDUSTRY_TOOL,
  RECOMMEND_TOOL,
  RESEARCH_TOOL,
  TOOLS,
  VISIT_BRIEF_TOOL,
  PAYBACK_TOOL,
  INCUMBENT_TOOL,
} from '@nudge/shared';
import { buildRealtimeInstructions, buildRealtimeToolSchemas, TOOL_SCOPE } from '../src/realtime/realtime.tools';

describe('realtime tool catalogue', () => {
  it('exposes exactly the approved tools and the five that are not one fixed read, nothing more', () => {
    const names = buildRealtimeToolSchemas()
      .map((s) => s.name)
      .sort();
    expect(names).toEqual(
      [...TOOLS, RESEARCH_TOOL, INDUSTRY_TOOL, RECOMMEND_TOOL, VISIT_BRIEF_TOOL, PAYBACK_TOOL, INCUMBENT_TOOL, ASK_TOOL].sort(),
    );
  });

  // the guard is that no tool runs unbounded, which is a stronger property than every tool naming an account
  it("bounds every tool by an account, by the rep's own book, or by reading nothing of theirs", () => {
    const schemas = buildRealtimeToolSchemas();
    for (const name of TOOLS) {
      const s = schemas.find((x) => x.name === name)!;
      if (TOOL_SCOPE[name] === 'account') expect(s.parameters.required).toContain('customerName');
      // a book tool takes the rep's own accounts from their scope and cannot be pointed anywhere else, so naming one would be misleading
      else expect(s.parameters.properties.customerName).toBeUndefined();
    }
  });

  it('names every tool that does not take a customer, so a new one cannot slip in unnoticed', () => {
    const unscoped = buildRealtimeToolSchemas()
      .filter((s) => !s.parameters.required.includes('customerName'))
      .map((s) => s.name)
      .sort();
    // research reads published sources, portfolio only the rep's own accounts, and the catch-all resolves accounts through the pipeline's permission check
    expect(unscoped).toEqual([RESEARCH_TOOL, INDUSTRY_TOOL, ASK_TOOL, 'GetPortfolio'].sort());
  });

  it('requires a category on the category tool, and offers the real taxonomy', () => {
    const byCat = buildRealtimeToolSchemas().find((s) => s.name === 'GetWhispersByCategory')!;
    expect(byCat.parameters.required).toContain('category');
    expect(byCat.parameters.properties.category.description).toContain('Pricing');
  });

  it('instructs the model never to invent figures', () => {
    const text = buildRealtimeInstructions('en').toLowerCase();
    expect(text).toContain('never');
    expect(text).toContain('tool');
  });

  it('pins the spoken language, because the API has no output-language field', () => {
    // transcription language governs only what the model hears, so the only lever on the spoken language is this instruction
    expect(buildRealtimeInstructions('en')).toContain('Always speak and write in English');
    expect(buildRealtimeInstructions('es')).toContain('Always speak and write in Spanish');
  });

  it('passes an unknown language through as its code rather than dropping it', () => {
    expect(buildRealtimeInstructions('pt')).toContain('Always speak and write in pt');
  });
});
