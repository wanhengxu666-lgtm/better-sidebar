import { existsSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import type { BetterSidebarSettings } from '../../shared/types.js';
import { toPosixPath } from '../../shared/path-utils.js';

export class PathAccessError extends Error {
  readonly statusCode: number;
  constructor(message: string, statusCode = 403) {
    super(message);
    this.name = 'PathAccessError';
    this.statusCode = statusCode;
  }
}

function canonicalExistingAncestor(targetPath: string): {
  realAncestor: string;
  remaining: string;
} {
  let cursor = resolve(targetPath);
  const tail: string[] = [];
  while (!existsSync(cursor)) {
    const parent = dirname(cursor);
    if (parent === cursor) break;
    tail.unshift(cursor.slice(parent.length).replace(/^[/\\]+/, ''));
    cursor = parent;
  }
  const realAncestor = existsSync(cursor) ? realpathSync(cursor) : cursor;
  return {
    realAncestor,
    remaining: tail.join('/'),
  };
}

function canonicalize(targetPath: string): string {
  const { realAncestor, remaining } = canonicalExistingAncestor(targetPath);
  return remaining ? resolve(realAncestor, remaining) : realAncestor;
}

function isInsideRoot(targetCanonical: string, rootCanonical: string): boolean {
  const rel = relative(rootCanonical, targetCanonical);
  if (rel === '') return true;
  if (rel.startsWith('..') || isAbsolute(rel)) return false;
  // Extra guard on Windows for cross-drive relative paths
  if (process.platform === 'win32') {
    const normRoot = rootCanonical.toLowerCase().replace(/[\\/]+$/, '');
    const normTarget = targetCanonical.toLowerCase();
    return normTarget === normRoot || normTarget.startsWith(normRoot + '\\');
  }
  return true;
}

export interface ResolvedSafePath {
  absPath: string;
  relPath: string; // posix relative path from workspaceRoot (or absPath if outside)
  workspaceRoot: string;
}

export function resolveSafePath(
  workspaceRoot: string,
  inputPath: string,
  settings: Pick<BetterSidebarSettings, 'allowOutsideWorkspace' | 'allowedExtraDirs'>,
): ResolvedSafePath {
  if (!workspaceRoot || !workspaceRoot.trim()) {
    throw new PathAccessError('未指定有效的工作区根目录', 400);
  }
  if (typeof inputPath !== 'string' || inputPath.includes('\0')) {
    throw new PathAccessError('路径包含非法字符', 400);
  }

  const realWorkspace = canonicalize(workspaceRoot);
  const candidate =
    inputPath === '' || inputPath === '.'
      ? realWorkspace
      : isAbsolute(inputPath)
        ? resolve(inputPath)
        : resolve(realWorkspace, inputPath);

  const realCandidate = canonicalize(candidate);

  if (isInsideRoot(realCandidate, realWorkspace)) {
    return {
      absPath: realCandidate,
      relPath: toPosixPath(relative(realWorkspace, realCandidate)),
      workspaceRoot: realWorkspace,
    };
  }

  if (settings.allowOutsideWorkspace) {
    return {
      absPath: realCandidate,
      relPath: toPosixPath(relative(realWorkspace, realCandidate)),
      workspaceRoot: realWorkspace,
    };
  }

  for (const extraDir of settings.allowedExtraDirs ?? []) {
    if (!extraDir.trim()) continue;
    const realExtra = canonicalize(extraDir);
    if (isInsideRoot(realCandidate, realExtra)) {
      return {
        absPath: realCandidate,
        relPath: toPosixPath(relative(realWorkspace, realCandidate)),
        workspaceRoot: realWorkspace,
      };
    }
  }

  throw new PathAccessError(
    `路径超出当前工作区安全边界：${inputPath}（如需访问外部目录，请在侧边栏设置中添加白名单或放开限制）`,
    403,
  );
}

export function sanitizeUploadRelPath(rawRelPath: string): string {
  const posix = toPosixPath(rawRelPath);
  const segments = posix.split('/').filter(Boolean);
  if (segments.length === 0) {
    throw new PathAccessError('上传文件路径不能为空', 400);
  }
  for (const seg of segments) {
    if (seg === '.' || seg === '..' || seg.includes('\0') || /[<>:"|?*]/.test(seg)) {
      throw new PathAccessError(`上传路径包含非法片段：${seg}`, 400);
    }
  }
  return segments.join('/');
}
