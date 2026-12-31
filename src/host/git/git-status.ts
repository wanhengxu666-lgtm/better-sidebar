import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';
import type {
  GitDiffFile,
  GitDiffLine,
  GitFileEntry,
  GitRepoInfo,
  GitStatusCode,
  GitStatusResponse,
} from '../../shared/types.js';
import { isExcludedPath, toPosixPath } from '../../shared/path-utils.js';
import { isBufferBinary } from '../fs/fs-read-write.js';
import { getGitTopLevel, runGit } from './git-cli.js';

function normalizeStatusChar(ch: string): GitStatusCode {
  if (
    ch === 'M' ||
    ch === 'A' ||
    ch === 'D' ||
    ch === 'R' ||
    ch === 'C' ||
    ch === 'U' ||
    ch === '?' ||
    ch === '!'
  ) {
    return ch;
  }
  return '';
}

const MERGE_CODES = new Set(['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU']);

export async function discoverGitRepos(
  workspaceRoot: string,
  excludeGlobs: readonly string[],
): Promise<GitRepoInfo[]> {
  const roots = new Set<string>();
  const top = await getGitTopLevel(workspaceRoot);
  if (top) {
    roots.add(resolve(top));
  }

  // Scan nested repos up to depth 3
  const scan = (dir: string, depth: number) => {
    if (depth > 3) return;
    let dirents;
    try {
      dirents = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const dirent of dirents) {
      if (!dirent.isDirectory()) continue;
      if (dirent.name === '.git') continue;
      const abs = join(dir, dirent.name);
      const rel = toPosixPath(relative(workspaceRoot, abs));
      if (isExcludedPath(rel, excludeGlobs)) continue;
      if (existsSync(join(abs, '.git'))) {
        roots.add(resolve(abs));
        continue;
      }
      scan(abs, depth + 1);
    }
  };
  scan(workspaceRoot, 1);

  const infos: GitRepoInfo[] = [];
  for (const repoRoot of roots) {
    const status = await getGitStatus(repoRoot);
    if (!status.isRepo) continue;
    const relRoot = toPosixPath(relative(workspaceRoot, repoRoot));
    infos.push({
      root: repoRoot,
      relRoot: relRoot || '.',
      name: basename(repoRoot),
      branch: status.branch || '(无提交)',
      headShort: status.headShort,
      dirtyCount: status.merge.length + status.staged.length + status.changes.length,
    });
  }

  infos.sort((a, b) => (a.relRoot === '.' ? -1 : b.relRoot === '.' ? 1 : a.relRoot.localeCompare(b.relRoot)));
  return infos;
}

export async function getGitStatus(repoRoot: string): Promise<GitStatusResponse> {
  const top = await getGitTopLevel(repoRoot);
  if (!top) {
    return {
      isRepo: false,
      repoRoot,
      branch: '',
      headHash: '',
      headShort: '',
      ahead: 0,
      behind: 0,
      merge: [],
      staged: [],
      changes: [],
      etag: 'none',
    };
  }

  const canonicalRoot = resolve(top);
  const [statusRes, headRes] = await Promise.all([
    runGit(canonicalRoot, ['status', '--porcelain=v1', '-z', '-b'], { allowNonZero: true }),
    runGit(canonicalRoot, ['rev-parse', 'HEAD'], { allowNonZero: true }),
  ]);

  const headHash = headRes.exitCode === 0 ? headRes.stdout.trim() : '';
  const headShort = headHash ? headHash.slice(0, 7) : '';

  let branch = '';
  let ahead = 0;
  let behind = 0;
  const merge: GitFileEntry[] = [];
  const staged: GitFileEntry[] = [];
  const changes: GitFileEntry[] = [];

  const tokens = statusRes.stdout.split('\0');
  let i = 0;
  while (i < tokens.length) {
    const token = tokens[i];
    i++;
    if (!token) continue;

    if (token.startsWith('## ')) {
      const header = token.slice(3);
      const aheadMatch = header.match(/ahead (\d+)/);
      const behindMatch = header.match(/behind (\d+)/);
      if (aheadMatch) ahead = Number.parseInt(aheadMatch[1], 10);
      if (behindMatch) behind = Number.parseInt(behindMatch[1], 10);
      const cleanHeader = header.replace(/^No commits yet on /, '').replace(/^Initial commit on /, '');
      branch = cleanHeader.split('...')[0].split(' [')[0].trim();
      continue;
    }

    if (token.length < 4) continue;
    const x = token[0];
    const y = token[1];
    const xy = `${x}${y}`;
    const rawPath = token.slice(3);
    let origPath: string | undefined;

    // For rename/copy in -z porcelain v1, the NEXT NUL-separated token is the original path
    if (x === 'R' || x === 'C' || y === 'R' || y === 'C') {
      origPath = tokens[i];
      i++;
    }

    const posixPath = toPosixPath(rawPath);
    const absPath = join(canonicalRoot, posixPath);
    const indexStatus = normalizeStatusChar(x);
    const worktreeStatus = normalizeStatusChar(y);

    if (MERGE_CODES.has(xy)) {
      merge.push({
        path: posixPath,
        absPath,
        origPath: origPath ? toPosixPath(origPath) : undefined,
        indexStatus,
        worktreeStatus,
        status: 'U',
        group: 'merge',
      });
      continue;
    }

    if (xy === '??') {
      changes.push({
        path: posixPath,
        absPath,
        indexStatus: '',
        worktreeStatus: '?',
        status: '?',
        group: 'changes',
      });
      continue;
    }

    if (x !== ' ' && x !== '?' && x !== '!') {
      staged.push({
        path: posixPath,
        absPath,
        origPath: origPath ? toPosixPath(origPath) : undefined,
        indexStatus,
        worktreeStatus,
        status: indexStatus || 'M',
        group: 'staged',
      });
    }

    if (y !== ' ' && y !== '?' && y !== '!') {
      changes.push({
        path: posixPath,
        absPath,
        origPath: origPath ? toPosixPath(origPath) : undefined,
        indexStatus,
        worktreeStatus,
        status: worktreeStatus || 'M',
        group: 'changes',
      });
    }
  }

  const etag = createHash('sha1')
    .update(statusRes.stdout + '|' + headHash)
    .digest('hex')
    .slice(0, 12);

  return {
    isRepo: true,
    repoRoot: canonicalRoot,
    branch,
    headHash,
    headShort,
    ahead,
    behind,
    merge,
    staged,
    changes,
    etag,
  };
}

export async function getWorkspaceGitFileStatusMap(
  workspaceRoot: string,
): Promise<Map<string, GitStatusCode>> {
  const result = new Map<string, GitStatusCode>();
  const status = await getGitStatus(workspaceRoot);
  if (!status.isRepo) return result;

  const canonicalWs = resolve(workspaceRoot);
  const all = [...status.changes, ...status.staged, ...status.merge];
  for (const item of all) {
    const relFromWs = toPosixPath(relative(canonicalWs, item.absPath));
    if (!relFromWs || relFromWs.startsWith('..')) continue;
    result.set(relFromWs, item.status);
  }
  return result;
}

export function parseUnifiedDiff(rawDiff: string, fallbackPath: string): GitDiffFile {
  const lines: GitDiffLine[] = [];
  let additions = 0;
  let deletions = 0;
  let isBinary = false;
  let oldLine = 0;
  let newLine = 0;
  let status = 'M';

  for (const raw of rawDiff.split(/\r?\n/)) {
    if (raw.startsWith('Binary files ') || raw.startsWith('GIT binary patch')) {
      isBinary = true;
      lines.push({ type: 'meta', oldLine: null, newLine: null, content: raw });
      continue;
    }
    if (raw.startsWith('new file mode')) {
      status = 'A';
      lines.push({ type: 'meta', oldLine: null, newLine: null, content: raw });
      continue;
    }
    if (raw.startsWith('deleted file mode')) {
      status = 'D';
      lines.push({ type: 'meta', oldLine: null, newLine: null, content: raw });
      continue;
    }
    if (
      raw.startsWith('diff --git ') ||
      raw.startsWith('index ') ||
      raw.startsWith('--- ') ||
      raw.startsWith('+++ ') ||
      raw.startsWith('rename ') ||
      raw.startsWith('similarity ')
    ) {
      lines.push({ type: 'meta', oldLine: null, newLine: null, content: raw });
      continue;
    }
    if (raw.startsWith('@@')) {
      const m = raw.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
      if (m) {
        oldLine = Number.parseInt(m[1], 10);
        newLine = Number.parseInt(m[2], 10);
      }
      lines.push({ type: 'hunk', oldLine: null, newLine: null, content: raw });
      continue;
    }
    if (raw.startsWith('+')) {
      additions++;
      lines.push({ type: 'add', oldLine: null, newLine: newLine++, content: raw.slice(1) });
      continue;
    }
    if (raw.startsWith('-')) {
      deletions++;
      lines.push({ type: 'del', oldLine: oldLine++, newLine: null, content: raw.slice(1) });
      continue;
    }
    if (raw.startsWith(' ')) {
      lines.push({ type: 'context', oldLine: oldLine++, newLine: newLine++, content: raw.slice(1) });
      continue;
    }
    if (raw === '\\ No newline at end of file') {
      lines.push({ type: 'meta', oldLine: null, newLine: null, content: raw });
    }
  }

  return {
    path: toPosixPath(fallbackPath),
    status,
    isBinary,
    additions,
    deletions,
    lines,
  };
}

export async function getGitDiffForFile(
  repoRoot: string,
  relFilePath: string,
  staged = false,
): Promise<GitDiffFile> {
  const cleanRel = toPosixPath(relFilePath);
  const args: ['diff', ...string[]] = staged
    ? ['diff', '--cached', '--unified=3', '--', cleanRel]
    : ['diff', '--unified=3', '--', cleanRel];

  const res = await runGit(repoRoot, args, { allowNonZero: true });
  if (res.stdout.trim()) {
    return parseUnifiedDiff(res.stdout, cleanRel);
  }

  // Handle untracked file (not in git index yet)
  if (!staged) {
    const absPath = join(repoRoot, cleanRel);
    if (existsSync(absPath)) {
      const st = statSync(absPath);
      if (st.isFile() && st.size <= 2 * 1024 * 1024) {
        const buf = readFileSync(absPath);
        if (isBufferBinary(buf)) {
          return {
            path: cleanRel,
            status: '?',
            isBinary: true,
            additions: 0,
            deletions: 0,
            lines: [{ type: 'meta', oldLine: null, newLine: null, content: '二进制新文件（未跟踪）' }],
          };
        }
        const textLines = buf.toString('utf-8').replace(/\r\n/g, '\n').split('\n');
        const diffLines: GitDiffLine[] = [
          { type: 'hunk', oldLine: null, newLine: null, content: `@@ -0,0 +1,${textLines.length} @@ (新文件)` },
          ...textLines.map((content, idx) => ({
            type: 'add' as const,
            oldLine: null,
            newLine: idx + 1,
            content,
          })),
        ];
        return {
          path: cleanRel,
          status: '?',
          isBinary: false,
          additions: textLines.length,
          deletions: 0,
          lines: diffLines,
        };
      }
    }
  }

  return {
    path: cleanRel,
    status: 'M',
    isBinary: false,
    additions: 0,
    deletions: 0,
    lines: [],
  };
}

export async function getFileGitChangedLines(
  repoRoot: string,
  relFilePath: string,
): Promise<{ added: number[]; modified: number[]; deleted: number[] }> {
  const added: number[] = [];
  const modified: number[] = [];
  const deleted: number[] = [];

  const res = await runGit(repoRoot, ['diff', '-U0', 'HEAD', '--', toPosixPath(relFilePath)], {
    allowNonZero: true,
  });
  if (res.exitCode !== 0 || !res.stdout) {
    return { added, modified, deleted };
  }

  for (const line of res.stdout.split(/\r?\n/)) {
    const m = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
    if (!m) continue;
    const oldCount = m[2] === undefined ? 1 : Number.parseInt(m[2], 10);
    const newStart = Number.parseInt(m[3], 10);
    const newCount = m[4] === undefined ? 1 : Number.parseInt(m[4], 10);

    if (oldCount === 0 && newCount > 0) {
      for (let ln = newStart; ln < newStart + newCount; ln++) added.push(ln);
    } else if (newCount === 0 && oldCount > 0) {
      deleted.push(Math.max(1, newStart));
    } else {
      for (let ln = newStart; ln < newStart + newCount; ln++) modified.push(ln);
    }
  }

  return { added, modified, deleted };
}
