import { defineConfig } from '@playwright/test';
import path from 'node:path';

const width = Number(process.env.UI_WIDTH);
const height = new Map([[1920,1080],[1366,768],[1024,768],[390,844],[360,800]]).get(width);
if (!height || !process.env.UI_DIST || !['expected','actual','previous'].includes(process.env.UI_PASS ?? '')) {
  throw new Error('Use compare.sh with UI_WIDTH');
}
export default defineConfig({
  testDir: '.',
  testMatch: 'freeze.spec.ts',
  outputDir: path.resolve('ui-results', process.env.UI_PASS + '-report'),
  snapshotPathTemplate: path.resolve('ui-results/expected/{arg}{ext}'),
  updateSnapshots: 'none',
  retries: 0,
  workers: 2,
  fullyParallel: true,
  timeout: 125000,
  reporter: 'list',
  use: {
    launchOptions: { args: ['--disable-gpu','--disable-lcd-text','--font-render-hinting=none','--disable-threaded-scrolling'] },
    viewport: { width, height }, deviceScaleFactor: 1,
    locale: 'ru-RU', timezoneId: 'Europe/Moscow', colorScheme: 'light',
    reducedMotion: 'reduce', serviceWorkers: 'block', actionTimeout: 8000,
    screenshot: 'only-on-failure',
  },
});
