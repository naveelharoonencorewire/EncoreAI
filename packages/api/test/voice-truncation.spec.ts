import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { partialNotice } from '@nudge/shared';
import { buildRealtimeInstructions } from '../src/realtime/realtime.tools';
import { searchPrompt } from '../src/research/web-search';

// asked for all thirty accounts with five served, the model must not read out the rest made up

describe('a capped list says so', () => {
  it('states what it holds and what it does not', () => {
    const n = partialNotice(5, 30, 'accounts', 1, 6);
    expect(n).toContain('the first 5 of 30 accounts');
    expect(n).toContain('outside that range are NOT in it');
  });

  it('tells the model what to do rather than only what it has', () => {
    const n = partialNotice(5, 30, 'accounts', 1, 6);
    expect(n).toContain('Offer to go on');
    expect(n).toContain('Never name or describe one that is not listed');
  });

  // an offer to read the rest out fails if every call returns the same five
  it('names the number to send back rather than leaving it to be worked out', () => {
    expect(partialNotice(5, 30, 'accounts', 1, 6)).toContain('startAt set to 6');
    expect(partialNotice(5, 30, 'accounts', 6, 11)).toContain('startAt set to 11');
  });

  it('says where a continuation sits rather than calling it the first few', () => {
    const n = partialNotice(5, 30, 'accounts', 6, 11);
    expect(n).toContain('accounts 6 to 10 of 30');
    expect(n).not.toContain('the first');
  });

  it('stops offering once the list is finished', () => {
    const n = partialNotice(5, 30, 'accounts', 26, null);
    expect(n).toContain('That is the last of them');
    expect(n).not.toContain('startAt set to');
  });
});

describe('the spoken instructions close the ways it invented', () => {
  const rules = buildRealtimeInstructions('en');

  it('forbids continuing a list past what was served', () => {
    expect(rules).toContain('A list you were served is finished when the result ends');
    expect(rules).toContain('do not fill it out to the number the rep asked for');
  });

  it('says a turn with no tool call has no figures and no names', () => {
    expect(rules).toContain('If you have not called a tool in this turn, you have no figures and no names');
    expect(rules).toContain('Never answer an account question from what was said earlier');
  });

  it('forbids reporting a failure that never happened', () => {
    // a briefing must not be called unretrievable when no tool call failed
    expect(rules).toContain('Never say a tool or a lookup failed unless a result came back saying so');
  });

  it('explains what a partial note means, since the note itself is only useful if it is read', () => {
    expect(rules).toContain('partial');
    expect(rules).toContain('however they press');
  });

  it('still carries the other rules, so none is pushed out', () => {
    expect(rules).toContain('FIGURES ARE COPIED, NEVER COMPOSED');
    expect(rules).toContain('Never write a long dash');
    expect(rules).toContain('you MUST call the matching tool and wait for the result');
  });
});

describe('the browser keeps the turns that matter most', () => {
  const ROOT = resolve(__dirname, '../../..');
  const transport = readFileSync(join(ROOT, 'packages/web/src/realtime/openai-transport.ts'), 'utf8');
  const controller = readFileSync(join(ROOT, 'packages/web/src/realtime/voice-controller.ts'), 'utf8');

  // asserted on the source because the web package has no test runner of its own, which is weaker than driving it and is said plainly here
  it('logs a turn that was cut off, not only a completed transcript', () => {
    expect(transport).toMatch(/response\.done[\s\S]{0,800}playing\.text\.trim\(\)\.length > 0/);
  });

  it('corrects the long dashes in what goes on screen, which the audio cannot be corrected for', () => {
    expect(controller).toContain('withoutLongDashes(text)');
  });
});

describe('routing faults on the voice path', () => {
  const rules = buildRealtimeInstructions('en');

  // "what did they buy last quarter" answered with returns for last month is a different question about a different period
  it('keeps what they bought apart from what they sent back', () => {
    expect(rules).toContain('never answer "what did they buy" with GetCustomerReturns');
  });

  // "what will they spend next year" answered with open opportunity is something a rep could repeat as a projection
  it('refuses a forecast rather than offering an opportunity figure as one', () => {
    expect(rules).toContain('Nothing here forecasts');
    expect(rules).toContain('never offer an opportunity figure as though it were one');
  });
});

describe('research will not answer about a company that merely sounds alike', () => {
  it('makes the near-name case explicit, since the general rule does not quite cover it', () => {
    const p = searchPrompt('AMADA MARVEL INC', 'people', null);
    expect(p).toContain('merely resembles');
    expect(p).toContain('say which name it used in the same sentence');
  });

  // a company form or capitals that differ between pages are the same name, or each source's spelling is carried into every fact
  it('reads a company form or capitals as the same name', () => {
    const p = searchPrompt('Werkheiser Electric LLC', 'background', null);
    expect(p).toContain('differs only by a company form such as LLC, Inc, Co or Ltd, or only in its capitals, is the same name');
  });
});

describe('more spoken faults', () => {
  const rules = buildRealtimeInstructions('en');

  // telling it a served list is finished can make it refuse to fetch one at all, which takes away something a rep can reasonably ask for
  it('still lets a rep ask for their own accounts', () => {
    expect(rules).toContain('You CAN list their accounts');
    expect(rules).toContain('Never say you have no access to their account list');
  });

  // "the biggest account" answered from the declines view names the largest of the fallers
  it('sends the biggest account to the view that ranks by sales', () => {
    expect(rules).toContain('assignments for who they hold AND for their biggest, since that view is ranked by sales');
    expect(rules).toContain('opportunity for where there is most to gain');
  });

  // a combined open opportunity across two accounts is still forbidden when it is hedged as not a forecast
  it('forbids a total that spans two accounts, however it is hedged', () => {
    expect(rules).toContain('Never say a total that covers more than one account');
    expect(rules).toContain('whatever caveat is attached to it');
  });

  // a window served as the last month must not be renamed as a month it is not
  it('forbids renaming the window a result came back for', () => {
    expect(rules).toContain('A figure keeps the period the result gave it');
    expect(rules).toContain('never a calendar month you name yourself');
  });

  // the rule against renaming can also stop it saying WHICH month, and get read back as "I can't rename a window"
  it('still lets it answer which dates the window covers', () => {
    expect(rules).toContain('read those dates back rather than refusing');
    expect(rules).toContain('run back from where their data ends rather than from today');
  });

  it('never hands it a phrase a rep would not understand', () => {
    expect(rules).not.toContain('rename a window');
  });

  // an answer about DIE-PRO LLC must not call it "Dye Pro" out loud
  it('makes it say the account name the result gave, not the one it heard', () => {
    expect(rules).toContain('Say the account name exactly as the result gives it');
  });
});

describe('a tool result is never lost to a silent model', () => {
  const ROOT2 = resolve(__dirname, '../../..');
  const controller = readFileSync(join(ROOT2, 'packages/web/src/realtime/voice-controller.ts'), 'utf8');

  // a tool call answered with nothing ever said leaves a rep repeating themselves, and the browser's own voice reads to a customer as broken
  it('asks the model again when it says nothing, then shows the answer rather than reading it in another voice', () => {
    expect(controller).toContain('watchForSilence(result.spoken)');
    expect(controller).toContain('this.openai?.askAgain()');
    expect(controller).toContain('VOICE_DID_NOT_COME_THROUGH');
    expect(controller).not.toContain('speak(speakable(spoken)');
  });

  // the fallback must not read a list out over the top of the model, in a different voice, while the model is halfway through saying it
  it('stands the safety net down on the first word rather than the last', () => {
    expect(controller).toMatch(/onAssistantDelta: \(text\) => \{[\s\S]{0,300}?if \(text\.length > 0\) this\.modelFoundItsVoice\(\)/);
    expect(controller).toMatch(/modelFoundItsVoice\(\): void \{\s*this\.clearSilenceWatch\(\)/);
  });

  it('stands it down on the finished transcript too, since a turn can carry no deltas', () => {
    expect(controller).toMatch(/role === 'assistant'\) this\.clearSilenceWatch\(\)/);
  });

  // a second voice reading the answer is what the model would talk across when it turned up late, so there is none
  it('never starts a voice of its own for the model to talk over', () => {
    expect(controller).not.toContain('readingItOut');
  });

  // the offline path has a timer of its own by that name, and sharing it breaks end of turn detection
  it('keeps its own timer rather than reusing the end of turn one', () => {
    expect(controller).toContain('unspokenTimer');
    expect(controller).toContain('silenceTimer');
  });

  it('cancels it when the rep stops or talks over it, so nothing arrives after they moved on', () => {
    // stopping goes through the shared teardown, which is where the watch is cleared
    expect(controller).toMatch(/private tearDown\([^)]*\): void \{\s*this\.clearSilenceWatch\(\)/);
    expect(controller).toMatch(/stop\(reason = 'user_stopped'\): void \{\s*this\.tearDown\(reason\)/);
    expect(controller).toMatch(/if \(this\.state !== 'model_speaking'\) return;\s*this\.clearSilenceWatch\(\)/);
  });

  it('still records the answer it showed, so the transcript is not missing a turn', () => {
    expect(controller).toContain("this.log('assistant', spoken, 'on_screen'");
  });
});
