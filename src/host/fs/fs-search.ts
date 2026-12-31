import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import type { SearchFileResult, SearchTextMatch, SearchTextResponse } from '../../shared/types.js';
import { isExcludedPath, toPosixPath } from '../../shared/path-utils.js';
import { runGit } from '../git/git-cli.js';
import { isBufferBinary } from './fs-read-write.js';

const MAX_SEARCH_FILE_SIZE = 2 * 1024 * 1024; // 2 MiB per file for text search

export function searchWorkspaceFiles(options: {
  workspaceRoot: string;
  query: string;
  excludeGlobs: readonly string[];
  showHiddenAndIgnored: boolean;
  limit?: number;
}): SearchFileResult[] {
  const { workspaceRoot, query, excludeGlobs, showHiddenAndIgnored, limit = 100 } = options;
  const q = query.trim().toLowerCase();
  const results: SearchFileResult[] = [];
  const stack: string[] = [workspaceRoot];

  while (stack.length > 0 && results.length < limit * 3) {
    const dir = stack.pop()!;
    let dirents;
    try {
      dirents = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const dirent of dirents) {
      const absPath = join(dir, dirent.name);
      const relPath = toPosixPath(relative(workspaceRoot, absPath));
      if (!showHiddenAndIgnored) {
        if (dirent.name.startsWith('.') || isExcludedPath(relPath, excludeGlobs)) {
          continue;
        }
      } else if (dirent.name === '.git') {
        continue;
      }

      if (dirent.isDirectory()) {
        stack.push(absPath);
      } else if (dirent.isFile()) {
        if (!q || relPath.toLowerCase().includes(q) || fuzzyMatch(q, relPath.toLowerCase())) {
          const parent = dirname(relPath);
          results.push({
            path: relPath,
            absPath,
            name: dirent.name,
            dir: parent === '.' ? '' : parent,
          });
        }
      }
    }
  }

  // Rank exact basename matches higher
  results.sort((a, b) => {
    if (!q) return a.path.localeCompare(b.path);
    const aName = a.name.toLowerCase();
    const bName = b.name.toLowerCase();
    const aStarts = aName.startsWith(q) ? 0 : aName.includes(q) ? 1 : 2;
    const bStarts = bName.startsWith(q) ? 0 : bName.includes(q) ? 1 : 2;
    if (aStarts !== bStarts) return aStarts - bStarts;
    return a.path.length - b.path.length || a.path.localeCompare(b.path);
  });

  return results.slice(0, limit);
}

function fuzzyMatch(needle: string, haystack: string): boolean {
  let ni = 0;
  for (let hi = 0; hi < haystack.length && ni < needle.length; hi++) {
    if (haystack[hi] === needle[ni]) ni++;
  }
  return ni === needle.length;
}

export async function searchWorkspaceText(options: {
  workspaceRoot: string;
  query: string;
  isRegex?: boolean;
  caseSensitive?: boolean;
  excludeGlobs: readonly string[];
  showHiddenAndIgnored?: boolean;
  limit?: number;
}): Promise<SearchTextResponse> {
  const {
    workspaceRoot,
    query,
    isRegex = false,
    caseSensitive = false,
    excludeGlobs,
    showHiddenAndIgnored = false,
    limit = 300,
  } = options;

  if (!query.trim()) {
    return { query, engine: 'node', truncated: false, matches: [] };
  }

  // Try fast `git grep` inside a Git repository when not searching ignored files
  if (!showHiddenAndIgnored && existsSync(join(workspaceRoot, '.git'))) {
    const gitResult = await tryGitGrep({
      workspaceRoot,
      query,
      isRegex,
      caseSensitive,
      excludeGlobs,
      limit,
    });
    if (gitResult) return gitResult;
  }

  return nodeStreamSearch({
    workspaceRoot,
    query,
    isRegex,
    caseSensitive,
    excludeGlobs,
    showHiddenAndIgnored,
    limit,
  });
}

async function tryGitGrep(options: {
  workspaceRoot: string;
  query: string;
  isRegex: boolean;
  caseSensitive: boolean;
  excludeGlobs: readonly string[];
  limit: number;
}): Promise<SearchTextResponse | null> {
  const { workspaceRoot, query, isRegex, caseSensitive, excludeGlobs, limit } = options;
  const args: ['grep', ...string[]] = ['grep', '-n', '-I', '--column', '--no-color'];
  if (!caseSensitive) args.push('-i');
  if (isRegex) {
    args.push('-E');
  } else {
    args.push('-F');
  }
  args.push('-e', query);

  const res = await runGit(workspaceRoot, args, {
    allowNonZero: true,
    maxBuffer: 8 * 1024 * 1024,
  });
  if (res.exitCode === 0) {
    return parseGitGrepOutput(res.stdout, query, isRegex, caseSensitive, excludeGlobs, limit);
  }
  // git grep exits with code 1 when zero matches found
  if (res.exitCode === 1) {
    return { query, engine: 'git-grep', truncated: false, matches: [] };
  }
  return null;
}

function parseGitGrepOutput(
  stdout: string,
  query: string,
  isRegex: boolean,
  caseSensitive: boolean,
  excludeGlobs: readonly string[],
  limit: number,
): SearchTextResponse {
  const matches: SearchTextMatch[] = [];
  let truncated = false;
  const lines = stdout.split(/\r?\n/);
  const matcher = buildMatcher(query, isRegex, caseSensitive);

  for (const rawLine of lines) {
    if (!rawLine) continue;
    // format: path:line:col:content
    const firstColon = rawLine.indexOf(':');
    if (firstColon <= 0) continue;
    const secondColon = rawLine.indexOf(':', firstColon + 1);
    if (secondColon <= firstColon) continue;
    const thirdColon = rawLine.indexOf(':', secondColon + 1);
    if (thirdColon <= secondColon) continue;

    const path = toPosixPath(rawLine.slice(0, firstColon));
    if (isExcludedPath(path, excludeGlobs)) continue;

    const line = Number.parseInt(rawLine.slice(firstColon + 1, secondColon), 10);
    const column = Number.parseInt(rawLine.slice(secondColon + 1, thirdColon), 10);
    const preview = rawLine.slice(thirdColon + 1).slice(0, 300);

    if (Number.isNaN(line) || Number.isNaN(column)) continue;
    const m = matcher.exec(preview);
    matches.push({
      path,
      line,
      column,
      preview,
      matchText: m?.[0] ?? query,
    });
    if (matches.length >= limit) {
      truncated = true;
      break;
    }
  }

  return { query, engine: 'git-grep', truncated, matches };
}

function buildMatcher(query: string, isRegex: boolean, caseSensitive: boolean): RegExp {
  const flags = caseSensitive ? '' : 'i';
  if (isRegex) {
    return new RegExp(query, flags);
  }
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(escaped, flags);
}

function nodeStreamSearch(options: {
  workspaceRoot: string;
  query: string;
  isRegex: boolean;
  caseSensitive: boolean;
  excludeGlobs: readonly string[];
  showHiddenAndIgnored: boolean;
  limit: number;
}): SearchTextResponse {
  const { workspaceRoot, query, isRegex, caseSensitive, excludeGlobs, showHiddenAndIgnored, limit } =
    options;
  const matcher = buildMatcher(query, isRegex, caseSensitive);
  const matches: SearchTextMatch[] = [];
  let truncated = false;

  const stack: string[] = [workspaceRoot];
  while (stack.length > 0 && !truncated) {
    const dir = stack.pop()!;
    let dirents;
    try {
      dirents = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const dirent of dirents) {
      if (truncated) break;
      const absPath = join(dir, dirent.name);
      const relPath = toPosixPath(relative(workspaceRoot, absPath));
      if (dirent.name === '.git') continue;
      if (!showHiddenAndIgnored && (dirent.name.startsWith('.') || isExcludedPath(relPath, excludeGlobs))) {
        continue;
      }

      if (dirent.isDirectory()) {
        stack.push(absPath);
        continue;
      }
      if (!dirent.isFile()) continue;

      let buf: Buffer;
      try {
        const st = statSync(absPath);
        if (st.size === 0 || st.size > MAX_SEARCH_FILE_SIZE) continue;
        buf = readFileSync(absPath);
      } catch {
        continue;
      }
      if (isBufferBinary(buf)) continue;

      const text = buf.toString('utf-8');
      const lines = text.split(/\r?\n/);
      for (let idx = 0; idx < lines.length; idx++) {
        const lineText = lines[idx];
        const m = matcher.exec(lineText);
        if (m) {
          matches.push({
            path: relPath,
            line: idx + 1,
            column: (m.index ?? 0) + 1,
            preview: lineText.slice(0, 300),
            matchText: m[0],
          });
          if (matches.length >= limit) {
            truncated = true;
            break;
          }
        }
      }
    }
  }

  return { query, engine: 'node', truncated, matches };
}
