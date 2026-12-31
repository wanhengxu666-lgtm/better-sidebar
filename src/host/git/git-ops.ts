import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { BetterSidebarSettings } from '../../shared/types.js';
import { toPosixPath } from '../../shared/path-utils.js';
import { deleteFsEntry } from '../fs/fs-ops.js';
import { runGit } from './git-cli.js';
import { getGitStatus } from './git-status.js';

export async function gitStageFiles(repoRoot: string, paths: readonly string[]): Promise<void> {
  if (paths.length === 0) {
    await runGit(repoRoot, ['add', '-A']);
    return;
  }
  const clean = paths.map((p) => toPosixPath(p)).filter(Boolean);
  await runGit(repoRoot, ['add', '--', ...clean]);
}

export async function gitUnstageFiles(repoRoot: string, paths: readonly string[]): Promise<void> {
  const headCheck = await runGit(repoRoot, ['rev-parse', '--verify', 'HEAD'], { allowNonZero: true });
  const hasHead = headCheck.exitCode === 0;
  const clean = paths.map((p) => toPosixPath(p)).filter(Boolean);

  if (hasHead) {
    if (clean.length === 0) {
      await runGit(repoRoot, ['reset', 'HEAD']);
    } else {
      await runGit(repoRoot, ['reset', 'HEAD', '--', ...clean]);
    }
  } else {
    if (clean.length === 0) {
      await runGit(repoRoot, ['rm', '--cached', '-r', '.']);
    } else {
      await runGit(repoRoot, ['rm', '--cached', '--', ...clean]);
    }
  }
}

export async function gitDiscardFiles(
  repoRoot: string,
  paths: readonly string[],
  settings: Pick<BetterSidebarSettings, 'allowOutsideWorkspace' | 'allowedExtraDirs'>,
): Promise<{ discarded: string[] }> {
  const status = await getGitStatus(repoRoot);
  const untrackedSet = new Set(
    status.changes.filter((c) => c.status === '?').map((c) => c.path),
  );
  const targets =
    paths.length > 0 ? paths.map((p) => toPosixPath(p)).filter(Boolean) : status.changes.map((c) => c.path);

  const trackedTargets: string[] = [];
  const untrackedTargets: string[] = [];

  for (const p of targets) {
    if (untrackedSet.has(p)) {
      untrackedTargets.push(p);
    } else {
      trackedTargets.push(p);
    }
  }

  if (trackedTargets.length > 0) {
    await runGit(repoRoot, ['checkout', '--', ...trackedTargets]);
  }

  for (const rel of untrackedTargets) {
    const abs = join(repoRoot, rel);
    if (existsSync(abs)) {
      await deleteFsEntry(repoRoot, rel, settings, { permanent: false });
    }
  }

  return { discarded: [...trackedTargets, ...untrackedTargets] };
}

export async function gitCommitChanges(
  repoRoot: string,
  message: string,
): Promise<{ hash: string; summary: string }> {
  const trimmed = message.trim();
  if (!trimmed) {
    throw new Error('提交信息不能为空');
  }
  const res = await runGit(repoRoot, ['commit', '-m', trimmed]);
  const head = await runGit(repoRoot, ['rev-parse', '--short', 'HEAD'], { allowNonZero: true });
  return {
    hash: head.stdout.trim(),
    summary: res.stdout.trim() || trimmed,
  };
}

export async function gitInitRepo(dirPath: string): Promise<{ ok: true }> {
  await runGit(dirPath, ['init']);
  return { ok: true };
}
