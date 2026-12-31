import { createHash } from 'node:crypto';
import { readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { FileTreeNode, FileTreeResponse, GitStatusCode } from '../../shared/types.js';
import { isExcludedPath, toPosixPath } from '../../shared/path-utils.js';

const STATUS_PRIORITY: Record<GitStatusCode, number> = {
  U: 6,
  D: 5,
  M: 4,
  A: 3,
  R: 2,
  C: 2,
  '?': 1,
  '!': 0,
  '': 0,
};

function mergeGitStatus(a: GitStatusCode, b: GitStatusCode): GitStatusCode {
  return (STATUS_PRIORITY[b] ?? 0) > (STATUS_PRIORITY[a] ?? 0) ? b : a;
}

/**
 * Given a map of repo-relative or workspace-relative file paths -> GitStatusCode,
 * compute directory rollup statuses so parent folders show git color indicators.
 */
export function buildGitStatusRollup(
  fileStatuses: ReadonlyMap<string, GitStatusCode>,
): Map<string, GitStatusCode> {
  const out = new Map<string, GitStatusCode>();
  for (const [rawPath, status] of fileStatuses.entries()) {
    const clean = toPosixPath(rawPath);
    if (!clean || !status) continue;
    out.set(clean, mergeGitStatus(out.get(clean) ?? '', status));
    const parts = clean.split('/');
    for (let i = 1; i < parts.length; i++) {
      const parent = parts.slice(0, i).join('/');
      out.set(parent, mergeGitStatus(out.get(parent) ?? '', status));
    }
  }
  return out;
}

export function listDirectoryTree(options: {
  workspaceRoot: string;
  dirAbsPath: string;
  dirRelPath: string;
  excludeGlobs: readonly string[];
  showHiddenAndIgnored: boolean;
  gitStatuses?: ReadonlyMap<string, GitStatusCode>;
}): FileTreeResponse {
  const { workspaceRoot, dirAbsPath, dirRelPath, excludeGlobs, showHiddenAndIgnored, gitStatuses } =
    options;

  const dirents = readdirSync(dirAbsPath, { withFileTypes: true });
  const entries: FileTreeNode[] = [];

  for (const dirent of dirents) {
    const name = dirent.name;
    const absPath = join(dirAbsPath, name);
    const relPath = toPosixPath(relative(workspaceRoot, absPath));
    const hidden = name.startsWith('.');
    const excluded = isExcludedPath(relPath, excludeGlobs);
    const gitStatus = gitStatuses?.get(relPath) ?? '';
    const ignored = excluded || gitStatus === '!';

    if (!showHiddenAndIgnored && (ignored || hidden)) {
      continue;
    }

    let isDir = dirent.isDirectory();
    let size = 0;
    let mtimeMs = 0;
    try {
      const st = statSync(absPath);
      isDir = st.isDirectory();
      size = isDir ? 0 : st.size;
      mtimeMs = st.mtimeMs;
    } catch {
      // Broken symlink or unreadable entry — skip gracefully
      continue;
    }

    entries.push({
      name,
      path: relPath,
      absPath,
      isDir,
      size,
      mtimeMs,
      gitStatus,
      ignored,
      hidden,
      hasChildren: isDir ? true : undefined,
    });
  }

  // Folders first, then natural case-insensitive sort
  entries.sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
    return a.name.localeCompare(b.name, 'zh-CN', { numeric: true, sensitivity: 'base' });
  });

  const digestSource = entries
    .map((e) => `${e.name}|${e.isDir ? 1 : 0}|${e.size}|${Math.trunc(e.mtimeMs)}|${e.gitStatus}`)
    .join('\n');
  const etag = createHash('sha1').update(digestSource).digest('hex').slice(0, 12);

  return {
    workspace: workspaceRoot,
    dir: toPosixPath(dirRelPath),
    entries,
    etag,
  };
}
