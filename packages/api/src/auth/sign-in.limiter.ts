// one verification costs 100 MiB and a tenth of a second, so an unthrottled sign-in route is a way to exhaust the server
export const MAX_ATTEMPTS = 5;
export const ATTEMPT_WINDOW_MS = 15 * 60 * 1000;

export const MAX_ACCOUNTS_PER_ADDRESS = 20;

// across every caller and name at once, since spreading a burst over many names and addresses would otherwise get round both limits above
export const MAX_CHECKING = 8;

// the keys come from whatever a stranger types and would otherwise grow without bound
const MAX_KEYS = 5_000;

// the lock is per account AND caller, so someone guessing at a rep's name locks only themselves out
export class SignInLimiter {
  now: () => number = () => Date.now();
  private readonly failures = new Map<string, number[]>();
  private readonly attempted = new Map<string, Map<string, number>>();
  // an attempt counts from the moment it arrives, or everything sent before the fifth failure comes back is let through
  private readonly checking = new Map<string, Map<string, number>>();
  private checkingAll = 0;

  constructor(
    private readonly max: number = MAX_ATTEMPTS,
    private readonly windowMs: number = ATTEMPT_WINDOW_MS,
    private readonly maxAccounts: number = MAX_ACCOUNTS_PER_ADDRESS,
    private readonly maxChecking: number = MAX_CHECKING,
  ) {}

  blocked(username: string, address: string): boolean {
    const name = username.toLowerCase();
    const pending = this.checking.get(address)?.get(name) ?? 0;
    if (this.recent(keyFor(username, address)).length + pending >= this.max) return true;
    if (this.checkingAll >= this.maxChecking) return true;
    const names = new Set([...this.live(address).keys(), ...(this.checking.get(address)?.keys() ?? [])]);
    return names.size >= this.maxAccounts;
  }

  // true when the attempt may go ahead, and then end is owed once it is over, whatever became of it
  begin(username: string, address: string): boolean {
    if (this.blocked(username, address)) return false;
    const name = username.toLowerCase();
    const at = this.checking.get(address) ?? new Map<string, number>();
    at.set(name, (at.get(name) ?? 0) + 1);
    this.checking.set(address, at);
    this.checkingAll += 1;
    return true;
  }

  end(username: string, address: string): void {
    const name = username.toLowerCase();
    const at = this.checking.get(address);
    const left = (at?.get(name) ?? 0) - 1;
    if (!at) return;
    if (left > 0) at.set(name, left);
    else at.delete(name);
    if (at.size === 0) this.checking.delete(address);
    this.checkingAll = Math.max(0, this.checkingAll - 1);
  }

  fail(username: string, address: string): void {
    const key = keyFor(username, address);
    const recent = this.recent(key);
    recent.push(this.now());
    this.failures.set(key, recent);
    const tried = this.live(address);
    tried.set(username.toLowerCase(), this.now());
    this.attempted.set(address, tried);
    if (this.failures.size > MAX_KEYS) this.prune();
  }

  succeed(username: string, address: string): void {
    this.failures.delete(keyFor(username, address));
    const tried = this.attempted.get(address);
    if (!tried) return;
    tried.delete(username.toLowerCase());
    if (tried.size === 0) this.attempted.delete(address);
  }

  private recent(key: string): number[] {
    const cutoff = this.now() - this.windowMs;
    return (this.failures.get(key) ?? []).filter((at) => at > cutoff);
  }

  private live(address: string): Map<string, number> {
    const cutoff = this.now() - this.windowMs;
    const tried = this.attempted.get(address) ?? new Map<string, number>();
    for (const [name, at] of tried) if (at <= cutoff) tried.delete(name);
    return tried;
  }

  private prune(): void {
    const cutoff = this.now() - this.windowMs;
    for (const [key, times] of this.failures) {
      if (times.every((at) => at <= cutoff)) this.failures.delete(key);
    }
    for (const address of this.attempted.keys()) {
      if (this.live(address).size === 0) this.attempted.delete(address);
    }
  }
}

function keyFor(username: string, address: string): string {
  return `${username.toLowerCase()}|${address}`;
}
