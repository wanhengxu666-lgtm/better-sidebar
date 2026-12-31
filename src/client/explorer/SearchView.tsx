import { useState } from 'react';
import { FileText, Search } from 'lucide-react';
import type { SearchTextMatch, SearchTextResponse } from '../../shared/types.js';
import { apiClient } from '../core/api-client.js';
import { useWorkbenchStore } from '../store/workbench-store.js';
import styles from './explorer.module.css';

export function SearchView() {
  const workspace = useWorkbenchStore((s) => s.workspace);
  const openFile = useWorkbenchStore((s) => s.openFile);
  const pushToast = useWorkbenchStore((s) => s.pushToast);

  const [query, setQuery] = useState('');
  const [isRegex, setIsRegex] = useState(false);
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [includeIgnored, setIncludeIgnored] = useState(false);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<SearchTextResponse | null>(null);

  const runSearch = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!workspace || !query.trim()) return;
    setLoading(true);
    try {
      const res = await apiClient.searchText({
        workspace,
        q: query.trim(),
        regex: isRegex,
        caseSensitive,
        includeIgnored,
        limit: 300,
      });
      setResult(res);
    } catch (err: unknown) {
      pushToast(`搜索失败：${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      setLoading(false);
    }
  };

  // Group matches by file path
  const grouped = new Map<string, SearchTextMatch[]>();
  for (const m of result?.matches ?? []) {
    const arr = grouped.get(m.path) ?? [];
    arr.push(m);
    grouped.set(m.path, arr);
  }

  const renderPreview = (m: SearchTextMatch) => {
    if (!m.matchText) return m.preview;
    const idx = caseSensitive
      ? m.preview.indexOf(m.matchText)
      : m.preview.toLowerCase().indexOf(m.matchText.toLowerCase());
    if (idx < 0) return m.preview;
    return (
      <>
        {m.preview.slice(0, idx)}
        <span className={styles.searchHighlight}>
          {m.preview.slice(idx, idx + m.matchText.length)}
        </span>
        {m.preview.slice(idx + m.matchText.length)}
      </>
    );
  };

  return (
    <div className={styles.searchRoot}>
      <form className={styles.searchHeader} onSubmit={(e) => void runSearch(e)}>
        <div className={styles.searchRow}>
          <input
            autoFocus
            aria-label="全局搜索关键词"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="在工作区中全局搜索代码与文本…"
            style={{ flex: 1, height: 28, padding: '0 8px' }}
          />
          <button type="submit" aria-label="执行搜索" className="bsb-btn bsb-btn-primary" disabled={loading}>
            <Search size={13} />
            {loading ? '搜索中…' : '搜索'}
          </button>
        </div>

        <div className={styles.searchRow} style={{ fontSize: 12, justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', gap: 12 }}>
            <label>
              <input
                type="checkbox"
                checked={caseSensitive}
                onChange={(e) => setCaseSensitive(e.target.checked)}
              />{' '}
              区分大小写 (Aa)
            </label>
            <label>
              <input
                type="checkbox"
                checked={isRegex}
                onChange={(e) => setIsRegex(e.target.checked)}
              />{' '}
              正则 (.*)
            </label>
            <label>
              <input
                type="checkbox"
                checked={includeIgnored}
                onChange={(e) => setIncludeIgnored(e.target.checked)}
              />{' '}
              包含隐藏/忽略文件
            </label>
          </div>
          {result && (
            <span style={{ color: 'var(--bsb-fg-muted)', fontSize: 11 }}>
              引擎：{result.engine} · {grouped.size} 个文件 / {result.matches.length} 处匹配
              {result.truncated ? '（已达上限）' : ''}
            </span>
          )}
        </div>
      </form>

      <div className={styles.searchResults}>
        {!result ? (
          <div style={{ padding: 20, textAlign: 'center', color: 'var(--bsb-fg-muted)' }}>
            输入关键词并按回车开始搜索（Git 仓库优先走 git grep，非 Git 目录走 Node 异步流式搜索）
          </div>
        ) : result.matches.length === 0 ? (
          <div style={{ padding: 20, textAlign: 'center', color: 'var(--bsb-fg-muted)' }}>
            未找到匹配结果
          </div>
        ) : (
          [...grouped.entries()].map(([filePath, list]) => (
            <div key={filePath} className={styles.searchFileGroup}>
              <div className={styles.searchFileHeader} onClick={() => openFile(filePath)}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                  <FileText size={13} color="var(--bsb-primary)" />
                  <span className="bsb-truncate">{filePath}</span>
                </span>
                <span className="bsb-badge">{list.length}</span>
              </div>
              {list.map((m, idx) => (
                <button
                  key={`${m.line}-${m.column}-${idx}`}
                  className={styles.searchMatchRow}
                  onClick={() => openFile(filePath, { line: m.line })}
                >
                  <span className={styles.searchLineNum}>{m.line}</span>
                  <span className="bsb-truncate">{renderPreview(m)}</span>
                </button>
              ))}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
