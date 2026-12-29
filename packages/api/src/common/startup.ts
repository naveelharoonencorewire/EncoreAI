// lives outside main.ts because importing that runs bootstrap and starts a real server

// a refused bind is not always a port already taken, and saying so sends whoever reads it hunting for a process that does not exist
export function startupFailure(e: unknown, port: number, platform: string = process.platform): string {
  const code = (e as { code?: string } | null)?.code;
  if (code === 'EADDRINUSE') return `port ${port} is already in use, so stop the other process first`;
  if (code === 'EACCES' && platform === 'win32') {
    return `the system refused port ${port}, which usually means it sits in a reserved range rather than being taken, check with: netsh interface ipv4 show excludedportrange protocol=tcp`;
  }
  if (code === 'EACCES') return `the system refused port ${port}, which below 1024 needs privileges`;
  return `${code ?? 'the server'} stopped it binding port ${port}`;
}
