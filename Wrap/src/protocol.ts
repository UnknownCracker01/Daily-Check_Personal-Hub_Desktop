import fs from 'node:fs';
import path from 'node:path';

export const STRICT_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

const MIME_BY_EXT: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
};

/**
 * Resolves an `app://hub/...` request safely inside `distRoot`, blocking
 * path traversal (`..`), NUL bytes, and symlinks escaping `distRoot`.
 */
export function resolveSafeAssetPath(distRoot: string, requestUrl: string): string | null {
  try {
    const parsed = new URL(requestUrl);
    if (parsed.protocol !== 'app:' || parsed.hostname !== 'hub') {
      return null;
    }
    const rawRel = decodeURIComponent(parsed.pathname);
    if (rawRel.includes('\0') || rawRel.includes('..')) {
      return null;
    }
    const rel = rawRel === '/' || rawRel === '' ? 'index.html' : rawRel.replace(/^\/+/, '');
    const rootReal = fs.realpathSync(distRoot);
    const candidate = path.resolve(rootReal, rel);
    if (!candidate.startsWith(rootReal + path.sep) && candidate !== rootReal) {
      return null;
    }
    if (!fs.existsSync(candidate)) {
      return null;
    }
    const lstat = fs.lstatSync(candidate);
    if (lstat.isSymbolicLink() || !lstat.isFile()) {
      return null;
    }
    const real = fs.realpathSync(candidate);
    if (!real.startsWith(rootReal + path.sep)) {
      return null;
    }
    return real;
  } catch {
    return null;
  }
}

export function mimeTypeForPath(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_BY_EXT[ext] ?? 'application/octet-stream';
}
