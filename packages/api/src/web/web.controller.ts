import { Controller, Get, NotFoundException, Req, StreamableFile } from '@nestjs/common';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { Public } from '../auth/public.decorator';

// read on each request, since a value captured at module load cannot be set by whatever starts the process
export function webDir(): string {
  return process.env.NUDGE_WEB_DIR ? resolve(process.env.NUDGE_WEB_DIR) : resolve(process.cwd(), 'public');
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.wav': 'audio/wav',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8',
};

export function fileFor(root: string, urlPath: string): string | null {
  const decoded = (() => {
    try {
      return decodeURIComponent(urlPath);
    } catch {
      return null;
    }
  })();
  if (decoded === null || decoded.includes('\0')) return null;
  const full = normalize(join(root, decoded));
  // the check is on the resolved path, since a normalised ../ is what a traversal looks like by the time it gets here
  if (full !== root && !full.startsWith(root + sep)) return null;
  return full;
}

// registered last so every API route is matched first, and it declines anything under /api, which the app shell must not answer
@Controller()
export class WebController {
  @Get('*')
  @Public()
  serve(@Req() req: { path: string }): StreamableFile {
    if (req.path.startsWith('/api')) throw new NotFoundException();

    const root = webDir();
    const target = fileFor(root, req.path);
    if (target === null) throw new NotFoundException();

    if (existsSync(target) && statSync(target).isFile()) {
      return file(target);
    }
    // a missing asset stays missing, since answering a request for a script with the app shell hides the fault
    if (extname(req.path)) throw new NotFoundException();

    const index = join(root, 'index.html');
    if (!existsSync(index)) throw new NotFoundException();
    return file(index);
  }
}

function file(path: string): StreamableFile {
  return new StreamableFile(readFileSync(path), {
    type: TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream',
  });
}
