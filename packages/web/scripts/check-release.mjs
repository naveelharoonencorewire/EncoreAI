import { loadEnv } from 'vite';
import { fileURLToPath } from 'node:url';

const env = loadEnv('mobile', fileURLToPath(new URL('..', import.meta.url)), '');
const errors = [];
for (const name of ['VITE_API_BASE_URL', 'VITE_PRIVACY_POLICY_URL', 'VITE_SUPPORT_URL']) {
  try {
    const url = new URL(env[name]);
    const placeholder = /(^|\.)(localhost|invalid|example|test)$/.test(url.hostname) || /(^|\.)example\.(com|org|net)$/.test(url.hostname);
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      placeholder ||
      url.hostname === '127.0.0.1' ||
      url.hostname === '[::1]'
    )
      throw new Error();
    if (name === 'VITE_API_BASE_URL' && (url.pathname !== '/' || url.search || url.hash)) throw new Error();
  } catch {
    errors.push(`${name} must be a real public HTTPS ${name === 'VITE_API_BASE_URL' ? 'origin (without a path)' : 'URL'}.`);
  }
}
if (errors.length) {
  console.error(`Release configuration is incomplete:\n${errors.join('\n')}`);
  process.exitCode = 1;
} else {
  console.log('Release URLs validated. Signing, store disclosures, and physical-device acceptance are still required.');
}
