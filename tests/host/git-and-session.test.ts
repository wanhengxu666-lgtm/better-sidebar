import { execFile } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  getGitCommitDetail,
  getGitCommitFileContent,
  getGitCommitFileDiff,
  getGitGraph,
} from '../../src/host/git/git-graph.js';
import { gitCommitChanges, gitStageFiles, gitUnstageFiles } from '../../src/host/git/git-ops.js';
import { getGitDiffForFile, getGitStatus } from '../../src/host/git/git-status.js';
import { getSessionAiEdits } from '../../src/host/session/ai-edits.js';

const execFileAsync = promisify(execFile);
async function fixtureGit(cwd: string, args: string[]): Promise<void> {
  await execFileAsync('git', ['-c', 'core.quotepath=false', ...args], { cwd, windowsHide: true });
}

describe('host git & session ai-edits', () => {
  let repoDir: string;
  let dataDir: string;

  beforeEach(async () => {
    repoDir = mkdtempSync(join(tmpdir(), 'bsb-git-'));
    dataDir = mkdtempSync(join(tmpdir(), 'bsb-data-'));

    await fixtureGit(repoDir, ['init', '-b', 'main']);
    await fixtureGit(repoDir, ['config', 'user.name', 'Test User']);
    await fixtureGit(repoDir, ['config', 'user.email', 'test@example.com']);

    writeFileSync(join(repoDir, 'README.md'), '# Init\n', 'utf-8');
    await fixtureGit(repoDir, ['add', '.']);
    await fixtureGit(repoDir, ['commit', '-m', 'chore: initial commit']);

    // Create a feature branch and merge it back to test multi-lane graph
    await fixtureGit(repoDir, ['checkout', '-b', 'feat/demo']);
    writeFileSync(join(repoDir, '中文文件.txt'), '第一行\n', 'utf-8');
    await fixtureGit(repoDir, ['add', '.']);
    await fixtureGit(repoDir, ['commit', '-m', 'feat: add Chinese file']);

    await fixtureGit(repoDir, ['checkout', 'main']);
    writeFileSync(join(repoDir, 'main-only.txt'), 'main line\n', 'utf-8');
    await fixtureGit(repoDir, ['add', '.']);
    await fixtureGit(repoDir, ['commit', '-m', 'feat: main progress']);

    await fixtureGit(repoDir, ['merge', '--no-ff', 'feat/demo', '-m', 'Merge branch feat/demo']);
    await fixtureGit(repoDir, ['tag', 'v0.1.0']);
  });

  afterEach(() => {
    rmSync(repoDir, { recursive: true, force: true });
    rmSync(dataDir, { recursive: true, force: true });
  });

  it('handles Chinese paths, stage/unstage/commit, and diff parsing', async () => {
    writeFileSync(join(repoDir, '中文文件.txt'), '第一行\n第二行新增\n', 'utf-8');
    writeFileSync(join(repoDir, 'untracked.md'), 'hello\nworld\n', 'utf-8');

    const st1 = await getGitStatus(repoDir);
    expect(st1.isRepo).toBe(true);
    expect(st1.branch).toBe('main');
    expect(st1.changes.map((c) => c.path)).toContain('中文文件.txt');
    expect(st1.changes.map((c) => c.path)).toContain('untracked.md');

    const diffUntracked = await getGitDiffForFile(repoDir, 'untracked.md', false);
    expect(diffUntracked.additions).toBe(3);

    await gitStageFiles(repoDir, ['中文文件.txt']);
    const st2 = await getGitStatus(repoDir);
    expect(st2.staged.map((c) => c.path)).toEqual(['中文文件.txt']);

    await gitUnstageFiles(repoDir, ['中文文件.txt']);
    const st3 = await getGitStatus(repoDir);
    expect(st3.staged.length).toBe(0);

    await gitStageFiles(repoDir, ['中文文件.txt']);
    const committed = await gitCommitChanges(repoDir, 'docs: 更新中文文件');
    expect(committed.hash.length).toBeGreaterThanOrEqual(4);
  });

  it('builds read-only multi-lane commit graph with branch/author filters and historical file views', async () => {
    const graphAll = await getGitGraph({ repoRoot: repoDir });
    expect(graphAll.commits.length).toBe(4);
    expect(graphAll.branches).toContain('main');
    expect(graphAll.branches).toContain('feat/demo');
    expect(graphAll.authors).toContain('Test User');

    const mergeNode = graphAll.commits[0];
    expect(mergeNode.parents.length).toBe(2);
    expect(mergeNode.refs.some((r) => r.type === 'tag' && r.name === 'v0.1.0')).toBe(true);
    expect(mergeNode.edges.some((e) => e.type === 'merge')).toBe(true);

    // Non-destructive branch filter
    const featOnly = await getGitGraph({ repoRoot: repoDir, branch: 'feat/demo' });
    expect(featOnly.commits.length).toBe(2);

    const featCommit = featOnly.commits[0];
    const detail = await getGitCommitDetail(repoDir, featCommit.hash);
    expect(detail.files.some((f) => f.path === '中文文件.txt')).toBe(true);

    const histContent = await getGitCommitFileContent(repoDir, featCommit.hash, '中文文件.txt');
    expect(histContent.content).toBe('第一行\n');

    const histDiff = await getGitCommitFileDiff(repoDir, featCommit.hash, '中文文件.txt');
    expect(histDiff.additions).toBe(1);
  });

  it('aggregates session AI edits from both hook JSONL and transcript backfill', () => {
    const convId = 'conv-test-123';
    const aiEditsDir = join(dataDir, 'ai-edits');
    const brainDir = join(dataDir, 'brain');
    mkdirSync(aiEditsDir, { recursive: true });
    mkdirSync(join(brainDir, convId, '.system_generated', 'logs'), { recursive: true });

    writeFileSync(
      join(aiEditsDir, `${convId}.jsonl`),
      JSON.stringify({
        sessionId: convId,
        cwd: repoDir,
        path: join(repoDir, 'README.md'),
        toolName: 'edit_file',
        timestamp: '2026-12-31T08:00:00Z',
      }) + '\n',
      'utf-8',
    );

    writeFileSync(
      join(brainDir, convId, '.system_generated', 'logs', 'transcript.jsonl'),
      JSON.stringify({
        timestamp: '2026-12-31T07:55:00Z',
        toolCall: {
          name: 'write_file',
          args: { Path: join(repoDir, 'main-only.txt') },
        },
      }) + '\n',
      'utf-8',
    );

    const res = getSessionAiEdits({
      aiEditsDir,
      conversationId: convId,
      workspaceRoot: repoDir,
      brainDir,
    });
    expect(res.edits.map((e) => e.path)).toEqual(['README.md', 'main-only.txt']);
    expect(res.edits[0].source).toBe('hook');
    expect(res.edits[1].source).toBe('transcript');
  });
});
