/// <reference types="vitest/config" />
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const REPORT_PATH = 'examples/output/report.json';
const reportFile = fileURLToPath(new URL(`../${REPORT_PATH}`, import.meta.url));

// The production page only talks to its own origin. Dev mode needs inline
// scripts for hot reload, so the policy is added to the built page only.
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; "
  + "img-src 'self' data:; base-uri 'none'; form-action 'none'";

/**
 * Serve the repository's sample report at /examples/output/report.json in dev
 * and copy it into dist on build, so the JSON is never duplicated in git.
 * The build fails when the sample is missing; dev answers a plain 404.
 */
function sampleReport(): Plugin {
  return {
    name: 'sample-report',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const { pathname } = new URL(request.url ?? '/', 'http://localhost');
        if (pathname !== `/${REPORT_PATH}` || (request.method !== 'GET' && request.method !== 'HEAD')) {
          next();
          return;
        }
        readFile(reportFile).then((body) => {
          response.setHeader('Content-Type', 'application/json; charset=utf-8');
          response.setHeader('Content-Length', body.length);
          response.setHeader('Cache-Control', 'no-store');
          response.end(request.method === 'HEAD' ? undefined : body);
        }, () => {
          // Never echo the local file path back to the page.
          response.statusCode = 404;
          response.setHeader('Content-Type', 'text/plain; charset=utf-8');
          response.end('Sample report not found.');
        });
      });
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: REPORT_PATH, source: readFileSync(reportFile) });
    },
    transformIndexHtml: {
      order: 'post',
      handler(_html, context) {
        if (context.server) return [];
        return [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP }, injectTo: 'head-prepend' }];
      },
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss(), sampleReport()],
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/setupTests.ts'],
  },
});
