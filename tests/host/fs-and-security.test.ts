import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { unzipSync } from 'fflate';
import {
  buildZipArchive,
  createFsEntry,
  renameFsEntry,
  saveUploadedFiles,
} from '../../src/host/fs/fs-ops.js';
import {
  FileConflictError,
  readFileDetailed,
  readLargeFilePage,
  writeFilePreservingFormat,
} from '../../src/host/fs/fs-read-write.js';
import { searchWorkspaceFiles, searchWorkspaceText } from '../../src/host/fs/fs-search.js';
import {
  PathAccessError,
  resolveSafePath,
  sanitizeUploadRelPath,
} from '../../src/host/fs/path-security.js';

describe('host fs & path security', () => {
  let root: string;
  let outsideDir: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'bsb-ws-'));
    outsideDir = mkdtempSync(join(tmpdir(), 'bsb-out-'));
    mkdirSync(join(root, 'src'), { recursive: true });
    mkdirSync(join(root, 'node_modules', 'pkg'), { recursive: true });
    writeFileSync(join(root, 'src', 'hello.ts'), 'export const msg = "Hello Better Sidebar";\r\n');
    writeFileSync(join(root, 'node_modules', 'pkg', 'index.js'), 'const hidden = "Hello";\n');
    writeFileSync(join(outsideDir, 'secret.txt'), 'outside');
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
    rmSync(outsideDir, { recursive: true, force: true });
  });

  it('enforces workspace containment and honors allowlist / unlock settings', () => {
    const locked = { allowOutsideWorkspace: false, allowedExtraDirs: [] };
    expect(() => resolveSafePath(root, '../outside.txt', locked)).toThrow(PathAccessError);
    expect(() => resolveSafePath(root, join(outsideDir, 'secret.txt'), locked)).toThrow(
      PathAccessError,
    );

    const safeInside = resolveSafePath(root, 'src/hello.ts', locked);
    expect(safeInside.relPath).toBe('src/hello.ts');

    const withAllowlist = { allowOutsideWorkspace: false, allowedExtraDirs: [outsideDir] };
    expect(resolveSafePath(root, join(outsideDir, 'secret.txt'), withAllowlist).absPath).toContain(
      'secret.txt',
    );

    const unlocked = { allowOutsideWorkspace: true, allowedExtraDirs: [] };
    expect(resolveSafePath(root, join(outsideDir, 'secret.txt'), unlocked).absPath).toContain(
      'secret.txt',
    );
  });

  it('sanitizes upload relative paths against traversal', () => {
    expect(sanitizeUploadRelPath('docs/sub/a.md')).toBe('docs/sub/a.md');
    expect(() => sanitizeUploadRelPath('../evil.txt')).toThrow(PathAccessError);
    expect(() => sanitizeUploadRelPath('a/bad:name.txt')).toThrow(PathAccessError);
  });

  it('preserves UTF-8 BOM and CRLF while catching external modification conflicts', () => {
    const bomPath = join(root, 'src', 'bom-crlf.txt');
    const bomBuf = Buffer.concat([
      Buffer.from([0xef, 0xbb, 0xbf]),
      Buffer.from('line1\r\nline2\r\n', 'utf-8'),
    ]);
    writeFileSync(bomPath, bomBuf);

    const initial = readFileDetailed(bomPath, 'src/bom-crlf.txt', 1024 * 1024);
    expect(initial.hasBom).toBe(true);
    expect(initial.eol).toBe('\r\n');
    expect(initial.content).toBe('line1\nline2\n');

    // Simulate external disk modification
    writeFileSync(bomPath, Buffer.from('external edit\r\n', 'utf-8'));

    expect(() =>
      writeFilePreservingFormat(bomPath, 'src/bom-crlf.txt', 'my edit\n', {
        expectedHash: initial.hash,
      }),
    ).toThrow(FileConflictError);

    // Force save preserving original BOM & CRLF
    writeFilePreservingFormat(bomPath, 'src/bom-crlf.txt', 'lineA\nlineB\n', {
      expectedHash: initial.hash,
      force: true,
      preferredBom: true,
      preferredEol: '\r\n',
    });

    const rawAfter = readFileSync(bomPath);
    expect(rawAfter[0]).toBe(0xef);
    expect(rawAfter[1]).toBe(0xbb);
    expect(rawAfter[2]).toBe(0xbf);
    expect(rawAfter.subarray(3).toString('utf-8')).toBe('lineA\r\nlineB\r\n');
  });

  it('flags large files and paginates them safely', () => {
    const bigPath = join(root, 'src', 'big.log');
    writeFileSync(bigPath, 'A'.repeat(20_000) + '\n' + 'B'.repeat(20_000));

    const meta = readFileDetailed(bigPath, 'src/big.log', 10_000);
    expect(meta.tooLarge).toBe(true);
    expect(meta.content).toBeUndefined();

    const p1 = readLargeFilePage(bigPath, 'src/big.log', 0, 8192);
    expect(p1.hasMore).toBe(true);
    expect(p1.length).toBe(8192);
    expect(p1.nextOffset).toBe(8192);
  });

  it('supports create, rename, batch upload, zip archive, and excluded search', async () => {
    const locked = { allowOutsideWorkspace: false, allowedExtraDirs: [] };
    createFsEntry(root, 'notes/todo.md', 'file', locked);
    renameFsEntry(root, 'notes/todo.md', 'notes/plan.md', locked);

    const up = saveUploadedFiles(
      root,
      'uploads',
      [{ relPath: 'sub/sample.txt', contentBase64: Buffer.from('你好世界', 'utf-8').toString('base64') }],
      locked,
    );
    expect(up.count).toBe(1);

    const zip = buildZipArchive(root, ['uploads', 'src/hello.ts'], locked);
    const extracted = unzipSync(zip.buffer);
    expect(Buffer.from(extracted['uploads/sub/sample.txt']).toString('utf-8')).toBe('你好世界');
    expect(Object.keys(extracted)).toContain('src/hello.ts');

    const files = searchWorkspaceFiles({
      workspaceRoot: root,
      query: 'hello',
      excludeGlobs: ['node_modules'],
      showHiddenAndIgnored: false,
    });
    expect(files.map((f) => f.path)).toEqual(['src/hello.ts']);

    const searchRes = await searchWorkspaceText({
      workspaceRoot: root,
      query: 'Hello',
      excludeGlobs: ['node_modules'],
    });
    expect(searchRes.engine).toBe('node');
    expect(searchRes.matches.length).toBe(1);
    expect(searchRes.matches[0].path).toBe('src/hello.ts');
  });
});
