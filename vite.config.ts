import { createLogger, defineConfig, type Plugin } from 'vite';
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

/**
 * Antigravity Desktop App loads UI Sidecars over custom `plugin://` protocol,
 * which rejects ES Module (`type="module"` / `rel="modulepreload"`) CORS fetches.
 * Convert Vite's built HTML entry into a classic, non-CORS IIFE `<script>` at the
 * end of `<body>` (after `#root` and `#bsb-diag`) while keeping `vite dev` untouched.
 */
function sidecarClassicScriptPlugin(): Plugin {
  return {
    name: 'bsb-sidecar-classic-script',
    apply: 'build',
    enforce: 'post',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        let out = html;

        // 1. Remove any modulepreload links
        out = out.replace(/<link\b[^>]*\brel=["']modulepreload["'][^>]*>\s*/gi, '');

        // 2. Strip crossorigin from stylesheet/link tags so plugin:// stays no-cors
        out = out.replace(/(<link\b[^>]*?)\s+crossorigin(?:=(?:"[^"]*"|'[^']*'|[^\s>]*))?/gi, '$1');

        // 3. Extract Vite-injected module entry script(s) and re-emit as classic script(s) before </body>
        const scriptSrcs: string[] = [];
        out = out.replace(
          /<script\b[^>]*\btype=["']module["'][^>]*\bsrc=["']([^"']+)["'][^>]*>\s*<\/script>\s*/gi,
          (_match, src: string) => {
            scriptSrcs.push(src);
            return '';
          },
        );

        if (scriptSrcs.length === 0) {
          throw new Error('[sidecar-classic-script] 未在构建产物 index.html 中找到入口脚本标签');
        }

        const classicTags = scriptSrcs
          .map(
            (src) =>
              `    <script src="${src}" onload="window.__bsbDiagSetScript && window.__bsbDiagSetScript('loaded')" onerror="window.__bsbDiagSetScript && window.__bsbDiagSetScript('error')"></script>`,
          )
          .join('\n');

        out = out.replace(/<\/body>/i, `${classicTags}\n  </body>`);

        if (/\btype=["']module["']/i.test(out) || /\brel=["']modulepreload["']/i.test(out)) {
          throw new Error('[sidecar-classic-script] 构建产物 index.html 仍残留 module 或 modulepreload 标签');
        }

        return out;
      },
    },
  };
}

export default defineConfig({
  plugins: [react(), sidecarClassicScriptPlugin()],
  customLogger: quietFontLogger,
  base: '/',
  build: {
    outDir: 'dist/client',
    emptyOutDir: true,
    sourcemap: false,
    modulePreload: false,
    cssCodeSplit: false,
    chunkSizeWarningLimit: 6500,
    rollupOptions: {
      output: {
        format: 'iife',
        name: 'BetterSidebarApp',
        inlineDynamicImports: true,
        entryFileNames: 'assets/app-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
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
