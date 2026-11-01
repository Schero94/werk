import path from 'node:path';
import {fileURLToPath} from 'node:url';

import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import {defineConfig} from 'electron-vite';

const root = path.dirname(fileURLToPath(import.meta.url));

// Workspace packages ship TypeScript source, so they must be bundled rather than required at runtime.
const bundled = [
  '@rokura/core',
  '@rokura/host',
  '@rokura/mcp',
  '@rokura/protocol',
  '@rokura/sandbox',
];

export default defineConfig({
  main: {
    build: {externalizeDeps: {exclude: bundled}},
  },
  // The preload runs sandboxed, where `require` only reaches Electron's own modules, so bundle everything.
  preload: {
    build: {externalizeDeps: false},
  },
  renderer: {
    // electron-vite doesn't minify by default; the renderer parses all of its code at startup, so smaller is cheaper.
    build: {minify: true},
    resolve: {
      alias: {
        '@': path.resolve(root, 'src/renderer/src'),
        // The host API contract lives in @rokura/protocol so a headless host and other clients share it.
        '@shared': path.resolve(root, '../../packages/protocol/src/host-api'),
      },
    },
    plugins: [react(), tailwindcss()],
  },
});
