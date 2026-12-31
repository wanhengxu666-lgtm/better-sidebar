import type { ReactNode } from 'react';
import type {
  BetterSidebarSettings,
  FileReadResult,
  TabItem,
  TabKind,
} from '../../shared/types.js';

export interface SelectionRange {
  text: string;
  lineStart: number;
  lineEnd: number;
}

export interface TabRenderProps {
  paneId: string;
  tab: TabItem;
}

export interface TabPluginDef {
  kind: TabKind;
  id: string;
  title: string;
  description: string;
  toggleable?: boolean;
  render: (props: TabRenderProps) => ReactNode;
}

export interface FileViewerRenderProps {
  workspace: string;
  paneId: string;
  tab: TabItem;
  file: FileReadResult;
  draft: string;
  theme: 'dark' | 'light';
  settings: BetterSidebarSettings | null;
  onChange: (next: string) => void;
  onSave: () => void;
  onSelectionChange: (sel: SelectionRange | null) => void;
  onMarkdownFontSizesChange: (editorSize: number, previewSize: number) => void;
}

export interface FileViewerPluginDef {
  id: string;
  title: string;
  priority: number;
  matches: (file: FileReadResult) => boolean;
  render: (props: FileViewerRenderProps) => ReactNode;
}

/**
 * Single source of truth for all Workbench tabs and file viewers.
 * Every built-in tab/viewer and every future V2/V3 module registers here;
 * no host component may bypass this registry with hardcoded viewer switch chains.
 */
class WorkbenchRegistry {
  private tabs = new Map<TabKind, TabPluginDef>();
  private viewers: FileViewerPluginDef[] = [];

  registerTab(def: TabPluginDef): () => void {
    this.tabs.set(def.kind, def);
    return () => {
      if (this.tabs.get(def.kind) === def) this.tabs.delete(def.kind);
    };
  }

  getTab(kind: TabKind): TabPluginDef | undefined {
    return this.tabs.get(kind);
  }

  listTabs(): TabPluginDef[] {
    return [...this.tabs.values()];
  }

  registerFileViewer(def: FileViewerPluginDef): () => void {
    this.viewers = [...this.viewers.filter((v) => v.id !== def.id), def].sort(
      (a, b) => b.priority - a.priority,
    );
    return () => {
      this.viewers = this.viewers.filter((v) => v.id !== def.id);
    };
  }

  resolveFileViewer(file: FileReadResult): FileViewerPluginDef | undefined {
    return this.viewers.find((v) => v.matches(file));
  }

  listFileViewers(): FileViewerPluginDef[] {
    return [...this.viewers];
  }
}

export const workbenchRegistry = new WorkbenchRegistry();
