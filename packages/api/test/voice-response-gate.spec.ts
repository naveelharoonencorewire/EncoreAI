import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// a lookup coming back while the rep's speech has a response running gets the second refused by OpenAI, and the rep hears "still waiting"

// loaded off a path the typecheck does not follow, as the other browser modules are
const GATE = pathToFileURL(resolve(__dirname, '../../web/src/realtime/response-gate.ts')).href;

interface Gate {
  started(): void;
  finished(): void;
  request(): void;
}
const gate = async (create: () => void): Promise<Gate> =>
  new ((await import(GATE)) as { ResponseGate: new (c: () => void) => Gate }).ResponseGate(create);

describe('one response at a time', () => {
  it('asks straight away when nothing is running', async () => {
    const create = vi.fn();
    (await gate(create)).request();
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('holds a request until the running response finishes, then asks once', async () => {
    const create = vi.fn();
    const g = await gate(create);
    g.started();
    g.request();
    g.request();
    expect(create).not.toHaveBeenCalled();
    g.finished();
    expect(create).toHaveBeenCalledTimes(1);
    g.finished();
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('reserves an outgoing response before its acknowledgement arrives', async () => {
    const create = vi.fn();
    const g = await gate(create);
    g.request();
    g.request();
    expect(create).toHaveBeenCalledTimes(1);
    g.started();
    g.finished();
    expect(create).toHaveBeenCalledTimes(2);
  });
});

describe('the browser asks for the answer through the gate', () => {
  const transport = readFileSync(join(resolve(__dirname, '../../..'), 'packages/web/src/realtime/openai-transport.ts'), 'utf8');

  // asserted on the source because the web package has no test runner of its own
  it('never sends response.create straight after a tool result', () => {
    expect(transport).toMatch(/function_call_output[\s\S]{0,400}playing\.gate\?\.request\(\)/);
    expect(transport).toMatch(/case 'response\.created':\s*playing\.gate\?\.started\(\)/);
    expect(transport).toMatch(/playing\.gate\?\.finished\(\);\s*return;/);
  });
});
