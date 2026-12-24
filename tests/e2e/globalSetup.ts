import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

function getLatestSourceMtimeMs(dir: string): number {
  let latest = 0;
  if (!fs.existsSync(dir)) return 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const sub = getLatestSourceMtimeMs(full);
      if (sub > latest) latest = sub;
    } else if (entry.isFile()) {
      const mtime = fs.statSync(full).mtimeMs;
      if (mtime > latest) latest = mtime;
    }
  }
  return latest;
}

export default async function globalSetup(): Promise<void> {
  const rootDir = process.cwd();
  const distIndex = path.resolve(rootDir, 'dist/index.html');
  const forceRebuild = process.env.PW_REBUILD_DIST === '1';

  let isDistStale = !fs.existsSync(distIndex);
  if (!isDistStale) {
    const distMtime = fs.statSync(distIndex).mtimeMs;
    const latestSrcMtime = Math.max(
      getLatestSourceMtimeMs(path.resolve(rootDir, 'src')),
      getLatestSourceMtimeMs(path.resolve(rootDir, 'public')),
      fs.existsSync(path.resolve(rootDir, 'index.html'))
        ? fs.statSync(path.resolve(rootDir, 'index.html')).mtimeMs
        : 0,
    );
    isDistStale = latestSrcMtime > distMtime;
  }

  if (forceRebuild || isDistStale) {
    console.log('[playwright:globalSetup] Сборка актуального фронтенда в dist/...');
    execSync('npx vite build', {
      cwd: rootDir,
      stdio: 'inherit',
    });
  }
}
