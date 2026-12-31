import { createHash } from 'node:crypto';
import { openSync, readSync, closeSync, readFileSync, statSync } from 'node:fs';
import { basename } from 'node:path';
import type { FilePageResult, FileReadResult, FileWriteResult } from '../../shared/types.js';
import { inferViewerHint } from '../../shared/path-utils.js';
import { atomicWriteFileSync } from '../config.js';

export class FileConflictError extends Error {
  readonly statusCode = 409;
  readonly currentHash: string;
  readonly currentMtimeMs: number;
  constructor(currentHash: string, currentMtimeMs: number) {
    super('文件已在外部被修改，为避免覆盖已拦截保存，请先刷新再合并修改');
    this.name = 'FileConflictError';
    this.currentHash = currentHash;
    this.currentMtimeMs = currentMtimeMs;
  }
}

export function isBufferBinary(buf: Buffer): boolean {
  const sampleLen = Math.min(buf.length, 8192);
  let suspicious = 0;
  for (let i = 0; i < sampleLen; i++) {
    const byte = buf[i];
    if (byte === 0) return true;
    if (byte < 7 || (byte > 14 && byte < 32)) {
      suspicious++;
    }
  }
  return sampleLen > 0 && suspicious / sampleLen > 0.3;
}

export function detectBomAndEol(buf: Buffer): {
  hasBom: boolean;
  eol: '\r\n' | '\n';
  text: string;
} {
  const hasBom = buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf;
  const rawText = (hasBom ? buf.subarray(3) : buf).toString('utf-8');
  const crlfCount = (rawText.match(/\r\n/g) ?? []).length;
  const lfCount = (rawText.match(/(?<!\r)\n/g) ?? []).length;
  const eol: '\r\n' | '\n' = crlfCount > lfCount ? '\r\n' : '\n';
  return {
    hasBom,
    eol,
    text: rawText.replace(/\r\n/g, '\n'),
  };
}

export function computeBufferHash(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

export function readFileDetailed(
  absPath: string,
  relPath: string,
  largeFileThresholdBytes: number,
): FileReadResult {
  const st = statSync(absPath);
  if (!st.isFile()) {
    throw new Error('目标不是普通文件');
  }
  const name = basename(absPath);

  if (st.size > largeFileThresholdBytes) {
    // Sample first 8 KiB to classify binary vs large text
    const fd = openSync(absPath, 'r');
    const sample = Buffer.alloc(Math.min(st.size, 8192));
    try {
      readSync(fd, sample, 0, sample.length, 0);
    } finally {
      closeSync(fd);
    }
    const isBinary = isBufferBinary(sample);
    return {
      path: relPath,
      absPath,
      name,
      size: st.size,
      mtimeMs: st.mtimeMs,
      hash: `large:${st.size}:${Math.trunc(st.mtimeMs)}`,
      eol: '\n',
      hasBom: false,
      isBinary,
      tooLarge: true,
      viewerHint: inferViewerHint(relPath, isBinary),
    };
  }

  const buf = readFileSync(absPath);
  const hash = computeBufferHash(buf);
  const isBinary = isBufferBinary(buf);
  const viewerHint = inferViewerHint(relPath, isBinary);

  if (isBinary) {
    return {
      path: relPath,
      absPath,
      name,
      size: st.size,
      mtimeMs: st.mtimeMs,
      hash,
      eol: '\n',
      hasBom: false,
      isBinary: true,
      tooLarge: false,
      viewerHint,
    };
  }

  const { hasBom, eol, text } = detectBomAndEol(buf);
  const totalLines = text === '' ? 0 : text.split('\n').length;

  return {
    path: relPath,
    absPath,
    name,
    size: st.size,
    mtimeMs: st.mtimeMs,
    hash,
    eol,
    hasBom,
    isBinary: false,
    tooLarge: false,
    viewerHint,
    totalLines,
    content: text,
  };
}

export function readLargeFilePage(
  absPath: string,
  relPath: string,
  offset = 0,
  chunkSize = 65_536,
): FilePageResult {
  const st = statSync(absPath);
  const safeOffset = Math.max(0, Math.min(offset, st.size));
  const safeChunk = Math.max(4096, Math.min(chunkSize, 512_000));
  const readLen = Math.max(0, Math.min(safeChunk, st.size - safeOffset));

  const buf = Buffer.alloc(readLen);
  const fd = openSync(absPath, 'r');
  try {
    if (readLen > 0) {
      readSync(fd, buf, 0, readLen, safeOffset);
    }
  } finally {
    closeSync(fd);
  }

  // Approximate line number when offset === 0; exact count for small offsets (< 2 MiB)
  let startLine = 1;
  if (safeOffset > 0 && safeOffset <= 2 * 1024 * 1024) {
    const prefix = Buffer.alloc(safeOffset);
    const fd2 = openSync(absPath, 'r');
    try {
      readSync(fd2, prefix, 0, safeOffset, 0);
    } finally {
      closeSync(fd2);
    }
    for (let i = 0; i < prefix.length; i++) {
      if (prefix[i] === 0x0a) startLine++;
    }
  }

  const nextOffset = safeOffset + readLen < st.size ? safeOffset + readLen : null;
  const prevOffset = safeOffset > 0 ? Math.max(0, safeOffset - safeChunk) : null;

  return {
    path: relPath,
    size: st.size,
    mtimeMs: st.mtimeMs,
    offset: safeOffset,
    length: readLen,
    nextOffset,
    prevOffset,
    hasMore: nextOffset !== null,
    startLine,
    content: buf.toString('utf-8'),
  };
}

export function writeFilePreservingFormat(
  absPath: string,
  relPath: string,
  content: string,
  options: {
    expectedHash?: string;
    force?: boolean;
    preferredEol?: '\r\n' | '\n';
    preferredBom?: boolean;
  } = {},
): FileWriteResult {
  let eol: '\r\n' | '\n' = options.preferredEol ?? '\n';
  let hasBom = options.preferredBom ?? false;

  try {
    const existingBuf = readFileSync(absPath);
    const currentHash = computeBufferHash(existingBuf);
    const st = statSync(absPath);
    if (options.expectedHash && !options.force && options.expectedHash !== currentHash) {
      throw new FileConflictError(currentHash, st.mtimeMs);
    }
    const detected = detectBomAndEol(existingBuf);
    eol = options.preferredEol ?? detected.eol;
    hasBom = options.preferredBom ?? detected.hasBom;
  } catch (err) {
    if (err instanceof FileConflictError) throw err;
    // File may not exist yet — proceed with defaults
  }

  const normalizedLf = content.replace(/\r\n/g, '\n');
  const encodedText = eol === '\r\n' ? normalizedLf.replace(/\n/g, '\r\n') : normalizedLf;
  const bodyBuf = Buffer.from(encodedText, 'utf-8');
  const finalBuf = hasBom
    ? Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), bodyBuf])
    : bodyBuf;

  atomicWriteFileSync(absPath, finalBuf);
  const st = statSync(absPath);
  return {
    ok: true,
    path: relPath,
    size: st.size,
    mtimeMs: st.mtimeMs,
    hash: computeBufferHash(finalBuf),
  };
}
