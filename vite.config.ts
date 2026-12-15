import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { pagesBase } from './scripts/pages-lib.mjs';
import { buildDefines } from './scripts/vite-shared.mjs';

/** Production CSP: the shipped page cannot open network connections. */
const PRODUCTION_CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-src 'none'",
  "worker-src 'none'",
  "manifest-src 'self'",
].join('; ');

/** Dev-only CSP so the Vite client can hot-reload. Never used in `vite build`. */
const DEV_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self' ws: wss:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

function cspPlugin(): Plugin {
  let production = false;
  return {
    name: 'ledgerline-csp',
    configResolved(config) {
      production = config.command === 'build';
    },
    transformIndexHtml(html) {
      return html.replaceAll('__LEDGERLINE_CSP__', production ? PRODUCTION_CSP : DEV_CSP);
    },
  };
}

export default defineConfig({
  // Previews set VITE_BASE_PATH to /ledgerline/preview/pr-<N>/. Live builds leave it unset.
  base: pagesBase(process.env.VITE_BASE_PATH),
  plugins: [react(), cspPlugin()],
  define: buildDefines(false),
  build: {
    assetsDir: 'assets',
    sourcemap: false,
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
