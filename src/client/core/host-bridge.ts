import { fileUriToLocalPath, localPathToFileUri } from '../../shared/path-utils.js';

export interface SidecarWindowApi {
  conversationId?: string | null;
  fetch: (url: string, options?: RequestInit) => Promise<Response>;
  getWorkspaceUris: () => Promise<string[]>;
  onWorkspaceChange: (listener: (uris: string[]) => void) => () => void;
  agent: {
    sendMessage: (message: string, convId?: string) => Promise<unknown>;
    startConversation: (message: string, title?: string) => Promise<unknown>;
    getConversationMetadata: (convId: string) => Promise<unknown>;
  };
  ui: {
    toggleAuxPane: (request: { tabType: 'fileView' | 'browserView'; uri: string }) => void;
    toggleConversation: (conversationId: string, options?: Record<string, unknown>) => void;
    closeConversation: () => void;
    addArtifactComment: (payload: {
      id?: string;
      uri: string;
      comment: string;
      selection?: string;
      pageTitle?: string;
      sidecarViewLink?: string;
      fallbackConversationId?: string;
    }) => void;
    replaceArtifactComment: (payload: {
      id: string;
      uri: string;
      comment: string;
      selection?: string;
      pageTitle?: string;
      sidecarViewLink?: string;
    }) => void;
    removeArtifactComment: (id: string) => void;
    onArtifactCommentRemoved: (listener: (id: string) => void) => () => void;
    setTabTitle: (title: string | null) => void;
    openExternal: (url: string) => void;
  };
}

declare global {
  interface Window {
    sidecar?: SidecarWindowApi | null;
    __ANTIGRAVITY_SIDECAR_CONFIG__?: {
      token?: string;
      conversationId?: string;
      remoteHost?: boolean;
    };
  }
}

export function getSidecarApi(): SidecarWindowApi | null {
  return window.sidecar ?? null;
}

export function isInAntigravityHost(): boolean {
  return Boolean(window.sidecar && window.parent && window.parent !== window);
}

export function getSidecarToken(): string | null {
  const injected = window.__ANTIGRAVITY_SIDECAR_CONFIG__?.token;
  if (typeof injected === 'string' && injected) return injected;
  const params = new URLSearchParams(window.location.search);
  return params.get('token');
}

export function getConversationId(): string {
  const api = getSidecarApi();
  if (api?.conversationId) return api.conversationId;
  const injected = window.__ANTIGRAVITY_SIDECAR_CONFIG__?.conversationId;
  if (injected) return injected;
  return new URLSearchParams(window.location.search).get('conversationId') ?? '';
}

export async function getHostWorkspaces(): Promise<string[]> {
  const api = getSidecarApi();
  if (!api) return [];
  try {
    const uris = await api.getWorkspaceUris();
    return uris.map(fileUriToLocalPath).filter(Boolean);
  } catch {
    return [];
  }
}

export function subscribeHostWorkspaces(listener: (paths: string[]) => void): () => void {
  const api = getSidecarApi();
  if (!api) return () => {};
  return api.onWorkspaceChange((uris) => {
    listener(uris.map(fileUriToLocalPath).filter(Boolean));
  });
}

export function setHostTabTitle(title: string | null): void {
  try {
    getSidecarApi()?.ui?.setTabTitle(title);
  } catch {
    // ignore outside host
  }
}

export function openInNativeFileTab(absPath: string): boolean {
  const api = getSidecarApi();
  if (!api?.ui?.toggleAuxPane) return false;
  api.ui.toggleAuxPane({
    tabType: 'fileView',
    uri: localPathToFileUri(absPath),
  });
  return true;
}

export interface AttachConversationPayload {
  relPath: string;
  absPath: string;
  selection?: string;
  lineStart?: number;
  lineEnd?: number;
  note?: string;
}

export async function attachToConversation(
  payload: AttachConversationPayload,
): Promise<{ mode: 'pill' | 'clipboard'; label: string }> {
  const lineSuffix =
    payload.lineStart && payload.lineEnd && payload.lineEnd !== payload.lineStart
      ? `#L${payload.lineStart}-L${payload.lineEnd}`
      : payload.lineStart
        ? `#L${payload.lineStart}`
        : '';
  const displayLabel = `${payload.relPath}${lineSuffix}`;
  const commentText = payload.note
    ? `${payload.note} (${displayLabel})`
    : `请结合文件 ${displayLabel} 的上下文进行参考`;

  const api = getSidecarApi();
  if (api?.ui?.addArtifactComment && isInAntigravityHost()) {
    const id = `bsb-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    api.ui.addArtifactComment({
      id,
      uri: localPathToFileUri(payload.absPath),
      comment: commentText,
      selection: payload.selection?.slice(0, 4000) || displayLabel,
      pageTitle: displayLabel,
      sidecarViewLink: 'sidecar://better-sidebar/workbench/',
      fallbackConversationId: getConversationId() || undefined,
    });
    return { mode: 'pill', label: displayLabel };
  }

  // Standalone fallback: copy clean reference to clipboard
  const clip = payload.selection
    ? `@${displayLabel}\n\`\`\`\n${payload.selection}\n\`\`\``
    : `@${displayLabel}`;
  try {
    await navigator.clipboard.writeText(clip);
  } catch {
    // ignore clipboard restrictions
  }
  return { mode: 'clipboard', label: displayLabel };
}

export async function sendDirectlyToAgent(message: string): Promise<void> {
  const api = getSidecarApi();
  if (!api?.agent?.sendMessage) {
    throw new Error('当前未连接到 Antigravity 对话上下文（例如独立全页或浏览器模式）');
  }
  await api.agent.sendMessage(message, getConversationId() || undefined);
}

function parseColorLuminance(colorStr: string): number | null {
  const trimmed = colorStr.trim().toLowerCase();
  if (!trimmed) return null;

  const hex = trimmed.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    const raw = hex[1];
    const r = parseInt(raw.length === 3 ? raw[0] + raw[0] : raw.slice(0, 2), 16);
    const g = parseInt(raw.length === 3 ? raw[1] + raw[1] : raw.slice(2, 4), 16);
    const b = parseInt(raw.length === 3 ? raw[2] + raw[2] : raw.slice(4, 6), 16);
    return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  }

  const rgb = trimmed.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/);
  if (rgb) {
    const r = Number.parseFloat(rgb[1]);
    const g = Number.parseFloat(rgb[2]);
    const b = Number.parseFloat(rgb[3]);
    return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  }

  return null;
}

export function detectCurrentTheme(): 'dark' | 'light' {
  const bg = getComputedStyle(document.documentElement).getPropertyValue('--background');
  const lum = parseColorLuminance(bg);
  if (lum !== null) {
    return lum >= 0.52 ? 'light' : 'dark';
  }
  if (window.matchMedia?.('(prefers-color-scheme: light)').matches) {
    return 'light';
  }
  return 'dark';
}

export function initThemeObserver(onTheme: (theme: 'dark' | 'light') => void): () => void {
  const sync = () => {
    const theme = detectCurrentTheme();
    document.documentElement.dataset.theme = theme;
    onTheme(theme);
  };
  sync();

  const observer = new MutationObserver(() => sync());
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['style'],
  });

  const media = window.matchMedia?.('(prefers-color-scheme: dark)');
  const onMedia = () => sync();
  media?.addEventListener?.('change', onMedia);

  return () => {
    observer.disconnect();
    media?.removeEventListener?.('change', onMedia);
  };
}
