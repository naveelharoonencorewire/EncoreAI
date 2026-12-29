// levels, scopes and a small buffer, turned up with nudgeLog.setLevel('debug') or localStorage['nudge:logLevel']

export type LogLevel = 'debug' | 'info' | 'warn' | 'error' | 'silent';

type EmitLevel = Exclude<LogLevel, 'silent'>;

const ORDER: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
  silent: 100,
};

export interface LogEvent {
  at: string;
  level: EmitLevel;
  scope: string;
  message: string;
  data?: unknown;
}

const DEFAULT_LEVEL: LogLevel = import.meta.env.DEV ? 'debug' : 'warn';
const STORAGE_KEY = 'nudge:logLevel';
const BUFFER_MAX = 200;

function readStoredLevel(): LogLevel | null {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    return v && v in ORDER ? (v as LogLevel) : null;
  } catch {
    // storage can throw in private mode or when disabled
    return null;
  }
}

function consoleFor(level: EmitLevel): (...args: unknown[]) => void {
  if (level === 'debug') return console.debug.bind(console);
  if (level === 'info') return console.info.bind(console);
  if (level === 'warn') return console.warn.bind(console);
  return console.error.bind(console);
}

class Logger {
  private level: LogLevel = readStoredLevel() ?? DEFAULT_LEVEL;
  private readonly buffer: LogEvent[] = [];

  setLevel(level: LogLevel): void {
    this.level = level;
    try {
      localStorage.setItem(STORAGE_KEY, level);
    } catch {
      // non-fatal, the level still applies for this session
    }
  }

  getLevel(): LogLevel {
    return this.level;
  }

  recent(count = 50): LogEvent[] {
    return this.buffer.slice(-count);
  }

  scope(name: string): ScopedLogger {
    return new ScopedLogger(this, name);
  }

  emit(level: EmitLevel, scope: string, message: string, data?: unknown): void {
    const event: LogEvent = { at: new Date().toISOString(), level, scope, message, data };

    // buffered first and unconditionally, so recent() can surface a line the console was turned down for
    this.buffer.push(event);
    if (this.buffer.length > BUFFER_MAX) this.buffer.shift();
    this.sink(event);

    if (ORDER[level] < ORDER[this.level]) return;
    const write = consoleFor(level);
    const tag = `[nudge:${scope}]`;
    if (data === undefined) write(tag, message);
    else write(tag, message, data);
  }

  private ship: ((events: LogEvent[]) => void) | null = null;
  private pending: LogEvent[] = [];
  private flushTimer: ReturnType<typeof setTimeout> | null = null;

  shipTo(send: ((events: LogEvent[]) => void) | null): void {
    // flushed before the sender goes, since the last lines of a session are the ones worth having
    if (send === null) {
      this.flush();
      this.ship = null;
      return;
    }
    this.ship = send;
    this.flush();
  }

  private sink(event: LogEvent): void {
    if (this.ship === null || ORDER[event.level] < ORDER[SHIP_FROM]) return;
    this.pending.push(event);
    if (this.pending.length >= SHIP_BATCH) {
      this.flush();
      return;
    }
    // batched on a timer as well as on a count, or the last few lines of a session would never be sent
    this.flushTimer ??= setTimeout(() => this.flush(), SHIP_EVERY_MS);
  }

  private flush(): void {
    if (this.flushTimer !== null) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    const send = this.ship;
    if (send === null || this.pending.length === 0) return;
    const batch = this.pending;
    this.pending = [];
    send(batch);
  }
}

const SHIP_FROM: LogLevel = 'info';
const SHIP_BATCH = 25;
const SHIP_EVERY_MS = 5000;

export class ScopedLogger {
  constructor(
    private readonly root: Logger,
    private readonly name: string,
  ) {}

  debug(message: string, data?: unknown): void {
    this.root.emit('debug', this.name, message, data);
  }
  info(message: string, data?: unknown): void {
    this.root.emit('info', this.name, message, data);
  }
  warn(message: string, data?: unknown): void {
    this.root.emit('warn', this.name, message, data);
  }
  error(message: string, data?: unknown): void {
    this.root.emit('error', this.name, message, data);
  }

  scope(child: string): ScopedLogger {
    return this.root.scope(`${this.name}:${child}`);
  }
}

export const log = new Logger();

export function logClientError(area: string, message: string, componentStack: string): void {
  log.scope('render').error(`${area} failed to render: ${message}`, { componentStack });
}

declare global {
  interface Window {
    nudgeLog?: Logger;
  }
}
if (typeof window !== 'undefined') window.nudgeLog = log;
