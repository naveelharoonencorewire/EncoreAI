import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('./api-url', () => ({ apiUrl: (path: string) => path }));
import { getThread } from './api';
afterEach(() => vi.unstubAllGlobals());
describe('loading one saved conversation', () => {
  it('answers null only when the server has no such conversation', async () => {
    vi.stubGlobal('fetch', async () => new Response('', { status: 404 }));
    await expect(getThread('token', 'gone')).resolves.toBeNull();
  });
  it('throws on any other refusal, so a server fault is never read as a conversation that is gone', async () => {
    vi.stubGlobal('fetch', async () => new Response('', { status: 500 }));
    await expect(getThread('token', 't')).rejects.toMatchObject({ status: 500 });
  });
  it('returns the conversation the server sent', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ id: 't', messages: [] })));
    await expect(getThread('token', 't')).resolves.toMatchObject({ id: 't' });
  });
});
