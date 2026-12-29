import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { Capacitor } from '@capacitor/core';

export type ShareOutcome = 'shared' | 'cancelled' | 'dismissed';

const CACHE_ROOT = 'nudge-exports';
const CACHE_LIFETIME_MS = 24 * 60 * 60_000;

export async function cleanupConversationExports(now = Date.now()): Promise<void> {
  const entries = await Filesystem.readdir({ path: CACHE_ROOT, directory: Directory.Cache }).catch(() => null);
  if (!entries) return;
  await Promise.allSettled(
    entries.files
      .filter((entry) => {
        const created = /^(\d{13})-[\w-]+$/.exec(entry.name);
        return created && Number(created[1]) <= now - CACHE_LIFETIME_MS;
      })
      .map((entry) => Filesystem.rmdir({ path: `${CACHE_ROOT}/${entry.name}`, directory: Directory.Cache, recursive: true })),
  );
}

function cancelled(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'message' in error && /^share cancel(?:ed|led)$/i.test(String(error.message));
}

function base64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('The file could not be prepared.'));
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.readAsDataURL(blob);
  });
}

export async function shareFile(blob: Blob, name: string, what = 'conversation'): Promise<ShareOutcome> {
  // each export has its own path, so two at once cannot overwrite a file another share sheet is still using, and the cache needs no storage permission
  await cleanupConversationExports();
  const path = `${CACHE_ROOT}/${Date.now()}-${crypto.randomUUID()}/${name}`;
  let written = false;
  let keepForRecipient = false;
  try {
    const result = await Filesystem.writeFile({ path, directory: Directory.Cache, data: await base64(blob), recursive: true });
    written = true;
    const share = await Share.share({ title: `Nudge ${what}`, dialogTitle: `Save or share this ${what}`, files: [result.uri] });
    // on Android a share can resolve once a recipient is chosen and before it reads the file, so a handed-off file stays in the private cache until the stale sweep
    keepForRecipient = Capacitor.getPlatform() === 'android';
    // on Android a share can return without naming a target, which proves only that the sheet closed and not that another app saved the document
    return share.activityType ? 'shared' : 'dismissed';
  } catch (error) {
    if (cancelled(error)) return 'cancelled';
    throw new Error(`The ${what} could not be saved or shared. Please try again.`, { cause: error });
  } finally {
    if (written && !keepForRecipient) {
      // a failed cleanup must not turn a completed share into an apparent failure
      await Filesystem.rmdir({ path: path.slice(0, path.lastIndexOf('/')), directory: Directory.Cache, recursive: true }).catch(() => {});
    }
  }
}

export function shareConversationFile(blob: Blob, name: string): Promise<ShareOutcome> {
  return shareFile(blob, name);
}
