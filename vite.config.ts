import { createLogger, defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const baseLogger = createLogger();
const quietFontLogger = {
  ...baseLogger,
  info(msg: string, options?: Parameters<typeof baseLogger.info>[1]) {
    // Suppress 58 noisy KaTeX font asset lines during build while keeping JS/CSS summaries
    if (/KaTeX_.*\.(woff2?|ttf)\b/.test(msg)) return;
    baseLogger.info(msg, options);
  },
};

export default defineConfig({
  plugins: [react()],
  customLogger: quietFontLogger,
  base: './',
  build: {
    outDir: 'dist/client',
    emptyOutDir: true,
    sourcemap: false,
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (
            id.includes('node_modules/mermaid') ||
            id.includes('node_modules/d3') ||
            id.includes('node_modules/cytoscape') ||
            id.includes('node_modules/elkjs')
          ) {
            return 'chunk-mermaid';
          }
          if (id.includes('node_modules/@codemirror') || id.includes('node_modules/@lezer')) {
            return 'chunk-codemirror';
          }
          if (id.includes('node_modules/katex')) {
            return 'chunk-katex';
          }
          if (id.includes('node_modules/react') || id.includes('node_modules/react-dom')) {
            return 'chunk-react';
          }
          return undefined;
        },
      },
    },
  },
  server: {
    port: 5178,
    proxy: {
      '/api': 'http://127.0.0.1:18765',
      '/_sidecar': 'http://127.0.0.1:18765',
      '/preload.js': 'http://127.0.0.1:18765',
      '/ws': {
        target: 'ws://127.0.0.1:18765',
        ws: true,
      },
    },
  },
});
