import type {
  GitCommitDetail,
  GitCommitNode,
  GitDiffFile,
  GitGraphResponse,
  GitRefBadge,
} from '../../shared/types.js';
import { toPosixPath } from '../../shared/path-utils.js';
import { runGit } from './git-cli.js';
import { parseUnifiedDiff } from './git-status.js';

interface RawCommit {
  hash: string;
  shortHash: string;
  parents: string[];
  subject: string;
  body: string;
  authorName: string;
  authorEmail: string;
  authorDate: string;
  refs: GitRefBadge[];
}

export function parseRefDecorations(raw: string): GitRefBadge[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  const badges: GitRefBadge[] = [];
  for (const part of trimmed.split(',').map((s) => s.trim()).filter(Boolean)) {
    if (part.startsWith('HEAD -> ')) {
      const target = part.slice('HEAD -> '.length).replace(/^refs\/heads\//, '');
      badges.push({ name: target, type: 'head' });
    } else if (part === 'HEAD') {
      badges.push({ name: 'HEAD', type: 'head' });
    } else if (part.startsWith('tag: ')) {
      const name = part.slice('tag: '.length).replace(/^refs\/tags\//, '');
      badges.push({ name, type: 'tag' });
    } else if (part.startsWith('refs/heads/')) {
      badges.push({ name: part.slice('refs/heads/'.length), type: 'local' });
    } else if (part.startsWith('refs/remotes/')) {
      const name = part.slice('refs/remotes/'.length);
      if (!name.endsWith('/HEAD')) {
        badges.push({ name, type: 'remote' });
      }
    } else {
      badges.push({ name: part, type: 'local' });
    }
  }
  return badges;
}

/**
 * Deterministic multi-lane topology assignment for read-only SVG Git Graph.
 * Preserves parent-child lanes across commits and compacts unused trailing nulls.
 */
export function assignGraphLanes(commits: readonly RawCommit[]): GitCommitNode[] {
  const activeLanes: Array<{ hash: string; colorIndex: number } | null> = [];
  let nextColor = 0;
  const output: GitCommitNode[] = [];

  for (const c of commits) {
    // Find first lane expecting this commit
    let lane = activeLanes.findIndex((slot) => slot?.hash === c.hash);
    let colorIndex: number;
    if (lane === -1) {
      // Place in first empty slot or append new lane
      lane = activeLanes.findIndex((slot) => slot === null);
      colorIndex = nextColor++ % 8;
      if (lane === -1) {
        lane = activeLanes.length;
        activeLanes.push({ hash: c.hash, colorIndex });
      } else {
        activeLanes[lane] = { hash: c.hash, colorIndex };
      }
    } else {
      colorIndex = activeLanes[lane]!.colorIndex;
    }

    const edges: GitCommitNode['edges'] = [];

    // Collapse any duplicate lanes also pointing to this commit (incoming merges)
    for (let idx = 0; idx < activeLanes.length; idx++) {
      if (idx !== lane && activeLanes[idx]?.hash === c.hash) {
        edges.push({
          fromLane: idx,
          toLane: lane,
          colorIndex: activeLanes[idx]!.colorIndex,
          type: 'merge',
        });
        activeLanes[idx] = null;
      }
    }

    // Carry straight edges for unaffected active lanes
    for (let idx = 0; idx < activeLanes.length; idx++) {
      if (idx !== lane && activeLanes[idx] !== null) {
        edges.push({
          fromLane: idx,
          toLane: idx,
          colorIndex: activeLanes[idx]!.colorIndex,
          type: 'straight',
        });
      }
    }

    // Assign parents to lanes
    if (c.parents.length === 0) {
      activeLanes[lane] = null;
    } else {
      const firstParent = c.parents[0];
      const existingFirst = activeLanes.findIndex(
        (slot, idx) => idx !== lane && slot?.hash === firstParent,
      );
      if (existingFirst !== -1) {
        activeLanes[lane] = null;
        edges.push({
          fromLane: lane,
          toLane: existingFirst,
          colorIndex,
          type: 'branch',
        });
      } else {
        activeLanes[lane] = { hash: firstParent, colorIndex };
        edges.push({
          fromLane: lane,
          toLane: lane,
          colorIndex,
          type: 'straight',
        });
      }

      // Secondary parents (merge commit)
      for (let pIdx = 1; pIdx < c.parents.length; pIdx++) {
        const parentHash = c.parents[pIdx];
        let targetLane = activeLanes.findIndex((slot) => slot?.hash === parentHash);
        let targetColor: number;
        if (targetLane === -1) {
          targetLane = activeLanes.findIndex((slot) => slot === null);
          targetColor = nextColor++ % 8;
          if (targetLane === -1) {
            targetLane = activeLanes.length;
            activeLanes.push({ hash: parentHash, colorIndex: targetColor });
          } else {
            activeLanes[targetLane] = { hash: parentHash, colorIndex: targetColor };
          }
        } else {
          targetColor = activeLanes[targetLane]!.colorIndex;
        }
        edges.push({
          fromLane: lane,
          toLane: targetLane,
          colorIndex: targetColor,
          type: 'merge',
        });
      }
    }

    // Trim trailing null slots
    while (activeLanes.length > 0 && activeLanes[activeLanes.length - 1] === null) {
      activeLanes.pop();
    }

    output.push({
      ...c,
      lane,
      colorIndex,
      edges,
    });
  }

  return output;
}

export async function getGitGraph(options: {
  repoRoot: string;
  branch?: string;
  author?: string;
  search?: string;
  skip?: number;
  limit?: number;
}): Promise<GitGraphResponse> {
  const { repoRoot, branch, author, search, skip = 0, limit = 80 } = options;
  const safeLimit = Math.max(10, Math.min(limit, 200));

  // Gather branch names & recent authors for read-only filters
  const [branchRes, authorRes] = await Promise.all([
    runGit(repoRoot, ['for-each-ref', '--format=%(refname:short)', 'refs/heads', 'refs/remotes'], {
      allowNonZero: true,
    }),
    runGit(repoRoot, ['log', '--all', '-n', '300', '--format=%an'], { allowNonZero: true }),
  ]);

  const branches = branchRes.stdout
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => s && !s.endsWith('/HEAD'));

  const authors = [
    ...new Set(
      authorRes.stdout
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  ].sort((a, b) => a.localeCompare(b));

  const format = '%x1e%H%x1f%h%x1f%P%x1f%s%x1f%b%x1f%an%x1f%ae%x1f%aI%x1f%D';
  const args: ['log', ...string[]] = [
    'log',
    '--topo-order',
    '--decorate=full',
    `--format=${format}`,
    `--skip=${Math.max(0, skip)}`,
    `-n`,
    String(safeLimit + 1),
  ];

  if (branch && branch.trim()) {
    // Non-destructive read-only branch filter: never modifies HEAD or worktree
    args.push(branch.trim());
  } else {
    args.push('--all');
  }

  if (author && author.trim()) {
    args.push(`--author=${author.trim()}`);
  }
  if (search && search.trim()) {
    args.push('--regexp-ignore-case', `--grep=${search.trim()}`);
  }

  const logRes = await runGit(repoRoot, args, { allowNonZero: true });
  if (logRes.exitCode !== 0 || !logRes.stdout.trim()) {
    return {
      repoRoot,
      commits: [],
      branches,
      authors,
      hasMore: false,
      nextSkip: skip,
    };
  }

  const rawRecords = logRes.stdout.split('\x1e').filter((r) => r.trim().length > 0);
  const hasMore = rawRecords.length > safeLimit;
  const pageRecords = rawRecords.slice(0, safeLimit);

  const rawCommits: RawCommit[] = pageRecords.map((rec) => {
    const parts = rec.split('\x1f');
    const parentsRaw = (parts[2] ?? '').trim();
    return {
      hash: (parts[0] ?? '').trim(),
      shortHash: (parts[1] ?? '').trim(),
      parents: parentsRaw ? parentsRaw.split(' ').filter(Boolean) : [],
      subject: (parts[3] ?? '').trim(),
      body: (parts[4] ?? '').trim(),
      authorName: (parts[5] ?? '').trim(),
      authorEmail: (parts[6] ?? '').trim(),
      authorDate: (parts[7] ?? '').trim(),
      refs: parseRefDecorations(parts[8] ?? ''),
    };
  });

  return {
    repoRoot,
    commits: assignGraphLanes(rawCommits),
    branches,
    authors,
    hasMore,
    nextSkip: skip + pageRecords.length,
  };
}

export async function getGitCommitDetail(
  repoRoot: string,
  hash: string,
): Promise<GitCommitDetail> {
  const safeHash = hash.trim();
  if (!/^[0-9a-f]{4,40}$/i.test(safeHash)) {
    throw new Error('无效的 Commit Hash');
  }

  const metaFmt = '%H%x1f%h%x1f%P%x1f%s%x1f%b%x1f%an%x1f%ae%x1f%aI';
  const [metaRes, statusRes, numstatRes] = await Promise.all([
    runGit(repoRoot, ['show', '-s', `--format=${metaFmt}`, safeHash]),
    runGit(repoRoot, ['diff-tree', '--no-commit-id', '--name-status', '-r', '--root', safeHash]),
    runGit(repoRoot, ['diff-tree', '--no-commit-id', '--numstat', '-r', '--root', safeHash]),
  ]);

  const parts = metaRes.stdout.split('\x1f');
  const numMap = new Map<string, { additions: number; deletions: number }>();
  for (const line of numstatRes.stdout.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const cols = line.split('\t');
    if (cols.length < 3) continue;
    const additions = cols[0] === '-' ? 0 : Number.parseInt(cols[0], 10) || 0;
    const deletions = cols[1] === '-' ? 0 : Number.parseInt(cols[1], 10) || 0;
    const filePath = toPosixPath(cols[cols.length - 1]);
    numMap.set(filePath, { additions, deletions });
  }

  const files: GitCommitDetail['files'] = [];
  for (const line of statusRes.stdout.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const cols = line.split('\t');
    const rawStatus = cols[0] ?? 'M';
    const statusCode = rawStatus[0] ?? 'M';
    if ((statusCode === 'R' || statusCode === 'C') && cols.length >= 3) {
      const oldPath = toPosixPath(cols[1]);
      const newPath = toPosixPath(cols[2]);
      const nums = numMap.get(newPath) ?? { additions: 0, deletions: 0 };
      files.push({ path: newPath, oldPath, status: statusCode, ...nums });
    } else if (cols.length >= 2) {
      const filePath = toPosixPath(cols[1]);
      const nums = numMap.get(filePath) ?? { additions: 0, deletions: 0 };
      files.push({ path: filePath, status: statusCode, ...nums });
    }
  }

  const parentsRaw = (parts[2] ?? '').trim();
  return {
    hash: (parts[0] ?? safeHash).trim(),
    shortHash: (parts[1] ?? safeHash.slice(0, 7)).trim(),
    parents: parentsRaw ? parentsRaw.split(' ').filter(Boolean) : [],
    subject: (parts[3] ?? '').trim(),
    body: (parts[4] ?? '').trim(),
    authorName: (parts[5] ?? '').trim(),
    authorEmail: (parts[6] ?? '').trim(),
    authorDate: (parts[7] ?? '').trim(),
    files,
  };
}

export async function getGitCommitFileDiff(
  repoRoot: string,
  hash: string,
  relFilePath: string,
): Promise<GitDiffFile> {
  const safeHash = hash.trim();
  if (!/^[0-9a-f]{4,40}$/i.test(safeHash)) {
    throw new Error('无效的 Commit Hash');
  }
  const cleanRel = toPosixPath(relFilePath);
  const res = await runGit(
    repoRoot,
    ['show', '--format=', '--unified=3', safeHash, '--', cleanRel],
    { allowNonZero: true },
  );
  return parseUnifiedDiff(res.stdout, cleanRel);
}

export async function getGitCommitFileContent(
  repoRoot: string,
  hash: string,
  relFilePath: string,
): Promise<{ content: string; hash: string; path: string }> {
  const safeHash = hash.trim();
  if (!/^[0-9a-f]{4,40}$/i.test(safeHash)) {
    throw new Error('无效的 Commit Hash');
  }
  const cleanRel = toPosixPath(relFilePath);
  const res = await runGit(repoRoot, ['show', `${safeHash}:${cleanRel}`]);
  return { content: res.stdout, hash: safeHash, path: cleanRel };
}
