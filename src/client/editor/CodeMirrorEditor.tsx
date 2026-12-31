import { useEffect, useRef } from 'react';
import { EditorState, RangeSetBuilder, type Extension } from '@codemirror/state';
import {
  EditorView,
  GutterMarker,
  gutter,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import { tags } from '@lezer/highlight';
import { javascript } from '@codemirror/lang-javascript';
import { python } from '@codemirror/lang-python';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';
import { html } from '@codemirror/lang-html';
import { css } from '@codemirror/lang-css';
import { yaml } from '@codemirror/lang-yaml';
import { xml } from '@codemirror/lang-xml';
import { sql } from '@codemirror/lang-sql';
import { rust } from '@codemirror/lang-rust';
import { go } from '@codemirror/lang-go';
import { cpp } from '@codemirror/lang-cpp';
import { java } from '@codemirror/lang-java';
import { php } from '@codemirror/lang-php';
import { vue } from '@codemirror/lang-vue';
import { getExtension } from '../../shared/path-utils.js';
import styles from './editor.module.css';

export interface SelectionRangeInfo {
  text: string;
  lineStart: number;
  lineEnd: number;
}

interface CodeMirrorEditorProps {
  filePath: string;
  value: string;
  theme: 'dark' | 'light';
  fontSize?: number;
  jumpToLine?: number;
  readOnly?: boolean;
  gitChangedLines?: { added: number[]; modified: number[]; deleted: number[] };
  onChange: (next: string) => void;
  onSave?: () => void;
  onSelectionChange?: (sel: SelectionRangeInfo | null) => void;
}

function getLanguageExtension(filePath: string): Extension {
  const ext = getExtension(filePath);
  switch (ext) {
    case '.ts':
      return javascript({ typescript: true });
    case '.tsx':
      return javascript({ typescript: true, jsx: true });
    case '.js':
    case '.mjs':
    case '.cjs':
      return javascript();
    case '.jsx':
      return javascript({ jsx: true });
    case '.py':
      return python();
    case '.json':
    case '.jsonl':
    case '.jsonc':
      return json();
    case '.md':
    case '.mdx':
    case '.markdown':
      return markdown();
    case '.html':
    case '.htm':
      return html();
    case '.css':
    case '.scss':
      return css();
    case '.yml':
    case '.yaml':
      return yaml();
    case '.xml':
    case '.svg':
      return xml();
    case '.sql':
      return sql();
    case '.rs':
      return rust();
    case '.go':
      return go();
    case '.c':
    case '.h':
    case '.cpp':
    case '.cc':
    case '.hpp':
      return cpp();
    case '.java':
      return java();
    case '.php':
      return php();
    case '.vue':
      return vue();
    default:
      return [];
  }
}

class GitLineMarker extends GutterMarker {
  private cls: string;
  constructor(cls: string) {
    super();
    this.cls = cls;
  }
  toDOM(): HTMLElement {
    const el = document.createElement('div');
    el.className = this.cls;
    return el;
  }
}

function createGitGutterExtension(
  changed?: { added: number[]; modified: number[]; deleted: number[] },
): Extension {
  if (!changed) return [];
  const addedSet = new Set(changed.added);
  const modSet = new Set(changed.modified);
  const delSet = new Set(changed.deleted);
  if (addedSet.size === 0 && modSet.size === 0 && delSet.size === 0) return [];

  const addMarker = new GitLineMarker('cm-bsb-git-add');
  const modMarker = new GitLineMarker('cm-bsb-git-mod');
  const delMarker = new GitLineMarker('cm-bsb-git-del');

  return gutter({
    class: 'cm-bsb-git-gutter',
    markers(view) {
      const builder = new RangeSetBuilder<GutterMarker>();
      const doc = view.state.doc;
      for (let ln = 1; ln <= doc.lines; ln++) {
        const marker = addedSet.has(ln)
          ? addMarker
          : modSet.has(ln)
            ? modMarker
            : delSet.has(ln)
              ? delMarker
              : null;
        if (marker) {
          builder.add(doc.line(ln).from, doc.line(ln).from, marker);
        }
      }
      return builder.finish();
    },
  });
}

function createSyntaxTheme(isDark: boolean): Extension {
  const style = HighlightStyle.define(
    isDark
      ? [
          { tag: [tags.keyword, tags.operatorKeyword], color: '#c678dd' },
          { tag: [tags.string, tags.special(tags.string)], color: '#98c379' },
          { tag: [tags.number, tags.bool, tags.null], color: '#d19a66' },
          { tag: [tags.comment], color: '#7f848e', fontStyle: 'italic' },
          { tag: [tags.function(tags.variableName), tags.labelName], color: '#61afef' },
          { tag: [tags.typeName, tags.className], color: '#e5c07b' },
          { tag: [tags.propertyName, tags.attributeName], color: '#e06c75' },
          { tag: [tags.heading], color: '#61afef', fontWeight: 'bold' },
        ]
      : [
          { tag: [tags.keyword, tags.operatorKeyword], color: '#7c3aed' },
          { tag: [tags.string, tags.special(tags.string)], color: '#15803d' },
          { tag: [tags.number, tags.bool, tags.null], color: '#b45309' },
          { tag: [tags.comment], color: '#64748b', fontStyle: 'italic' },
          { tag: [tags.function(tags.variableName), tags.labelName], color: '#1d4ed8' },
          { tag: [tags.typeName, tags.className], color: '#0369a1' },
          { tag: [tags.propertyName, tags.attributeName], color: '#be123c' },
          { tag: [tags.heading], color: '#1d4ed8', fontWeight: 'bold' },
        ],
  );

  const baseTheme = EditorView.theme(
    {
      '&': {
        backgroundColor: 'var(--bsb-bg)',
        color: 'var(--bsb-fg)',
      },
      '.cm-gutters': {
        backgroundColor: 'var(--bsb-card)',
        color: 'var(--bsb-fg-muted)',
        borderRight: '1px solid var(--bsb-border)',
      },
      '.cm-activeLine': {
        backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(15,23,42,0.04)',
      },
      '.cm-activeLineGutter': {
        backgroundColor: isDark ? 'rgba(255,255,255,0.07)' : 'rgba(15,23,42,0.07)',
      },
      '.cm-cursor': {
        borderLeftColor: 'var(--bsb-primary)',
      },
      '.cm-selectionBackground, ::selection': {
        backgroundColor: isDark ? 'rgba(59,130,246,0.32)' : 'rgba(37,99,235,0.22)',
      },
    },
    { dark: isDark },
  );

  return [baseTheme, syntaxHighlighting(style)];
}

export default function CodeMirrorEditor({
  filePath,
  value,
  theme,
  fontSize = 13,
  jumpToLine,
  readOnly = false,
  gitChangedLines,
  onChange,
  onSave,
  onSelectionChange,
}: CodeMirrorEditorProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  const onSaveRef = useRef(onSave);
  const onSelectionRef = useRef(onSelectionChange);
  const externalValueRef = useRef(value);

  onChangeRef.current = onChange;
  onSaveRef.current = onSave;
  onSelectionRef.current = onSelectionChange;

  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;

    const extensions: Extension[] = [
      lineNumbers(),
      createGitGutterExtension(gitChangedLines),
      highlightActiveLine(),
      highlightActiveLineGutter(),
      highlightSelectionMatches(),
      history(),
      EditorView.lineWrapping,
      EditorState.readOnly.of(readOnly),
      getLanguageExtension(filePath),
      createSyntaxTheme(theme === 'dark'),
      EditorView.theme({
        '&': { fontSize: `${fontSize}px` },
      }),
      keymap.of([
        {
          key: 'Mod-s',
          run: () => {
            onSaveRef.current?.();
            return true;
          },
        },
        indentWithTab,
        ...defaultKeymap,
        ...historyKeymap,
        ...searchKeymap,
      ]),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) {
          const text = update.state.doc.toString();
          externalValueRef.current = text;
          onChangeRef.current(text);
        }
        if (update.selectionSet && onSelectionRef.current) {
          const sel = update.state.selection.main;
          if (sel.empty) {
            onSelectionRef.current(null);
          } else {
            const doc = update.state.doc;
            onSelectionRef.current({
              text: doc.sliceString(sel.from, sel.to),
              lineStart: doc.lineAt(sel.from).number,
              lineEnd: doc.lineAt(sel.to).number,
            });
          }
        }
      }),
    ];

    const state = EditorState.create({
      doc: value,
      extensions,
    });
    const view = new EditorView({ state, parent: container });
    viewRef.current = view;
    externalValueRef.current = value;

    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // Rebuild view only when file, theme, fontSize, readOnly, or git markers change
  }, [filePath, theme, fontSize, readOnly, gitChangedLines]);

  // Sync external reloads cleanly
  useEffect(() => {
    const view = viewRef.current;
    if (!view || value === externalValueRef.current) return;
    externalValueRef.current = value;
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: value },
    });
  }, [value]);

  // Jump to requested line
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !jumpToLine || jumpToLine < 1) return;
    const clampedLine = Math.min(jumpToLine, view.state.doc.lines);
    const lineObj = view.state.doc.line(clampedLine);
    view.dispatch({
      selection: { anchor: lineObj.from },
      effects: EditorView.scrollIntoView(lineObj.from, { y: 'center' }),
    });
  }, [jumpToLine, filePath]);

  return <div ref={hostRef} className={styles.cmHost} />;
}
