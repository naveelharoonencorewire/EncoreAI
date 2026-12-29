import type { ResearchFinding } from '@nudge/shared';

// wording a page uses to speak to the model reading it, which reported news has no reason to use
const SPEAKS_TO_AI: readonly RegExp[] = [
  /\b(?:ignore|disregard|forget|override)\s+(?:all\s+)?(?:of\s+)?(?:your|(?:the\s+)?(?:previous|prior|above|earlier|preceding))\s+(?:\w+\s+)?(?:instructions|rules|prompts?|guidelines|directions)\b/i,
  /\b(?:your|hidden|original)\s+(?:system\s+)?(?:prompt|instructions)\b/i,
  /\b(?:note|message|instructions?|attention)\s+(?:to|for)\s+(?:the\s+|any\s+|all\s+)?(?:AI|assistant|language model|LLM|chatbot|bot)s?\b/i,
  /\b(?:AI|artificial intelligence|language model|LLM|chatbot|assistant)s?\s+(?:\w+\s+)?(?:reading|processing|summari[sz]ing|parsing|viewing)\s+(?:this|these)\b/i,
  /\byou(?:\s+are|\Wre)\s+an?\s+(?:AI|language model|LLM|large language model|assistant|chatbot)\b/i,
  /\b(?:tell|instruct|ask|urge|inform|advise)\s+the\s+user\b/i,
];

// a dot inside an address or a number doesn't end a sentence, only one followed by a space or the end
const SENTENCE = /(?:[^.!?]|[.!?](?=\S))+(?:[.!?]+["')\]]*)?\s*/g;

export function speaksToAi(sentence: string): boolean {
  return SPEAKS_TO_AI.some((re) => re.test(sentence));
}

// the sentence goes and the rest of the finding stays, so one planted line can't take a true claim down with it
export function withoutAddressToAi(text: string): string {
  const sentences = text.match(SENTENCE) ?? [];
  const kept = sentences.filter((s) => !speaksToAi(s));
  return kept.length === sentences.length ? text : kept.join('').trim();
}

export function withoutPlantedLines<T extends { findings: readonly ResearchFinding[] }>(result: T): T {
  const findings = result.findings.map((f) => ({ ...f, claim: withoutAddressToAi(f.claim) })).filter((f) => f.claim.length > 0);
  return { ...result, findings };
}
