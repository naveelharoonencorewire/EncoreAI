const OPEN_THREAD_KEY = 'nudge.openThread';

// the tab's own storage, so a reload reopens the conversation and a closed tab or another person's sign-in starts clean
export function rememberOpenThread(id: string | undefined): void {
  try {
    if (id) sessionStorage.setItem(OPEN_THREAD_KEY, id);
    else sessionStorage.removeItem(OPEN_THREAD_KEY);
  } catch {
    // a browser refusing storage only loses the reopen after a reload
  }
}

export function rememberedThread(): string | null {
  try {
    return sessionStorage.getItem(OPEN_THREAD_KEY) || null;
  } catch {
    return null;
  }
}
