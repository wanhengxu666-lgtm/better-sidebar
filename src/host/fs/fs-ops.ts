import { execFile } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { zipSync } from 'fflate';
import type { BetterSidebarSettings } from '../../shared/types.js';
import { toPosixPath } from '../../shared/path-utils.js';
import { PathAccessError, resolveSafePath, sanitizeUploadRelPath } from './path-security.js';

const execFileAsync = promisify(execFile);

const MAX_ZIP_TOTAL_BYTES = 150 * 1024 * 1024; // 150 MiB safety cap
const MAX_ZIP_FILES = 5000;

export function createFsEntry(
  workspaceRoot: string,
  targetPath: string,
  kind: 'file' | 'dir',
  settings: Pick<BetterSidebarSettings, 'allowOutsideWorkspace' | 'allowedExtraDirs'>,
): { path: string; absPath: string } {
  const resolved = resolveSafePath(workspaceRoot, targetPath, settings);
  if (existsSync(resolved.absPath)) {
    throw new Error(`目标已存在：${resolved.relPath}`);
  }
  if (kind === 'dir') {
    mkdirSync(resolved.absPath, { recursive: true });
  } else {
    mkdirSync(dirname(resolved.absPath), { recursive: true });
    writeFileSync(resolved.absPath, '', 'utf-8');
  }
  return { path: resolved.relPath, absPath: resolved.absPath };
}

export function renameFsEntry(
  workspaceRoot: string,
  fromPath: string,
  toPath: string,
  settings: Pick<BetterSidebarSettings, 'allowOutsideWorkspace' | 'allowedExtraDirs'>,
): { from: string; to: string; absPath: string } {
  const src = resolveSafePath(workspaceRoot, fromPath, settings);
  const dst = resolveSafePath(workspaceRoot, toPath, settings);
  if (!existsSync(src.absPath)) {
    throw new Error(`源路径不存在：${src.relPath}`);
  }
  if (existsSync(dst.absPath)) {
    throw new Error(`目标路径已存在：${dst.relPath}`);
  }
  mkdirSync(dirname(dst.absPath), { recursive: true });
  renameSync(src.absPath, dst.absPath);
  return { from: src.relPath, to: dst.relPath, absPath: dst.absPath };
}

/**
 * Safely deletes a file or folder.
 * On Windows, moves to the Recycle Bin by default via VisualBasic FileIO (no shell quoting risk: path is passed in env).
 */
export async function deleteFsEntry(
  workspaceRoot: string,
  targetPath: string,
  settings: Pick<BetterSidebarSettings, 'allowOutsideWorkspace' | 'allowedExtraDirs'>,
  options: { permanent?: boolean } = {},
): Promise<{ path: string; recycled: boolean }> {
  const target = resolveSafePath(workspaceRoot, targetPath, settings);
  if (target.absPath.toLowerCase() === target.workspaceRoot.toLowerCase()) {
    throw new PathAccessError('禁止删除工作区根目录本身', 403);
  }
  if (!existsSync(target.absPath)) {
    throw new Error(`目标不存在：${target.relPath}`);
  }

  const st = statSync(target.absPath);
  if (process.platform === 'win32' && !options.permanent) {
    const psScript = [
      'Add-Type -AssemblyName Microsoft.VisualBasic',
      '$p = $env:BSB_DELETE_TARGET',
      'if (Test-Path -LiteralPath $p -PathType Container) {',
      '  [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($p, "OnlyErrorDialogs", "SendToRecycleBin")',
      '} else {',
      '  [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($p, "OnlyErrorDialogs", "SendToRecycleBin")',
      '}',
    ].join('; ');

    await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], {
      env: { ...process.env, BSB_DELETE_TARGET: target.absPath },
      windowsHide: true,
      timeout: 15_000,
    });
    return { path: target.relPath, recycled: true };
  }

  rmSync(target.absPath, { recursive: st.isDirectory(), force: false });
  return { path: target.relPath, recycled: false };
}

export interface UploadedFilePayload {
  relPath: string;
  contentBase64: string;
}

export function saveUploadedFiles(
  workspaceRoot: string,
  targetDir: string,
  files: readonly UploadedFilePayload[],
  settings: Pick<BetterSidebarSettings, 'allowOutsideWorkspace' | 'allowedExtraDirs'>,
): { uploaded: string[]; count: number } {
  const base = resolveSafePath(workspaceRoot, targetDir || '.', settings);
  mkdirSync(base.absPath, { recursive: true });

  const uploaded: string[] = [];
  for (const item of files) {
    const safeRel = sanitizeUploadRelPath(item.relPath);
    const destCandidate = resolve(base.absPath, safeRel);
    const resolvedDest = resolveSafePath(workspaceRoot, destCandidate, settings);
    mkdirSync(dirname(resolvedDest.absPath), { recursive: true });
    const buf = Buffer.from(item.contentBase64, 'base64');
    writeFileSync(resolvedDest.absPath, buf);
    uploaded.push(resolvedDest.relPath);
  }
  return { uploaded, count: uploaded.length };
}

export function buildZipArchive(
  workspaceRoot: string,
  paths: readonly string[],
  settings: Pick<BetterSidebarSettings, 'allowOutsideWorkspace' | 'allowedExtraDirs'>,
): { buffer: Buffer; filename: string; fileCount: number } {
  if (paths.length === 0) {
    throw new Error('请选择至少一个文件或目录打包下载');
  }

  const entries: Record<string, Uint8Array> = {};
  let totalBytes = 0;
  let fileCount = 0;

  const collect = (absPath: string, zipRelPath: string) => {
    const st = statSync(absPath);
    if (st.isDirectory()) {
      const children = readdirSync(absPath);
      if (children.length === 0) {
        entries[`${toPosixPath(zipRelPath)}/`] = new Uint8Array(0);
      }
      for (const child of children) {
        collect(join(absPath, child), `${zipRelPath}/${child}`);
      }
      return;
    }
    if (!st.isFile()) return;
    fileCount += 1;
    if (fileCount > MAX_ZIP_FILES) {
      throw new Error(`打包文件数超过上限（${MAX_ZIP_FILES}）`);
    }
    totalBytes += st.size;
    if (totalBytes > MAX_ZIP_TOTAL_BYTES) {
      throw new Error('打包总大小超过 150 MiB 安全上限');
    }
    entries[toPosixPath(zipRelPath)] = readFileSync(absPath);
  };

  for (const input of paths) {
    const resolved = resolveSafePath(workspaceRoot, input, settings);
    if (!existsSync(resolved.absPath)) continue;
    const entryRootName = resolved.relPath || basename(resolved.absPath) || 'workspace';
    collect(resolved.absPath, entryRootName);
  }

  const zipped = zipSync(entries, { level: 6 });
  const filename =
    paths.length === 1
      ? `${basename(resolveSafePath(workspaceRoot, paths[0], settings).absPath)}.zip`
      : `${basename(workspaceRoot) || 'files'}-bundle.zip`;

  return {
    buffer: Buffer.from(zipped.buffer, zipped.byteOffset, zipped.byteLength),
    filename,
    fileCount,
  };
}
