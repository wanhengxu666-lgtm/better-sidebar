import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { FilePageResult } from '../../shared/types.js';
import { apiClient } from '../core/api-client.js';
import styles from './editor.module.css';

interface LargeFileViewerProps {
  workspace: string;
  filePath: string;
  totalSize: number;
}

export function LargeFileViewer({ workspace, filePath, totalSize }: LargeFileViewerProps) {
  const [offset, setOffset] = useState(0);
  const [chunkSize, setChunkSize] = useState(65_536);
  const [page, setPage] = useState<FilePageResult | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!workspace) return;
    let cancelled = false;
    setLoading(true);
    void apiClient
      .readFilePage(workspace, filePath, offset, chunkSize)
      .then((res) => {
        if (!cancelled) setPage(res);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [workspace, filePath, offset, chunkSize]);

  const sizeMb = (totalSize / (1024 * 1024)).toFixed(2);
  const progress = totalSize > 0 ? Math.min(100, Math.round(((offset + (page?.length ?? 0)) / totalSize) * 100)) : 100;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <div className={styles.jsonlBar} style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <span style={{ fontSize: 12, color: 'var(--bsb-fg-muted)' }}>
          大文件只读分页预览（总计 {sizeMb} MiB · 当前偏移 {offset.toLocaleString()} B · 约第 {page?.startLine ?? 1} 行 · {progress}%）
        </span>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <select
            value={chunkSize}
            onChange={(e) => {
              setChunkSize(Number(e.target.value));
              setOffset(0);
            }}
            style={{ height: 24, fontSize: 11 }}
          >
            <option value={32768}>32 KiB / 页</option>
            <option value={65536}>64 KiB / 页</option>
            <option value={131072}>128 KiB / 页</option>
            <option value={262144}>256 KiB / 页</option>
          </select>
          <button className="bsb-btn" disabled={offset === 0 || loading} onClick={() => setOffset(0)}>
            首页
          </button>
          <button
            className="bsb-btn"
            disabled={page?.prevOffset === null || loading}
            onClick={() => page?.prevOffset !== null && page && setOffset(page.prevOffset)}
          >
            <ChevronLeft size={13} /> 上一页
          </button>
          <button
            className="bsb-btn"
            disabled={!page?.hasMore || loading}
            onClick={() => page?.nextOffset !== null && page && setOffset(page.nextOffset)}
          >
            下一页 <ChevronRight size={13} />
          </button>
        </div>
      </div>

      <pre className={styles.largePre}>{loading ? '加载分页中…' : page?.content ?? ''}</pre>
    </div>
  );
}
