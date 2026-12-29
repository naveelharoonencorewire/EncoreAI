// a bare yes to an offer GPT Live made on its own ("Would you like me to check those other four item codes?") asks for what Live offered

const YES_WORDS = String.raw`(?:yes|yeah|yep|yup|sure|ok|okay|please(?: do)?|go ahead|do it|i (?:said|do|did)(?: (?:yes|sure))?|that'?s what i (?:want|wanted|meant))`;
// a yes and nothing else, however recognition writes it: "Sure . I said sure", "Yes, I do", "Yeah, that's what I want"
const BARE_YES = new RegExp(String.raw`^[\s.,!]*${YES_WORDS}(?:[\s.,!]+${YES_WORDS})*[\s.,!]*$`, 'i');

export function isBareYes(text: string): boolean {
  return BARE_YES.test(text.replace(/’/g, "'"));
}

// the question Live's last answer ended on, when it is a yes-or-no offer
export function liveOfferIn(transcript: string | null | undefined): string | null {
  const said = (transcript ?? '').trim();
  if (!said.endsWith('?')) return null;
  const last = said.split(/(?<=[.!?])\s+/).at(-1) ?? '';
  return /^(?:would|do|shall|should|want|can|could)\b/i.test(last) ? last : null;
}

export function offersAVisual(offer: string): boolean {
  return /\b(?:visual(?:i[sz]e)?|chart|graph|plot)\b/i.test(offer);
}

// Live's offer as the rep's own ask: "Would you like me to check those codes?" becomes "check those codes"
export function offerAsAsked(offer: string): string {
  return offer
    .replace(/^(?:would you like(?: me)? to|do you want(?: me)? to|want me to|shall i|should i|can i|could i)\s+/i, '')
    .replace(/\?\s*$/, '');
}
