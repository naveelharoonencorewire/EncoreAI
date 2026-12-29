// the boot territory read is detached and takes about ten seconds, so a sign-in has to wait for it and never race it

const inFlight = new Map<number, Promise<void>>();

// a failure resolves and never rejects, because the caller keeps the hand-made list either way
export function trackTerritoryLoad(entityId: number, load: Promise<unknown>): void {
  inFlight.set(
    entityId,
    load.then(
      () => undefined,
      () => undefined,
    ),
  );
}

export function territoriesSettled(entityId: number): Promise<void> {
  return inFlight.get(entityId) ?? Promise.resolve();
}

export function forgetTerritoryLoads(): void {
  inFlight.clear();
}
