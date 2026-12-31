import { describe, expect, it } from 'vitest';
import {
  cleanCommitSuggestion,
  generateLocalCommitDraft,
} from '../../src/shared/commit-message.js';
import {
  fileUriToLocalPath,
  inferViewerHint,
  isExcludedPath,
  localPathToFileUri,
  matchGlobPattern,
} from '../../src/shared/path-utils.js';

describe('path-utils', () => {
  it('matches exclude globs across nested segments and wildcards', () => {
    expect(matchGlobPattern('node_modules/react/index.js', 'node_modules')).toBe(true);
    expect(matchGlobPattern('apps/web/dist/main.js', 'dist')).toBe(true);
    expect(matchGlobPattern('logs/debug.log', '*.log')).toBe(true);
    expect(matchGlobPattern('src/client/App.tsx', 'src/**/*.tsx')).toBe(true);
    expect(isExcludedPath('src/client/App.tsx', ['node_modules', 'dist', '*.log'])).toBe(false);
  });

  it('infers file viewer hints accurately', () => {
    expect(inferViewerHint('README.md')).toBe('markdown');
    expect(inferViewerHint('demo/page.html')).toBe('html');
    expect(inferViewerHint('logs/transcript.jsonl')).toBe('jsonl');
    expect(inferViewerHint('src/index.ts')).toBe('code');
    expect(inferViewerHint('assets/logo.png')).toBe('binary');
    expect(inferViewerHint('data/raw.txt', true)).toBe('binary');
  });

  it('converts Windows file URIs round-trip with Unicode characters', () => {
    const winPath = 'd:\\工作区\\核心文檔\\better-sidebar\\README.md';
    const uri = localPathToFileUri(winPath);
    expect(uri.startsWith('file:///d:/')).toBe(true);
    expect(fileUriToLocalPath(uri)).toBe(winPath);
  });
});

describe('commit-message', () => {
  it('generates Conventional Commits local drafts by file type and scope', () => {
    expect(generateLocalCommitDraft([{ path: 'README.md', status: 'M' }])).toBe(
      'docs: 更新 README.md',
    );
    expect(
      generateLocalCommitDraft([{ path: 'tests/host/git.test.ts', status: 'A' }]),
    ).toBe('test(tests): 新增 git.test.ts');
    expect(
      generateLocalCommitDraft([
        { path: 'src/client/editor/a.ts', status: 'A' },
        { path: 'src/client/editor/b.ts', status: 'M' },
      ]),
    ).toContain('feat(editor):');
  });

  it('strips markdown fences from AI commit responses', () => {
    const raw = '```text\nfeat(git): 新增只读多泳道提交图谱\n```';
    expect(cleanCommitSuggestion(raw)).toBe('feat(git): 新增只读多泳道提交图谱');
  });
});
