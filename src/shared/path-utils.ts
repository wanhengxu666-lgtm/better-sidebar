import type { FileViewerHint } from './types.js';

export const DEFAULT_EXCLUDE_GLOBS = [
  '.git',
  'node_modules',
  'dist',
  'build',
  '__pycache__',
  '.venv',
  '.next',
  'coverage',
  '.turbo',
];

export function toPosixPath(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
}

export function getExtension(filePath: string): string {
  const normalized = toPosixPath(filePath);
  const base = normalized.split('/').pop() ?? '';
  const idx = base.lastIndexOf('.');
  if (idx <= 0) return '';
  return base.slice(idx).toLowerCase();
}

export function getBaseName(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/').replace(/\/+$/, '');
  const idx = normalized.lastIndexOf('/');
  return idx >= 0 ? normalized.slice(idx + 1) : normalized;
}

export function getParentRelPath(relPath: string): string {
  const clean = toPosixPath(relPath);
  const idx = clean.lastIndexOf('/');
  return idx >= 0 ? clean.slice(0, idx) : '';
}

/**
 * Simple glob matcher supporting segment names (e.g. "node_modules", "*.log"),
 * single wildcard (*), single char (?), and double-star (**).
 */
export function matchGlobPattern(relPath: string, pattern: string): boolean {
  const cleanPath = toPosixPath(relPath);
  const cleanPattern = toPosixPath(pattern.trim());
  if (!cleanPattern) return false;

  const segments = cleanPath.split('/').filter(Boolean);
  const base = segments[segments.length - 1] ?? '';

  // Plain segment pattern without '/' matches any path segment or basename
  if (!cleanPattern.includes('/')) {
    const regex = globToRegExp(cleanPattern);
    if (regex.test(base)) return true;
    return segments.some((seg) => regex.test(seg));
  }

  const regex = globToRegExp(cleanPattern);
  return regex.test(cleanPath);
}

export function isExcludedPath(relPath: string, globs: readonly string[]): boolean {
  return globs.some((g) => matchGlobPattern(relPath, g));
}

function globToRegExp(glob: string): RegExp {
  let out = '^';
  let i = 0;
  while (i < glob.length) {
    const ch = glob[i];
    if (ch === '*') {
      if (glob[i + 1] === '*') {
        if (glob[i + 2] === '/') {
          out += '(?:.*/)?';
          i += 3;
        } else {
          out += '.*';
          i += 2;
        }
      } else {
        out += '[^/]*';
        i += 1;
      }
    } else if (ch === '?') {
      out += '[^/]';
      i += 1;
    } else if ('\\^$+?.()|[]{}'.includes(ch)) {
      out += `\\${ch}`;
      i += 1;
    } else {
      out += ch;
      i += 1;
    }
  }
  out += '$';
  return new RegExp(out, 'i');
}

const MARKDOWN_EXTS = new Set(['.md', '.mdx', '.markdown']);
const HTML_EXTS = new Set(['.html', '.htm']);
const JSONL_EXTS = new Set(['.jsonl', '.ndjson']);
const BINARY_EXTS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.ico', '.tiff',
  '.pdf', '.zip', '.gz', '.tar', '.7z', '.rar', '.exe', '.dll', '.so',
  '.dylib', '.wasm', '.mp3', '.mp4', '.mov', '.avi', '.mkv', '.wav',
  '.woff', '.woff2', '.ttf', '.otf', '.eot', '.docx', '.xlsx', '.pptx',
  '.sqlite', '.db', '.bin',
]);

export function inferViewerHint(filePath: string, isBinary = false): FileViewerHint {
  const ext = getExtension(filePath);
  if (isBinary || BINARY_EXTS.has(ext)) return 'binary';
  if (MARKDOWN_EXTS.has(ext)) return 'markdown';
  if (HTML_EXTS.has(ext)) return 'html';
  if (JSONL_EXTS.has(ext)) return 'jsonl';
  return 'code';
}

export function fileUriToLocalPath(uri: string): string {
  if (!uri.startsWith('file://')) return uri;
  try {
    const parsed = new URL(uri);
    let pathname = decodeURIComponent(parsed.pathname);
    // Windows drive path like /d:/foo -> d:\foo
    if (/^\/[a-zA-Z]:/.test(pathname)) {
      pathname = pathname.slice(1).replace(/\//g, '\\');
    } else if (parsed.host) {
      // UNC path file://server/share/path
      pathname = `\\\\${parsed.host}${pathname.replace(/\//g, '\\')}`;
    }
    return pathname;
  } catch {
    return uri;
  }
}

export function localPathToFileUri(absPath: string): string {
  const normalized = absPath.replace(/\\/g, '/');
  if (/^[a-zA-Z]:\//.test(normalized)) {
    const encoded = normalized
      .split('/')
      .map((seg, i) => (i === 0 ? seg : encodeURIComponent(seg)))
      .join('/');
    return `file:///${encoded}`;
  }
  const encoded = normalized
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  return `file://${encoded.startsWith('/') ? encoded : '/' + encoded}`;
}
