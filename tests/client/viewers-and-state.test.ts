import { describe, expect, it } from 'vitest';
import type { FileReadResult } from '../../src/shared/types.js';
import { workbenchRegistry } from '../../src/client/core/registry.js';
import { registerBuiltinFileViewers } from '../../src/client/editor/builtin-viewers.js';

function makeFile(overrides: Partial<FileReadResult>): FileReadResult {
  return {
    path: 'src/demo.ts',
    absPath: 'C:\\ws\\src\\demo.ts',
    name: 'demo.ts',
    size: 120,
    mtimeMs: Date.now(),
    hash: 'abc123',
    eol: '\n',
    hasBom: false,
    isBinary: false,
    tooLarge: false,
    viewerHint: 'code',
    content: 'export const x = 1;\n',
    ...overrides,
  };
}

describe('builtin file viewer registry dispatch', () => {
  registerBuiltinFileViewers();

  it('resolves all 6 built-in file viewer kinds with expected priority', () => {
    expect(workbenchRegistry.resolveFileViewer(makeFile({ isBinary: true, viewerHint: 'binary' }))?.id).toBe(
      'builtin:binary',
    );
    expect(
      workbenchRegistry.resolveFileViewer(
        makeFile({ isBinary: false, tooLarge: true, viewerHint: 'markdown' }),
      )?.id,
    ).toBe('builtin:large-file');
    expect(
      workbenchRegistry.resolveFileViewer(makeFile({ path: 'README.md', viewerHint: 'markdown' }))?.id,
    ).toBe('builtin:markdown');
    expect(
      workbenchRegistry.resolveFileViewer(makeFile({ path: 'demo.html', viewerHint: 'html' }))?.id,
    ).toBe('builtin:html');
    expect(
      workbenchRegistry.resolveFileViewer(makeFile({ path: 'events.jsonl', viewerHint: 'jsonl' }))?.id,
    ).toBe('builtin:jsonl');
    expect(
      workbenchRegistry.resolveFileViewer(makeFile({ path: 'src/app.ts', viewerHint: 'code' }))?.id,
    ).toBe('builtin:codemirror');
  });

  it('allows higher-priority extension viewers to override built-ins cleanly', () => {
    const dispose = workbenchRegistry.registerFileViewer({
      id: 'ext:custom-image',
      title: 'Custom Image Pixel Viewer',
      priority: 120,
      matches: (f) => f.isBinary && f.path.endsWith('.png'),
      render: () => null,
    });
    try {
      expect(
        workbenchRegistry.resolveFileViewer(
          makeFile({ path: 'assets/pic.png', isBinary: true, viewerHint: 'binary' }),
        )?.id,
      ).toBe('ext:custom-image');
    } finally {
      dispose();
    }
  });
});
