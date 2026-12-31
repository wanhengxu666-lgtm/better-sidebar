import { describe, expect, it } from 'vitest';
import type { PaneLeaf, PaneSplit } from '../../src/shared/types.js';
import {
  createInitialRootPane,
  findPaneLeaf,
  pruneEmptyPanes,
  updateSplitRatio,
} from '../../src/client/store/workbench-store.js';

describe('pane-tree layout helpers', () => {
  it('finds leaves and clamps split ratios safely', () => {
    const left: PaneLeaf = {
      type: 'leaf',
      id: 'p1',
      tabs: [{ id: 't1', kind: 'file', title: 'a.ts', path: 'a.ts' }],
      activeTabId: 't1',
    };
    const right: PaneLeaf = {
      type: 'leaf',
      id: 'p2',
      tabs: [{ id: 't2', kind: 'git', title: 'Git' }],
      activeTabId: 't2',
    };
    const split: PaneSplit = {
      type: 'split',
      id: 's1',
      direction: 'horizontal',
      ratio: 0.5,
      first: left,
      second: right,
    };

    expect(findPaneLeaf(split, 'p2')?.id).toBe('p2');
    const resizedHigh = updateSplitRatio(split, 's1', 0.99) as PaneSplit;
    expect(resizedHigh.ratio).toBe(0.82);
    const resizedLow = updateSplitRatio(split, 's1', 0.01) as PaneSplit;
    expect(resizedLow.ratio).toBe(0.18);
  });

  it('prunes empty leaves and collapses single-child splits cleanly', () => {
    const root = createInitialRootPane();
    expect(root.tabs[0].kind).toBe('start');

    const split: PaneSplit = {
      type: 'split',
      id: 's1',
      direction: 'vertical',
      ratio: 0.5,
      first: { type: 'leaf', id: 'p-empty', tabs: [], activeTabId: null },
      second: {
        type: 'leaf',
        id: 'p-keep',
        tabs: [{ id: 't1', kind: 'search', title: '全局搜索' }],
        activeTabId: 't1',
      },
    };
    const pruned = pruneEmptyPanes(split);
    expect(pruned?.type).toBe('leaf');
    expect(pruned?.id).toBe('p-keep');
  });
});
