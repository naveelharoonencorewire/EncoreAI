import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const native = vi.hoisted(() => ({
  platform: 'android',
  write: vi.fn(async () => ({ uri: 'file:///cache/conversation.txt' })),
  list: vi.fn(async () => ({ files: [] as { name: string }[] })),
  remove: vi.fn(async () => {}),
  share: vi.fn(async () => ({ activityType: 'mail' })),
}));
vi.mock('../../web/node_modules/@capacitor/filesystem', () => ({
  Directory: { Cache: 'CACHE' },
  Filesystem: { writeFile: native.write, rmdir: native.remove, readdir: native.list },
}));
vi.mock('../../web/node_modules/@capacitor/share', () => ({ Share: { share: native.share } }));
vi.mock('../../web/node_modules/@capacitor/core', () => ({ Capacitor: { getPlatform: () => native.platform } }));

const MODULE = pathToFileURL(resolve(__dirname, '../../web/src/native-files.ts')).href;

describe('native conversation exports', () => {
  beforeEach(() => {
    native.write.mockClear();
    native.platform = 'android';
    native.list.mockReset().mockResolvedValue({ files: [] });
    native.remove.mockClear();
    native.share.mockReset().mockResolvedValue({ activityType: 'mail' });
    vi.stubGlobal(
      'FileReader',
      class {
        result = 'data:text/plain;base64,aGVsbG8=';
        onload = () => {};
        readAsDataURL() {
          this.onload();
        }
      },
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it('keeps an Android cache file available while the selected app consumes it', async () => {
    const { shareFile } = await import(MODULE);
    expect(await shareFile(new Blob(['hello']), 'conversation.txt')).toBe('shared');
    expect(native.write).toHaveBeenCalledWith(expect.objectContaining({ directory: 'CACHE', data: 'aGVsbG8=', recursive: true }));
    expect(native.share).toHaveBeenCalledWith(expect.objectContaining({ files: ['file:///cache/conversation.txt'] }));
    expect(native.remove).not.toHaveBeenCalled();
  });

  it('removes iOS cache files once the share has completed', async () => {
    native.platform = 'ios';
    const { shareFile } = await import(MODULE);
    expect(await shareFile(new Blob(['hello']), 'conversation.txt')).toBe('shared');
    expect(native.remove).toHaveBeenCalledTimes(1);
  });

  it('removes stale exports without touching current or unrelated cache entries', async () => {
    const now = 1_800_000_000_000;
    const stale = `${now - 25 * 60 * 60_000}-older`;
    native.list.mockResolvedValueOnce({ files: [{ name: stale }, { name: `${now}-current` }, { name: 'unrelated' }] });
    const { cleanupConversationExports } = await import(MODULE);
    await cleanupConversationExports(now);
    expect(native.remove).toHaveBeenCalledExactlyOnceWith({ path: `nudge-exports/${stale}`, directory: 'CACHE', recursive: true });
  });

  it('reports cancellation without showing a failure and still removes the sensitive file', async () => {
    native.share.mockRejectedValueOnce({ message: 'Share canceled' });
    const { shareFile } = await import(MODULE);
    expect(await shareFile(new Blob(['hello']), 'conversation.txt')).toBe('cancelled');
    expect(native.remove).toHaveBeenCalledTimes(1);
  });

  it('does not claim a document was saved when Android cannot identify the share outcome', async () => {
    native.share.mockResolvedValueOnce({ activityType: '' });
    const { shareFile } = await import(MODULE);
    expect(await shareFile(new Blob(['hello']), 'conversation.txt')).toBe('dismissed');
  });

  it('reports a sharing error and cleans the temporary file', async () => {
    native.share.mockRejectedValueOnce(new Error('No activity'));
    const { shareFile } = await import(MODULE);
    await expect(shareFile(new Blob(['hello']), 'conversation.txt')).rejects.toThrow('could not be saved or shared');
    expect(native.remove).toHaveBeenCalledTimes(1);
  });
});
