// Cloudflare otherwise assigns unqualified JavaScript responses, including sw.js, a four-hour TTL.
export function preventCaching(req: { path?: string }, res: { setHeader(name: string, value: string): unknown }, next: () => void): void {
  res.setHeader('Cache-Control', 'no-store, max-age=0, must-revalidate');
  res.setHeader('CDN-Cache-Control', 'no-store');
  res.setHeader('Cloudflare-CDN-Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  // Clear old HTTP entries on a page load without deleting sign-in or preferences.
  const path = req.path ?? '';
  if (!path.startsWith('/api') && (!path.split('/').at(-1)?.includes('.') || path.endsWith('.html'))) {
    res.setHeader('Clear-Site-Data', '"cache"');
  }
  next();
}
