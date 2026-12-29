import { TRADE_FORM_MARKER } from '@nudge/shared';
import type { LlmProvider } from '../../src/llm/llm.provider';
import { NoResearchProvider } from '../../src/research/research.provider';
import type { ResearchProvider } from '../../src/research/research.provider';

// the web search a spec stands in for: the fake model's trade answer handed back as if searched, with no pages behind it
export function tradeSearchOver(llm: LlmProvider): ResearchProvider {
  const none = new NoResearchProvider();
  return {
    look: (req) => none.look(req),
    explain: async ({ question }) => {
      const said = await llm.industry(question);
      return { text: `${said.spoken}\n${TRADE_FORM_MARKER}\n${said.written}`, sources: [] };
    },
  };
}
