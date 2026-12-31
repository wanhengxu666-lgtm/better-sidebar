import { useEffect, useState } from 'react';
import { FileText, Search } from 'lucide-react';
import type { SearchFileResult } from '../../shared/types.js';
import { apiClient } from '../core/api-client.js';
import { useWorkbenchStore } from '../store/workbench-store.js';
import styles from '../shell/shell.module.css';

export function QuickOpenModal() {
  const visible = useWorkbenchStore((s) => s.quickOpenVisible);
  const setVisible = useWorkbenchStore((s) => s.setQuickOpenVisible);
  const workspace = useWorkbenchStore((s) => s.workspace);
  const openFile = useWorkbenchStore((s) => s.openFile);

  const [query, setQuery] = useState('');
  const [files, setFiles] = useState<SearchFileResult[]>([]);
  const [selectedIdx, setSelectedIdx] = useState(0);

  useEffect(() => {
    if (!visible || !workspace) return;
    setQuery('');
    setSelectedIdx(0);
    let cancelled = false;
    void apiClient.searchFiles(workspace, '', 60).then((res) => {
      if (!cancelled) setFiles(res.files);
    });
    return () => {
      cancelled = true;
    };
  }, [visible, workspace]);

  useEffect(() => {
    if (!visible || !workspace) return;
    const timer = window.setTimeout(() => {
      void apiClient.searchFiles(workspace, query, 60).then((res) => {
        setFiles(res.files);
        setSelectedIdx(0);
      });
    }, 100);
    return () => clearTimeout(timer);
  }, [query, visible, workspace]);

  if (!visible) return null;

  const choose = (item: SearchFileResult | undefined) => {
    if (!item) return;
    openFile(item.path);
    setVisible(false);
  };

  return (
    <div className={styles.modalBackdrop} onClick={() => setVisible(false)}>
      <div
        className={styles.modalCard}
        style={{ width: 520, maxHeight: '72vh' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Search size={15} color="var(--bsb-fg-muted)" />
          <input
            autoFocus
            aria-label="快速打开文件搜索框"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="快速打开工作区文件（输入文件名或路径片段，回车打开）…"
            className={styles.textInput}
            style={{ flex: 1 }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setVisible(false);
              else if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSelectedIdx((i) => Math.min(files.length - 1, i + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSelectedIdx((i) => Math.max(0, i - 1));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                choose(files[selectedIdx]);
              }
            }}
          />
        </div>
        <div style={{ overflowY: 'auto', maxHeight: 340, display: 'flex', flexDirection: 'column', gap: 2 }}>
          {files.length === 0 ? (
            <div style={{ padding: 14, textAlign: 'center', color: 'var(--bsb-fg-muted)', fontSize: 12 }}>
              未找到匹配文件
            </div>
          ) : (
            files.map((item, idx) => (
              <button
                key={item.path}
                className={styles.recentItem}
                style={idx === selectedIdx ? { background: 'var(--bsb-accent)' } : undefined}
                onMouseEnter={() => setSelectedIdx(idx)}
                onClick={() => choose(item)}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                  <FileText size={13} />
                  <strong className="bsb-truncate">{item.name}</strong>
                </span>
                <span className="bsb-truncate" style={{ fontSize: 11, color: 'var(--bsb-fg-muted)' }}>
                  {item.dir || '.'}
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
