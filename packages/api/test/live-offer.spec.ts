import { describe, expect, it } from 'vitest';
import { isBareYes, liveOfferIn, offerAsAsked, offersAVisual } from '../src/pipeline/live-offer';

// replies and GPT Live answers as recognition and Live wrote them in the 18:34 microphone test

describe("a bare yes to GPT Live's own offer", () => {
  it.each(['Yes', 'Sure . I said sure', 'Yes, I do', "Yeah, that's what I want", 'Okay.'])('reads "%s" as a bare yes', (said) => {
    expect(isBareYes(said)).toBe(true);
  });

  it.each(['Yes, the green one', 'Yes, what about last year', 'No, thank you', "I wasn't asking for a chart"])(
    'reads "%s" as more than a yes',
    (said) => {
      expect(isBareYes(said)).toBe(false);
    },
  );

  it('finds the offer Live ended on, and asks for what it offered', () => {
    const said =
      "That's across five item codes, and the largest is T H H N one two W H T. Would you like me to check those other four item codes for their individual amounts?";
    const offer = liveOfferIn(said);
    expect(offer).toBe('Would you like me to check those other four item codes for their individual amounts?');
    expect(offersAVisual(offer!)).toBe(false);
    expect(offerAsAsked(offer!)).toBe('check those other four item codes for their individual amounts');
    expect(offersAVisual('Want me to visualize those two periods?')).toBe(true);
  });

  it('finds no offer when Live ended on a statement or on a question that is not an offer', () => {
    expect(liveOfferIn('They bought $687 of THHN12GRN.')).toBeNull();
    expect(liveOfferIn('Which one did you mean, white or green?')).toBeNull();
    expect(liveOfferIn(undefined)).toBeNull();
  });
});
