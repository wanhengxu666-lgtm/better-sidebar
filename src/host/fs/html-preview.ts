import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, resolve } from 'node:path';
import type { BetterSidebarSettings } from '../../shared/types.js';
import { getMimeTypeForExt } from './mime.js';
import { resolveSafePath } from './path-security.js';

interface PreviewRegistration {
  id: string;
  workspaceRoot: string;
  htmlAbsPath: string;
  baseDir: string;
  createdAt: number;
}

export class HtmlPreviewRegistry {
  private entries = new Map<string, PreviewRegistration>();

  register(
    workspaceRoot: string,
    filePath: string,
    settings: Pick<BetterSidebarSettings, 'allowOutsideWorkspace' | 'allowedExtraDirs'>,
  ): { previewId: string; entryUrl: string } {
    const resolved = resolveSafePath(workspaceRoot, filePath, settings);
    if (!existsSync(resolved.absPath)) {
      throw new Error(`HTML 文件不存在：${resolved.relPath}`);
    }

    // Prune oldest if > 64 previews registered
    if (this.entries.size >= 64) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey) this.entries.delete(oldestKey);
    }

    const id = randomBytes(12).toString('hex');
    const baseDir = dirname(resolved.absPath);
    const filename = resolved.absPath.slice(baseDir.length).replace(/^[/\\]+/, '');
    this.entries.set(id, {
      id,
      workspaceRoot: resolved.workspaceRoot,
      htmlAbsPath: resolved.absPath,
      baseDir,
      createdAt: Date.now(),
    });

    return {
      previewId: id,
      entryUrl: `/api/preview/html/${id}/${encodeURIComponent(filename)}`,
    };
  }

  resolveAsset(
    previewId: string,
    subPath: string,
    settings: Pick<BetterSidebarSettings, 'allowOutsideWorkspace' | 'allowedExtraDirs'>,
  ): { contentType: string; body: Buffer } | null {
    const reg = this.entries.get(previewId);
    if (!reg) return null;

    const decoded = decodeURIComponent(subPath.replace(/^\/+/, ''));
    const candidate = decoded ? resolve(reg.baseDir, decoded) : reg.htmlAbsPath;
    const safe = resolveSafePath(reg.workspaceRoot, candidate, settings);
    if (!existsSync(safe.absPath)) return null;
    const st = statSync(safe.absPath);
    if (!st.isFile() || st.size > 20 * 1024 * 1024) return null;

    const ext = extname(safe.absPath).toLowerCase();
    return {
      contentType: getMimeTypeForExt(ext),
      body: readFileSync(safe.absPath),
    };
  }
}
