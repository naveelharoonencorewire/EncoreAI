import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Classification } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import type { ClassifyInput, RespellInput } from '../src/llm/llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { accountWordsOf, fixableWords, keptRespelling, unknownWords } from '../src/classification/respell';
import { pipeline } from './support/pipeline';
import { Logger } from '@nestjs/common';
import { ClassificationService } from '../src/classification/classification.service';

const none = new Set<string>();

describe('which words may be misspelt', () => {
  it('flags a word the published list does not hold', () => {
    expect(unknownWords('which custmers stopped buying lighting', none)).toEqual(['custmers']);
    expect(unknownWords('how are their sales trendng?', none)).toEqual(['trendng']);
  });

  it('leaves names, codes, contractions, hyphenated words and short words alone', () => {
    expect(unknownWords("what didn't JADAIR INC buy in Q1, year-over-year, ok? can't say", none)).toEqual([]);
  });

  it('reads a curly apostrophe as a straight one', () => {
    expect(unknownWords('each customer\u2019s sales and the month\u2019s total', none)).toEqual([]);
  });

  it('spends no call on a word no fix could be taken for', () => {
    expect(fixableWords('a thhn run, which custmers buy skus', none)).toEqual(['custmers']);
  });

  it('leaves a word of their account names alone, typed in lower case', () => {
    expect(unknownWords('brief me on jadair inc', accountWordsOf(['JADAIR INC']))).toEqual([]);
    expect(unknownWords('brief me on jadair inc', none)).toEqual(['jadair', 'inc']);
  });
});

describe('a correction is kept only as a spelling fix', () => {
  it('takes a misspelt word a few letters away', () => {
    expect(keptRespelling('which custmers stopped buying lighting?', 'which customers stopped buying lighting?', ['custmers'])).toBe(
      'which customers stopped buying lighting?',
    );
  });

  it('keeps the rep words it was not asked about, even when the model changes them', () => {
    expect(keptRespelling('how are their sales trendng', 'how are there sales trending', ['trendng'])).toBe('how are their sales trending');
  });

  it('throws away a rewording', () => {
    expect(keptRespelling('which custmers stopped buying', 'which of my customers have stopped buying', ['custmers'])).toBe(
      'which custmers stopped buying',
    );
  });

  it('never renames what it does not know into a word too far away or into a name', () => {
    expect(keptRespelling('a thhn run outside', 'a then run outside', ['thhn'])).toBe('a thhn run outside');
    expect(keptRespelling('pull romex through', 'pull remix through', ['romex'])).toBe('pull romex through');
    expect(keptRespelling('brief me on jadair', 'brief me on Jadeair', ['jadair'])).toBe('brief me on jadair');
  });
});

class Respells extends FakeLlmProvider {
  heard: string[] = [];
  constructor(private readonly fix: (input: RespellInput) => Promise<string>) {
    super();
  }
  respell(input: RespellInput): Promise<string> {
    return this.fix(input);
  }
  override classify(input: ClassifyInput): Promise<Classification> {
    this.heard.push(input.text);
    return super.classify(input);
  }
}

describe('the router reads the corrected question', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const fixing = (): Respells => new Respells(async ({ text }) => text.replace('trendng', 'trending'));

  it('by default', async () => {
    const llm = fixing();
    await pipeline({ llm }).run('s1', scopeFromToken('dana'), 'how are sales trendng for Williams Collective', 'c1');
    expect(llm.heard[0]).toBe('how are sales trending for Williams Collective');
  });

  it('and as typed when it is turned off', async () => {
    vi.stubEnv('NUDGE_RESPELL', 'off');
    const llm = fixing();
    await pipeline({ llm }).run('s2', scopeFromToken('dana'), 'how are sales trendng for Williams Collective', 'c2');
    expect(llm.heard[0]).toBe('how are sales trendng for Williams Collective');
  });

  it('and as typed when the correction fails', async () => {
    const llm = new Respells(() => Promise.reject(new Error('down')));
    const r = await pipeline({ llm }).run('s3', scopeFromToken('dana'), 'how are sales trendng for Williams Collective', 'c3');
    expect(llm.heard[0]).toBe('how are sales trendng for Williams Collective');
    expect(r.outcome).not.toBe('error');
  });

  it('and as typed, saying so in the log, when the correction is too slow', async () => {
    vi.useFakeTimers();
    try {
      const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      const classifier = new ClassificationService(new Respells(() => new Promise<string>(() => undefined)));
      const read = classifier.respelt('how are sales trendng', async () => none);
      await vi.advanceTimersByTimeAsync(2500);
      expect(await read).toBe('how are sales trendng');
      expect(warn).toHaveBeenCalledWith('respell took over 2500 ms, reading "how are sales trendng" as typed');
    } finally {
      vi.useRealTimers();
      vi.restoreAllMocks();
    }
  });

  it('and spends no call on a question spelt right', async () => {
    const asked: string[] = [];
    const llm = new Respells(async ({ text }) => {
      asked.push(text);
      return text;
    });
    await pipeline({ llm }).run('s4', scopeFromToken('dana'), 'how are sales trending for Williams Collective', 'c4');
    expect(asked).toEqual([]);
  });
});
