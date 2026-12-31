import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { ListTree, Minus, Plus } from 'lucide-react';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import type { MarkdownViewMode } from '../../shared/types.js';
import type { SelectionRangeInfo } from './CodeMirrorEditor.js';
import styles from './editor.module.css';

const CodeMirrorEditor = lazy(() => import('./CodeMirrorEditor.js'));

interface TocHeading {
  id: string;
  level: number;
  text: string;
}

interface MarkdownViewerProps {
  filePath: string;
  value: string;
  theme: 'dark' | 'light';
  defaultMode: MarkdownViewMode;
  editorFontSize: number;
  previewFontSize: number;
  jumpToLine?: number;
  gitChangedLines?: { added: number[]; modified: number[]; deleted: number[] };
  onChange: (next: string) => void;
  onSave: () => void;
  onSelectionChange: (sel: SelectionRangeInfo | null) => void;
  onFontSizesChange: (editorSize: number, previewSize: number) => void;
}

function renderMarkdownWithMath(src: string): { html: string; headings: TocHeading[]; hasMermaid: boolean } {
  const headings: TocHeading[] = [];
  let hasMermaid = false;
  let headingCounter = 0;

  // Protect fenced code blocks before math replacement
  const codeBlocks: string[] = [];
  let text = src.replace(/```([\w-]*)\n([\s\S]*?)```/g, (_m, lang: string, body: string) => {
    if (lang.trim().toLowerCase() === 'mermaid') {
      hasMermaid = true;
      const idx = codeBlocks.length;
      const encoded = encodeURIComponent(body.trim());
      codeBlocks.push(`<div class="bsb-mermaid-box" data-mermaid="${encoded}">渲染 Mermaid 图表中…</div>`);
      return `@@BSB_BLOCK_${idx}@@`;
    }
    const idx = codeBlocks.length;
    codeBlocks.push(_m);
    return `@@BSB_BLOCK_${idx}@@`;
  });

  // Block math $$...$$
  text = text.replace(/\$\$([\s\S]+?)\$\$/g, (_m, expr: string) => {
    try {
      return katex.renderToString(expr.trim(), { displayMode: true, throwOnError: false });
    } catch {
      return _m;
    }
  });

  // Inline math $...$
  text = text.replace(/(?<!\\)\$([^\n$]+?)\$/g, (_m, expr: string) => {
    if (/^\d/.test(expr.trim()) && expr.trim().length <= 8) return _m;
    try {
      return katex.renderToString(expr.trim(), { displayMode: false, throwOnError: false });
    } catch {
      return _m;
    }
  });

  // Restore code blocks
  text = text.replace(/@@BSB_BLOCK_(\d+)@@/g, (_m, idxStr: string) => codeBlocks[Number(idxStr)] ?? '');

  const renderer = new marked.Renderer();
  renderer.heading = ({ text: hText, depth }) => {
    const plain = hText.replace(/<[^>]+>/g, '').trim();
    const id = `bsb-h-${headingCounter++}`;
    headings.push({ id, level: depth, text: plain });
    return `<h${depth} id="${id}">${hText}</h${depth}>`;
  };

  const rawHtml = marked.parse(text, {
    gfm: true,
    breaks: false,
    renderer,
  }) as string;

  const clean = DOMPurify.sanitize(rawHtml, {
    ADD_ATTR: ['data-mermaid', 'id'],
    ADD_TAGS: ['math', 'semantics', 'mrow', 'mi', 'mo', 'mn', 'msup', 'msub', 'mfrac', 'annotation'],
  });

  return { html: clean, headings, hasMermaid };
}

export function MarkdownViewer({
  filePath,
  value,
  theme,
  defaultMode,
  editorFontSize,
  previewFontSize,
  jumpToLine,
  gitChangedLines,
  onChange,
  onSave,
  onSelectionChange,
  onFontSizesChange,
}: MarkdownViewerProps) {
  const [mode, setMode] = useState<MarkdownViewMode>(defaultMode);
  const [tocOpen, setTocOpen] = useState(true);
  const [edSize, setEdSize] = useState(editorFontSize);
  const [pvSize, setPvSize] = useState(previewFontSize);
  const previewRef = useRef<HTMLDivElement>(null);

  const rendered = useMemo(() => renderMarkdownWithMath(value), [value]);

  // Lazy-load Mermaid ONLY when the document actually contains a mermaid block
  useEffect(() => {
    if (mode === 'source' || !rendered.hasMermaid || !previewRef.current) return;
    let cancelled = false;
    const container = previewRef.current;

    void (async () => {
      try {
        const mermaidMod = await import('mermaid');
        const mermaid = mermaidMod.default;
        mermaid.initialize({
          startOnLoad: false,
          theme: theme === 'dark' ? 'dark' : 'default',
          securityLevel: 'strict',
        });
        const boxes = Array.from(container.querySelectorAll<HTMLElement>('[data-mermaid]'));
        for (let i = 0; i < boxes.length; i++) {
          if (cancelled) return;
          const box = boxes[i];
          const code = decodeURIComponent(box.dataset.mermaid ?? '');
          try {
            const id = `bsb-mmd-${Date.now()}-${i}`;
            const { svg } = await mermaid.render(id, code);
            if (!cancelled) box.innerHTML = svg;
          } catch (err: unknown) {
            if (!cancelled) {
              box.textContent = `Mermaid 语法渲染失败：${err instanceof Error ? err.message : String(err)}`;
            }
          }
        }
      } catch {
        // ignore dynamic import errors
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [mode, rendered.html, rendered.hasMermaid, theme]);

  const stepEditor = (delta: number) => {
    const next = Math.max(10, Math.min(32, edSize + delta));
    setEdSize(next);
    onFontSizesChange(next, pvSize);
  };

  const stepPreview = (delta: number) => {
    const next = Math.max(10, Math.min(32, pvSize + delta));
    setPvSize(next);
    onFontSizesChange(edSize, next);
  };

  const jumpToHeading = (id: string) => {
    const el = previewRef.current?.querySelector(`#${CSS.escape(id)}`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '4px 10px',
          borderBottom: '1px solid var(--bsb-border)',
          background: 'var(--bsb-card)',
          gap: 8,
          flexWrap: 'wrap',
        }}
      >
        <div className={styles.modeGroup}>
          {(['source', 'split', 'preview'] as MarkdownViewMode[]).map((m) => (
            <button
              key={m}
              className={`${styles.modeBtn} ${mode === m ? styles.modeBtnActive : ''}`}
              onClick={() => setMode(m)}
            >
              {m === 'source' ? '源码' : m === 'split' ? '实时分屏' : '预览'}
            </button>
          ))}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 11, color: 'var(--bsb-fg-muted)' }}>
          {mode !== 'preview' && (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
              编辑字号
              <button
                className="bsb-icon-btn"
                aria-label="减小编辑字号"
                title="减小编辑字号"
                style={{ width: 18, height: 18 }}
                onClick={() => stepEditor(-1)}
              >
                <Minus size={11} />
              </button>
              <span className="bsb-mono">{edSize}</span>
              <button
                className="bsb-icon-btn"
                aria-label="增大编辑字号"
                title="增大编辑字号"
                style={{ width: 18, height: 18 }}
                onClick={() => stepEditor(1)}
              >
                <Plus size={11} />
              </button>
            </span>
          )}
          {mode !== 'source' && (
            <>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                预览字号
                <button
                  className="bsb-icon-btn"
                  aria-label="减小预览字号"
                  title="减小预览字号"
                  style={{ width: 18, height: 18 }}
                  onClick={() => stepPreview(-1)}
                >
                  <Minus size={11} />
                </button>
                <span className="bsb-mono">{pvSize}</span>
                <button
                  className="bsb-icon-btn"
                  aria-label="增大预览字号"
                  title="增大预览字号"
                  style={{ width: 18, height: 18 }}
                  onClick={() => stepPreview(1)}
                >
                  <Plus size={11} />
                </button>
              </span>
              <button
                className={`bsb-icon-btn ${tocOpen ? 'active' : ''}`}
                title="显隐目录大纲"
                onClick={() => setTocOpen((v) => !v)}
              >
                <ListTree size={13} />
              </button>
            </>
          )}
        </div>
      </div>

      <div className={styles.mdContainer}>
        {mode !== 'preview' && (
          <div className={styles.mdSplitPane}>
            <Suspense fallback={<div style={{ padding: 14 }}>加载编辑器…</div>}>
              <CodeMirrorEditor
                filePath={filePath}
                value={value}
                theme={theme}
                fontSize={edSize}
                jumpToLine={jumpToLine}
                gitChangedLines={gitChangedLines}
                onChange={onChange}
                onSave={onSave}
                onSelectionChange={onSelectionChange}
              />
            </Suspense>
          </div>
        )}

        {mode !== 'source' && (
          <div className={styles.mdPreviewWrap}>
            <div
              ref={previewRef}
              className={styles.mdPreviewScroll}
              style={{ fontSize: `${pvSize}px` }}
              dangerouslySetInnerHTML={{ __html: rendered.html }}
            />
            {tocOpen && rendered.headings.length > 0 && (
              <aside className={styles.mdToc}>
                <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--bsb-fg-muted)', padding: '2px 6px' }}>
                  目录大纲
                </div>
                {rendered.headings.map((h) => (
                  <button
                    key={h.id}
                    className={styles.mdTocItem}
                    style={{ paddingLeft: 6 + (h.level - 1) * 10 }}
                    title={h.text}
                    onClick={() => jumpToHeading(h.id)}
                  >
                    {h.text}
                  </button>
                ))}
              </aside>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
