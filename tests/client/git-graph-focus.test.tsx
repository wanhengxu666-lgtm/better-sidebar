// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GitCommitDetail, GitGraphResponse } from '../../src/shared/types.js';
import { apiClient } from '../../src/client/core/api-client.js';
import { GitGraphSection } from '../../src/client/changes/GitGraphSection.js';

const MOCK_GRAPH: GitGraphResponse = {
  repoRoot: 'C:\\seed',
  branches: ['main'],
  authors: ['Verify Bot'],
  hasMore: false,
  nextSkip: 1,
  commits: [
    {
      hash: 'abcdef1234567890abcdef1234567890abcdef12',
      shortHash: 'abcdef1',
      parents: [],
      authorName: 'Verify Bot',
      authorEmail: 'verify@local',
      authorDate: '2026-12-31T08:00:00Z',
      subject: 'feat: 测试焦点保留提交',
      body: '',
      refs: [{ type: 'head', name: 'HEAD -> main' }],
      lane: 0,
      colorIndex: 0,
      edges: [],
    },
  ],
};

const MOCK_DETAIL: GitCommitDetail = {
  hash: 'abcdef1234567890abcdef1234567890abcdef12',
  shortHash: 'abcdef1',
  parents: [],
  authorName: 'Verify Bot',
  authorEmail: 'verify@local',
  authorDate: '2026-12-31T08:00:00Z',
  subject: 'feat: 测试焦点保留提交',
  body: '验证后台 gitRevision 刷新时详情抽屉不会消失',
  files: [{ path: 'src/app.ts', status: 'M', additions: 3, deletions: 1 }],
};

describe('GitGraphSection focus retention across background refreshes', () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
    vi.spyOn(apiClient, 'getGitGraph').mockResolvedValue(MOCK_GRAPH);
    vi.spyOn(apiClient, 'getGitCommitDetail').mockResolvedValue(MOCK_DETAIL);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    container.remove();
  });

  it('keeps the commit detail drawer open when gitRevision increments, and resets when repoRoot changes', async () => {
    const root = createRoot(container);

    await act(async () => {
      root.render(<GitGraphSection workspace="C:\\seed" repoRoot="C:\\seed" revision={1} />);
    });

    const commitRow = Array.from(container.querySelectorAll('div')).find((el) =>
      el.getAttribute('title')?.includes('abcdef1'),
    );
    expect(commitRow).toBeTruthy();

    await act(async () => {
      commitRow!.click();
    });

    expect(container.textContent).toContain('验证后台 gitRevision 刷新时详情抽屉不会消失');
    expect(container.textContent).toContain('src/app.ts');

    // Simulate background git:changed WS push bumping revision
    await act(async () => {
      root.render(<GitGraphSection workspace="C:\\seed" repoRoot="C:\\seed" revision={2} />);
    });

    expect(container.textContent).toContain('验证后台 gitRevision 刷新时详情抽屉不会消失');
    expect(container.textContent).toContain('src/app.ts');

    // Switching repoRoot should cleanly reset selection
    await act(async () => {
      root.render(<GitGraphSection workspace="C:\\seed" repoRoot="C:\\other-repo" revision={2} />);
    });

    expect(container.textContent).not.toContain('验证后台 gitRevision 刷新时详情抽屉不会消失');

    await act(async () => {
      root.unmount();
    });
  });
});
