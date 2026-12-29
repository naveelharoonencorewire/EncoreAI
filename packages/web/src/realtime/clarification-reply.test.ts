import { describe, expect, it } from 'vitest';
import { replyToClarification } from './voice-controller';

describe('a spoken reply to "Did you mean …?"', () => {
  const one = ['Adkins Systems (Retrofitter)'];
  const two = ['Palmatier Electric', 'Palmetto Electric'];

  it('takes a yes as the only option', () => {
    expect(replyToClarification('yes', one)).toBe('Adkins Systems (Retrofitter)');
    expect(replyToClarification('I already said that, yes', one)).toBe('Adkins Systems (Retrofitter)');
  });

  it('takes the option the rep names', () => {
    expect(replyToClarification('Palmatier Electric please', two)).toBe('Palmatier Electric');
    expect(replyToClarification('the Adkins Systems one', one)).toBe('Adkins Systems (Retrofitter)');
  });

  it('passes on anything else as said, since a yes to two options picks neither', () => {
    expect(replyToClarification('yes', two)).toBe('yes');
    expect(replyToClarification('no, I meant Hatco', one)).toBe('no, I meant Hatco');
  });

  it('leaves the spoken name intact when spelled and digit versions are both offered', () => {
    const options = ['3 GALS INDUSTRIAL (account 10284)', 'THREE GALS INDUSTRIAL (account 10285)'];
    expect(replyToClarification('Three Gals Industrial', options)).toBe('Three Gals Industrial');
    expect(replyToClarification('option 2', options)).toBe('option 2');
  });
});
