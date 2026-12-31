import { useRef, useState } from 'react';
import {
  FileCode2,
  FolderTree,
  GitBranch,
  GitCompare,
  Home,
  Search,
  Settings,
  X,
} from 'lucide-react';
import type { PaneLeaf, PaneNode, TabItem } from '../../shared/types.js';
import { workbenchRegistry } from '../core/registry.js';
import { useWorkbenchStore, type DropZone } from '../store/workbench-store.js';
import styles from './shell.module.css';

interface DragTabPayload {
  fromPaneId: string;
  tabId: string;
}

function TabIcon({ kind }: { kind: TabItem['kind'] }) {
  switch (kind) {
    case 'start':
      return <Home size={12} />;
    case 'explorer':
      return <FolderTree size={12} />;
    case 'git':
      return <GitBranch size={12} />;
    case 'diff':
    case 'commit-diff':
      return <GitCompare size={12} />;
    case 'search':
      return <Search size={12} />;
    case 'settings':
      return <Settings size={12} />;
    default:
      return <FileCode2 size={12} />;
  }
}

function computeDropZone(rect: DOMRect, clientX: number, clientY: number): DropZone {
  const rx = (clientX - rect.left) / Math.max(1, rect.width);
  const ry = (clientY - rect.top) / Math.max(1, rect.height);
  if (rx < 0.25) return 'left';
  if (rx > 0.75) return 'right';
  if (ry < 0.25) return 'top';
  if (ry > 0.75) return 'bottom';
  return 'center';
}

function overlayStyleForZone(zone: DropZone): React.CSSProperties {
  switch (zone) {
    case 'left':
      return { top: 4, bottom: 4, left: 4, width: '48%' };
    case 'right':
      return { top: 4, bottom: 4, right: 4, width: '48%' };
    case 'top':
      return { left: 4, right: 4, top: 4, height: '48%' };
    case 'bottom':
      return { left: 4, right: 4, bottom: 4, height: '48%' };
    default:
      return { inset: 4 };
  }
}

function LeafPaneView({ leaf }: { leaf: PaneLeaf }) {
  const activePaneId = useWorkbenchStore((s) => s.activePaneId);
  const setActiveTab = useWorkbenchStore((s) => s.setActiveTab);
  const setActivePane = useWorkbenchStore((s) => s.setActivePane);
  const closeTab = useWorkbenchStore((s) => s.closeTab);
  const moveTab = useWorkbenchStore((s) => s.moveTab);

  const [dropZone, setDropZone] = useState<DropZone | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  const isActivePane = activePaneId === leaf.id;
  const activeTab = leaf.tabs.find((t) => t.id === leaf.activeTabId) ?? leaf.tabs[0] ?? null;

  const parseDrag = (e: React.DragEvent): DragTabPayload | null => {
    const raw = e.dataTransfer.getData('application/x-bsb-tab');
    if (!raw) return null;
    try {
      return JSON.parse(raw) as DragTabPayload;
    } catch {
      return null;
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes('application/x-bsb-tab')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const rect = contentRef.current?.getBoundingClientRect();
    if (!rect) return;
    setDropZone(computeDropZone(rect, e.clientX, e.clientY));
  };

  const handleDrop = (e: React.DragEvent) => {
    const payload = parseDrag(e);
    setDropZone(null);
    if (!payload) return;
    e.preventDefault();
    const rect = contentRef.current?.getBoundingClientRect();
    const zone = rect ? computeDropZone(rect, e.clientX, e.clientY) : 'center';
    moveTab(payload.fromPaneId, payload.tabId, leaf.id, zone);
  };

  const registeredTab = activeTab ? workbenchRegistry.getTab(activeTab.kind) : undefined;

  return (
    <div
      className={`${styles.paneLeaf} ${isActivePane ? styles.paneLeafActive : ''}`}
      onMouseDown={() => {
        if (!isActivePane) setActivePane(leaf.id);
      }}
    >
      <div
        className={styles.tabBar}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('application/x-bsb-tab')) {
            e.preventDefault();
            setDropZone('center');
          }
        }}
        onDragLeave={() => setDropZone(null)}
        onDrop={(e) => {
          const payload = parseDrag(e);
          setDropZone(null);
          if (!payload) return;
          e.preventDefault();
          moveTab(payload.fromPaneId, payload.tabId, leaf.id, 'center');
        }}
      >
        {leaf.tabs.map((tab) => {
          const isCurrent = tab.id === activeTab?.id;
          return (
            <div
              key={tab.id}
              role="tab"
              aria-selected={isCurrent}
              aria-label={tab.title}
              draggable
              className={`${styles.tabItem} ${isCurrent ? styles.tabItemActive : ''}`}
              title={`${tab.path ?? tab.title}（拖动到窗格边缘可分栏，中键或 Alt+W 关闭）`}
              onClick={() => setActiveTab(leaf.id, tab.id)}
              onAuxClick={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                  closeTab(leaf.id, tab.id);
                }
              }}
              onDragStart={(e) => {
                const payload: DragTabPayload = { fromPaneId: leaf.id, tabId: tab.id };
                e.dataTransfer.setData('application/x-bsb-tab', JSON.stringify(payload));
                e.dataTransfer.effectAllowed = 'move';
              }}
              onDragEnd={() => setDropZone(null)}
            >
              <TabIcon kind={tab.kind} />
              <span className="bsb-truncate">{tab.title}</span>
              {tab.dirty && <span className={styles.dirtyDot} title="未保存修改" />}
              <button
                className={styles.tabCloseBtn}
                aria-label={`关闭 ${tab.title}`}
                onClick={(e) => {
                  e.stopPropagation();
                  closeTab(leaf.id, tab.id);
                }}
              >
                <X size={11} />
              </button>
            </div>
          );
        })}
      </div>

      <div
        ref={contentRef}
        className={styles.paneContent}
        onDragOver={handleDragOver}
        onDragLeave={(e) => {
          if (e.currentTarget === e.target) setDropZone(null);
        }}
        onDrop={handleDrop}
      >
        {activeTab && registeredTab ? (
          registeredTab.render({ paneId: leaf.id, tab: activeTab })
        ) : (
          <div style={{ padding: 20, color: 'var(--bsb-fg-muted)' }}>无打开的标签页</div>
        )}

        {dropZone && <div className={styles.dropOverlay} style={overlayStyleForZone(dropZone)} />}
      </div>
    </div>
  );
}

export function PaneContainer({ node }: { node: PaneNode }) {
  const resizeSplit = useWorkbenchStore((s) => s.resizeSplit);
  const containerRef = useRef<HTMLDivElement>(null);

  if (node.type === 'leaf') {
    return <LeafPaneView leaf={node} />;
  }

  const isHorizontal = node.direction === 'horizontal';

  const startResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();

    const onMove = (ev: MouseEvent) => {
      const ratio = isHorizontal
        ? (ev.clientX - rect.left) / Math.max(1, rect.width)
        : (ev.clientY - rect.top) / Math.max(1, rect.height);
      resizeSplit(node.id, ratio);
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  return (
    <div
      ref={containerRef}
      className={`${styles.splitContainer} ${isHorizontal ? styles.splitHorizontal : styles.splitVertical}`}
    >
      <div className={styles.splitChild} style={{ flex: `0 0 ${node.ratio * 100}%` }}>
        <PaneContainer node={node.first} />
      </div>
      <div
        className={isHorizontal ? styles.splitterH : styles.splitterV}
        onMouseDown={startResize}
        title="拖动调整分栏比例"
      />
      <div className={styles.splitChild} style={{ flex: 1 }}>
        <PaneContainer node={node.second} />
      </div>
    </div>
  );
}
