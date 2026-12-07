import { defineConfig } from 'electron-vite';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

const r = (p: string) => resolve(__dirname, p);

export default defineConfig({
  main: {
    build: {
      rollupOptions: {
        input: {
          index: r('main/index.ts'),
          'indexer-worker': r('main/indexer-worker.ts'),
          'document-extraction-worker': r('main/document-extraction-worker.ts'),
          'document-ocr-worker': r('main/document-ocr-worker.ts'),
        },
      },
    },
  },
  preload: {
    build: {
      rollupOptions: {
        input: { index: r('preload/index.ts') },
      },
    },
  },
  renderer: {
    root: 'renderer',
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        '@': r('renderer'),
      },
    },
    build: {
      rollupOptions: {
        input: { index: r('renderer/index.html') },
      },
    },
  },
});
