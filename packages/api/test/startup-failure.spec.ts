import { describe, it, expect } from 'vitest';
import { startupFailure } from '../src/common/startup';

describe('what a refused port says', () => {
  it('names the other process only when there really is one', () => {
    expect(startupFailure({ code: 'EADDRINUSE' }, 4000)).toContain('already in use');
  });

  // "already in use" for every failure sends a reader looking for a process that does not exist
  it('does not claim the port is taken when the system refused it', () => {
    const msg = startupFailure({ code: 'EACCES' }, 4000, 'win32');
    expect(msg).not.toContain('already in use');
    expect(msg).toContain('reserved range');
    expect(msg).toContain('excludedportrange');
  });

  it('reads a refusal below 1024 as privileges everywhere else', () => {
    const msg = startupFailure({ code: 'EACCES' }, 80, 'linux');
    expect(msg).toContain('privileges');
    expect(msg).not.toContain('already in use');
  });

  it('says what it does not recognise rather than guessing', () => {
    expect(startupFailure({ code: 'EAFNOSUPPORT' }, 4000)).toContain('EAFNOSUPPORT');
    expect(startupFailure(null, 4000)).toContain('4000');
  });
});
