import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { buildDefines, offlineBundlePlugin } from './scripts/vite-shared.mjs';

/**
 * Self-contained build for a computer that only has a local static server.
 *
 * One index.html, with the script and stylesheet inlined. A separate .js file
 * is executed only when its Content-Type is a JavaScript MIME type. The local
 * PowerShell server sets that type, but the page still has to work if a host
 * only knows how to serve HTML. Relative URLs and base './' mean the file does
 * not care which path it is mounted at. This config ignores VITE_BASE_PATH so
 * a preview build of the public site cannot leak its absolute base in here.
 */
export default defineConfig({
  base: './',
  publicDir: false,
  plugins: [react(), offlineBundlePlugin()],
  define: buildDefines(true),
  esbuild: {
    legalComments: 'none',
  },
  build: {
    outDir: 'dist-offline/app',
    emptyOutDir: true,
    sourcemap: false,
    cssCodeSplit: false,
    modulePreload: false,
    assetsInlineLimit: 100000000,
    rollupOptions: {
      output: {
        inlineDynamicImports: true,
      },
    },
  },
});
