import path from 'node:path';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@pdfme/common': path.resolve(
        process.cwd(),
        'node_modules/@pdfme/common/dist/esm/src/index.js',
      ),
      '@pdfme/generator': path.resolve(
        process.cwd(),
        'node_modules/@pdfme/generator/dist/esm/src/index.js',
      ),
      '@pdfme/schemas': path.resolve(
        process.cwd(),
        'node_modules/@pdfme/schemas/dist/esm/src/index.js',
      ),
    },
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./tests/unit/setup.ts'],
    include: ['tests/unit/**/*.test.{ts,tsx}'],
    css: false,
  },
});
