import { checkTurn } from './turn-cancellation';
import { AsyncLocalStorage } from 'node:async_hooks';

const output = new AsyncLocalStorage<(text: string) => void>();
const drafts = new AsyncLocalStorage<{ check: (text: string) => boolean; decorate: (text: string) => string }>();

export function withAnswerStream<T>(write: (text: string) => void, run: () => Promise<T>): Promise<T> {
  return output.run(write, run);
}

// sees each draft on its way to the browser, and adds no stream where there was none
export function tapAnswerStream<T>(tap: (text: string) => void, run: () => Promise<T>): Promise<T> {
  const write = output.getStore();
  if (!write) return run();
  return output.run((text) => {
    tap(text);
    write(text);
  }, run);
}

export function withCheckedDraft<T>(
  check: (text: string) => boolean,
  run: () => Promise<T>,
  decorate = (text: string): string => text,
): Promise<T> {
  return drafts.run({ check, decorate }, run);
}

export function acceptsDrafts(): boolean {
  return Boolean(output.getStore() && drafts.getStore());
}

export function reportDraft(text: string): void {
  checkTurn();
  const draft = drafts.getStore();
  if (text && draft?.check(text)) output.getStore()?.(draft.decorate(text));
}

// only the top-level written string is decoded, and an escape split across two network chunks waits for the rest
export function partialWritten(json: string): string {
  let depth = 0;
  for (let i = 0; i < json.length; i++) {
    const c = json[i];
    if (c === '{' || c === '[') depth++;
    else if (c === '}' || c === ']') depth--;
    else if (c === '"') {
      const start = i++;
      for (; i < json.length; i++) {
        if (json[i] === '\\') i++;
        else if (json[i] === '"') break;
      }
      if (i >= json.length) return '';
      if (depth !== 1 || json.slice(start, i + 1) !== '"written"') continue;
      let at = i + 1;
      while (/\s/.test(json[at] ?? '') && at < json.length) at++;
      if (json[at++] !== ':') continue;
      while (/\s/.test(json[at] ?? '') && at < json.length) at++;
      if (json[at++] !== '"') return '';
      let out = '';
      for (; at < json.length; at++) {
        if (json[at] === '"') return out;
        if (json[at] !== '\\') {
          out += json[at];
          continue;
        }
        const escaped = json.slice(at, at + (json[at + 1] === 'u' ? 6 : 2));
        try {
          out += JSON.parse('"' + escaped + '"') as string;
        } catch {
          return out;
        }
        at += escaped.length - 1;
      }
      return out;
    }
  }
  return '';
}

// cut at the last finished sentence, since "$12" may still become "$12,500"
export function completeDraft(text: string): string {
  const boundaries = [...text.matchAll(/\n|[.!?](?=\s)/g)];
  const last = boundaries.at(-1);
  return last ? text.slice(0, last.index! + 1) : '';
}
