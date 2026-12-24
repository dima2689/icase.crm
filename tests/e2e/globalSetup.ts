import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export default async function globalSetup(): Promise<void> {
  const rootDir = process.cwd();
  const distIndex = path.resolve(rootDir, 'dist/index.html');
  const forceRebuild = process.env.PW_REBUILD_DIST === '1';

  if (forceRebuild || !fs.existsSync(distIndex)) {
    console.log('[playwright:globalSetup] Сборка актуального фронтенда в dist/...');
    execSync('npx vite build', {
      cwd: rootDir,
      stdio: 'inherit',
    });
  }
}
