import { execSync } from 'node:child_process';
import path from 'node:path';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

function resolveTestAppVersion(): string {
  try {
    const sha = execSync('git rev-parse --short HEAD', {
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .toString()
      .trim();
    return sha ? `4.0.0-${sha}` : '4.0.0-test';
  } catch {
    return '4.0.0-test';
  }
}

export default defineConfig({
  plugins: [react()],
  define: {
    __APP_VERSION__: JSON.stringify(resolveTestAppVersion()),
  },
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
    // CI замеряет холодное построение каталога по настенному времени.
    // Не конкурируем с тяжёлыми jsdom-сценариями за процессор того же runner.
    fileParallelism: !process.env.CI,
    environment: 'jsdom',
    setupFiles: ['./tests/unit/setup.ts'],
    include: [
      'tests/unit/**/*.test.{ts,tsx}',
      'tests/contracts/**/*.test.{ts,tsx}',
      'tests/smoke/**/*.test.{ts,tsx}',
    ],
    css: false,
  },
});
