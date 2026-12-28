#!/usr/bin/env node
/**
 * Анализатор радиуса поражения изменений (`npm run check:blast-radius`).
 * 1. Строит обратный граф импортов по всему `src/` (включая транзитивных потребителей).
 * 2. Показывает, какие доменные модули (`pages/*`, `features/*`, `components/*`, `core/*`)
 *    затронуты текущими изменениями в рабочей копии или относительно базовой ветки/коммита.
 * 3. Блокирует модификацию неприкосновенных серверных слоёв (`db/`, `supabase/`),
 *    если не передан явный флаг `--allow-backend`.
 */

import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractModuleImports, resolveRelativeSourceImport } from './arch-guard.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const UNTOUCHABLE_BACKEND_PREFIXES = ['db/', 'supabase/'];

function normalizePosixPath(filePath) {
  return String(filePath || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\//, '');
}

function classifyDomainLabel(relPath) {
  const clean = normalizePosixPath(relPath);
  const parts = clean.split('/');
  if (parts[0] !== 'src') {
    return parts[0] || 'root';
  }
  if (parts[1] === 'App.tsx' || parts[1] === 'main.tsx') {
    return 'app-shell';
  }
  if ((parts[1] === 'pages' || parts[1] === 'features' || parts[1] === 'components') && parts.length >= 3) {
    const sub = parts[2];
    if (/\.(?:ts|tsx|js|jsx)$/.test(sub)) {
      return `${parts[1]}/shared`;
    }
    return `${parts[1]}/${sub}`;
  }
  return `src/${parts[1] || 'root'}`;
}

/**
 * Чистая функция расчёта радиуса поражения для набора изменённых файлов `changedInput`
 * по карте исходников `filesInput` (`Map<relPath, rawSource>` или `{ [relPath]: rawSource }`).
 */
export function analyzeBlastRadius(changedInput, filesInput) {
  const entries =
    filesInput instanceof Map ? Array.from(filesInput.entries()) : Object.entries(filesInput);

  const normalizedChanged = Array.from(
    new Set((changedInput || []).map(normalizePosixPath).filter(Boolean)),
  ).sort();

  const knownSourceFiles = new Set(entries.map(([rel]) => normalizePosixPath(rel)));
  const reverseGraph = new Map();

  for (const rel of knownSourceFiles) {
    reverseGraph.set(rel, new Set());
  }

  for (const [rawRel, rawSource] of entries) {
    const fromRel = normalizePosixPath(rawRel);
    const imports = extractModuleImports(rawSource);
    for (const imp of imports) {
      const targetRel = resolveRelativeSourceImport(fromRel, imp.specifier, knownSourceFiles);
      if (!targetRel || targetRel === fromRel) continue;
      if (!reverseGraph.has(targetRel)) {
        reverseGraph.set(targetRel, new Set());
      }
      reverseGraph.get(targetRel).add(fromRel);
    }
  }

  const untouchableViolations = normalizedChanged.filter((rel) =>
    UNTOUCHABLE_BACKEND_PREFIXES.some((prefix) => rel.startsWith(prefix)),
  );

  const visited = new Set();
  const queue = [];

  for (const changed of normalizedChanged) {
    if (knownSourceFiles.has(changed)) {
      visited.add(changed);
      queue.push(changed);
    }
  }

  while (queue.length > 0) {
    const current = queue.shift();
    const dependents = reverseGraph.get(current);
    if (!dependents) continue;
    for (const dependent of dependents) {
      if (!visited.has(dependent)) {
        visited.add(dependent);
        queue.push(dependent);
      }
    }
  }

  const impactedSourceFiles = Array.from(visited).sort();
  const affectedDomains = Array.from(
    new Set(impactedSourceFiles.map((rel) => classifyDomainLabel(rel))),
  ).sort();

  const touchesCore = normalizedChanged.some(
    (rel) => rel.startsWith('src/core/') || rel === 'src/App.tsx' || rel === 'src/main.tsx',
  );

  return {
    changedFiles: normalizedChanged,
    untouchableViolations,
    impactedSourceFiles,
    affectedDomains,
    touchesCore,
    totalKnownSourceFiles: knownSourceFiles.size,
  };
}

function collectSourceFilesMap(rootDir) {
  const srcDir = path.join(rootDir, 'src');
  const map = new Map();

  function walk(dirPath) {
    if (!fs.existsSync(dirPath)) return;
    for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
      const absPath = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        walk(absPath);
      } else if (/\.(?:ts|tsx|js|jsx|mjs)$/.test(entry.name) && !entry.name.endsWith('.d.ts')) {
        const rel = path.relative(rootDir, absPath).replace(/\\/g, '/');
        map.set(rel, fs.readFileSync(absPath, 'utf8'));
      }
    }
  }

  walk(srcDir);
  return map;
}

function detectChangedFilesFromGit(rootDir, baseRef) {
  const runGit = (cmd) => {
    try {
      return execSync(cmd, { cwd: rootDir, stdio: ['ignore', 'pipe', 'ignore'] })
        .toString('utf8')
        .split('\n')
        .map((line) => normalizePosixPath(line))
        .filter(Boolean);
    } catch {
      return [];
    }
  };

  if (baseRef) {
    return runGit(`git diff --name-only ${baseRef}`);
  }

  const workingChanges = new Set([
    ...runGit('git diff --name-only'),
    ...runGit('git diff --cached --name-only'),
    ...runGit('git ls-files --others --exclude-standard'),
  ]);

  if (workingChanges.size > 0) {
    return Array.from(workingChanges).sort();
  }

  return runGit('git diff --name-only HEAD~1..HEAD');
}

function parseCliArgs(argv) {
  let baseRef = null;
  let allowBackend = false;
  const explicitFiles = [];

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--allow-backend') {
      allowBackend = true;
    } else if (arg === '--base' && argv[i + 1]) {
      baseRef = argv[i + 1];
      i += 1;
    } else if (arg === '--files') {
      while (i + 1 < argv.length && !argv[i + 1].startsWith('--')) {
        explicitFiles.push(argv[i + 1]);
        i += 1;
      }
    } else if (!arg.startsWith('--')) {
      baseRef = arg;
    }
  }

  return { baseRef, allowBackend, explicitFiles };
}

const isDirectCliRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectCliRun) {
  const { baseRef, allowBackend, explicitFiles } = parseCliArgs(process.argv.slice(2));
  const filesMap = collectSourceFilesMap(ROOT_DIR);
  const changed =
    explicitFiles.length > 0 ? explicitFiles : detectChangedFilesFromGit(ROOT_DIR, baseRef);
  const report = analyzeBlastRadius(changed, filesMap);

  if (report.untouchableViolations.length > 0 && !allowBackend) {
    console.error(
      `[blast-radius] БЛОКИРОВКА: обнаружены изменения в неприкосновенных серверных каталогах (db/ или supabase/): ${report.untouchableViolations.join(', ')}`,
    );
    process.exit(1);
  }

  const ratioPct =
    report.totalKnownSourceFiles > 0
      ? ((report.impactedSourceFiles.length / report.totalKnownSourceFiles) * 100).toFixed(1)
      : '0.0';

  process.stdout.write(
    `[blast-radius] OK — изменено файлов: ${report.changedFiles.length}, транзитивно затронуто модулей src/: ${report.impactedSourceFiles.length}/${report.totalKnownSourceFiles} (${ratioPct}%), доменов: ${report.affectedDomains.length}${report.touchesCore ? ' [CORE TOUCHED]' : ''}\n`,
  );
  if (report.affectedDomains.length > 0) {
    process.stdout.write(`  Затронутые зоны: ${report.affectedDomains.join(', ')}\n`);
  }
}
