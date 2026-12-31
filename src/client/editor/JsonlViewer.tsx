import { lazy, Suspense, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { SelectionRangeInfo } from './CodeMirrorEditor.js';
import styles from './editor.module.css';

const CodeMirrorEditor = lazy(() => import('./CodeMirrorEditor.js'));

interface JsonlViewerProps {
  filePath: string;
  value: string;
  theme: 'dark' | 'light';
  jumpToLine?: number;
  gitChangedLines?: { added: number[]; modified: number[]; deleted: number[] };
  onChange: (next: string) => void;
  onSave: () => void;
  onSelectionChange: (sel: SelectionRangeInfo | null) => void;
}

interface ParsedRow {
  lineNumber: number;
  ok: boolean;
  raw: string;
  summary: string;
  pretty: string;
}

export function JsonlViewer({
  filePath,
  value,
  theme,
  jumpToLine,
  gitChangedLines,
  onChange,
  onSave,
  onSelectionChange,
}: JsonlViewerProps) {
  const [mode, setMode] = useState<'cards' | 'source'>('cards');
  const [filter, setFilter] = useState('');
  const [expanded, setExpanded] = useState<Set<number>>(new Set([1, 2, 3]));

  const rows = useMemo<ParsedRow[]>(() => {
    const lines = value.split('\n');
    const out: ParsedRow[] = [];
    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i].trim();
      if (!raw) continue;
      try {
        const obj = JSON.parse(raw) as unknown;
        const summary =
          obj && typeof obj === 'object' && !Array.isArray(obj)
            ? Object.entries(obj as Record<string, unknown>)
                .slice(0, 4)
                .map(([k, v]) => `${k}: ${typeof v === 'string' ? v.slice(0, 32) : typeof v}`)
                .join(' · ')
            : raw.slice(0, 100);
        out.push({
          lineNumber: i + 1,
          ok: true,
          raw,
          summary,
          pretty: JSON.stringify(obj, null, 2),
        });
      } catch {
        out.push({
          lineNumber: i + 1,
          ok: false,
          raw,
          summary: raw.slice(0, 90),
          pretty: raw,
        });
      }
    }
    return out;
  }, [value]);

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) => r.raw.toLowerCase().includes(q));
  }, [rows, filter]);

  const toggle = (ln: number) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(ln)) next.delete(ln);
      else next.add(ln);
      return next;
    });
  };

  return (
    <div className={styles.jsonlRoot}>
      <div className={styles.jsonlBar}>
        <div className={styles.modeGroup}>
          <button
            className={`${styles.modeBtn} ${mode === 'cards' ? styles.modeBtnActive : ''}`}
            onClick={() => setMode('cards')}
          >
            结构化卡片 ({rows.length})
          </button>
          <button
            className={`${styles.modeBtn} ${mode === 'source' ? styles.modeBtnActive : ''}`}
            onClick={() => setMode('source')}
          >
            源码编辑
          </button>
        </div>

        {mode === 'cards' && (
          <>
            <input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="过滤 JSONL 行内容…"
              style={{ flex: 1, height: 24, padding: '0 8px', fontSize: 12 }}
            />
            <button
              className="bsb-btn"
              onClick={() => setExpanded(new Set(filtered.slice(0, 200).map((r) => r.lineNumber)))}
            >
              全部展开
            </button>
            <button className="bsb-btn" onClick={() => setExpanded(new Set())}>
              全部折叠
            </button>
          </>
        )}
      </div>

      {mode === 'source' ? (
        <Suspense fallback={<div style={{ padding: 14 }}>加载编辑器…</div>}>
          <CodeMirrorEditor
            filePath={filePath}
            value={value}
            theme={theme}
            jumpToLine={jumpToLine}
            gitChangedLines={gitChangedLines}
            onChange={onChange}
            onSave={onSave}
            onSelectionChange={onSelectionChange}
          />
        </Suspense>
      ) : (
        <div className={styles.jsonlList}>
          {filtered.slice(0, 500).map((row) => {
            const open = expanded.has(row.lineNumber);
            return (
              <div key={row.lineNumber} className={styles.jsonlCard}>
                <div className={styles.jsonlCardHead} onClick={() => toggle(row.lineNumber)}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                    {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                    <span className="bsb-badge">#{row.lineNumber}</span>
                    {!row.ok && (
                      <span className="bsb-badge" style={{ color: 'var(--bsb-error)' }}>
                        非 JSON
                      </span>
                    )}
                    <span className="bsb-truncate bsb-mono" style={{ fontSize: 11, color: 'var(--bsb-fg-muted)' }}>
                      {row.summary}
                    </span>
                  </span>
                </div>
                {open && <pre className={styles.jsonlCardBody}>{row.pretty}</pre>}
              </div>
            );
          })}
          {filtered.length > 500 && (
            <div style={{ textAlign: 'center', fontSize: 12, color: 'var(--bsb-fg-muted)', padding: 8 }}>
              仅展示前 500 条记录，请使用上方搜索框缩小范围
            </div>
          )}
        </div>
      )}
    </div>
  );
}
