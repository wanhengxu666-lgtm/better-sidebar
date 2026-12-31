import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/**
 * Strictly allowlisted Git subcommands permitted in Better Sidebar.
 * Remote network operations (push/pull/fetch) and branch-switching/history-rewriting
 * operations (rebase/merge/cherry-pick/stash/branch mutations) are unrepresentable by type.
 */
export type AllowedGitSubcommand =
  | 'rev-parse'
  | 'status'
  | 'diff'
  | 'diff-tree'
  | 'log'
  | 'for-each-ref'
  | 'show'
  | 'grep'
  | 'add'
  | 'reset'
  | 'rm'
  | 'checkout'
  | 'commit'
  | 'init';

export type AllowedGitArgs = readonly [AllowedGitSubcommand, ...string[]];

const ALLOWED_SUBCOMMANDS: ReadonlySet<string> = new Set<AllowedGitSubcommand>([
  'rev-parse',
  'status',
  'diff',
  'diff-tree',
  'log',
  'for-each-ref',
  'show',
  'grep',
  'add',
  'reset',
  'rm',
  'checkout',
  'commit',
  'init',
]);

export function assertSafeGitArgs(args: AllowedGitArgs): void {
  const subcommand = args[0];
  if (!ALLOWED_SUBCOMMANDS.has(subcommand)) {
    throw new Error(`禁止执行未授权的 Git 子命令：${subcommand}`);
  }
  if (subcommand === 'checkout' && !args.includes('--')) {
    throw new Error('禁止在工作台执行分支切换（git checkout 仅允许携带 "--" 还原工作区文件）');
  }
  if (subcommand === 'reset' && args.some((a) => a === '--hard' || a === '--merge')) {
    throw new Error('禁止在工作台执行破坏性 git reset --hard / --merge');
  }
  if (subcommand === 'rm' && !args.includes('--cached')) {
    throw new Error('禁止通过 git rm 删除磁盘文件（仅允许 --cached 取消暂存）');
  }
}

export interface GitCommandResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export async function runGit(
  cwd: string,
  args: AllowedGitArgs,
  options: { allowNonZero?: boolean; maxBuffer?: number; timeoutMs?: number } = {},
): Promise<GitCommandResult> {
  assertSafeGitArgs(args);
  const fullArgs = ['-c', 'core.quotepath=false', '-c', 'color.ui=false', ...args];
  try {
    const { stdout, stderr } = await execFileAsync('git', fullArgs, {
      cwd,
      encoding: 'utf-8',
      maxBuffer: options.maxBuffer ?? 16 * 1024 * 1024,
      timeout: options.timeoutMs ?? 20_000,
      windowsHide: true,
    });
    return { stdout, stderr, exitCode: 0 };
  } catch (err: unknown) {
    const e = err as { stdout?: string; stderr?: string; code?: number | string; message?: string };
    const exitCode = typeof e.code === 'number' ? e.code : 1;
    if (options.allowNonZero) {
      return {
        stdout: e.stdout ?? '',
        stderr: e.stderr ?? e.message ?? '',
        exitCode,
      };
    }
    throw new Error((e.stderr || e.message || 'git 命令执行失败').trim());
  }
}

export async function getGitTopLevel(dir: string): Promise<string | null> {
  const res = await runGit(dir, ['rev-parse', '--show-toplevel'], { allowNonZero: true });
  if (res.exitCode !== 0) return null;
  const trimmed = res.stdout.trim();
  return trimmed || null;
}
