#!/usr/bin/env node
/**
 * Автоматический архитектурный предохранитель iCase CRM (`npm run check:arch`).
 * Блокирует сборку и коммит при нарушении ключевых инвариантов надёжности в `src/`:
 * 1. Прямые проверки `.role ===` / `.role !==` в `src/pages/`, `src/features/`, `src/components/` (обязателен `src/core/rbac`).
 * 2. Жёсткая перезагрузка SPA через `window.location.href = ...`.
 * 3. Создание `new AudioContext` / `webkitAudioContext` вне единого синглтона `src/utils/scannerAudio.ts`.
 * 4. Подавление типизации через `@ts-ignore` или `@ts-expect-error` в `src/`.
 * 5. Отладочные `console.log(` в продакшен-коде `src/`.
 * 6. Открытие `indexedDB.open(` без обязательного обработчика `onversionchange`.
 * 7. Границы доменных модулей (`no-cross-domain-import`): запрет прямых перекрёстных импортов
 *    `src/pages/<moduleA>` <-> `src/pages/<moduleB>`, `src/features/<moduleA>` <-> `src/features/<moduleB>`,
 *    `src/features/<moduleA>` -> `src/pages/<moduleB>` и обратных импортов из общих слоёв (`src/core/`, `src/services/`,
 *    `src/hooks/`, `src/utils/`, `src/types/`) в `src/pages/` или `src/features/`.
 * 8. Детектор циклических runtime-импортов (`no-circular-runtime-import`): DFS-обход графа `src/`
 *    с игнорированием чистых `import type` / `export type`.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const SHARED_FOUNDATION_LAYERS = new Set([
  'core',
  'hooks',
  'services',
  'utils',
  'types',
  'validators',
  'auth',
  'api',
]);

/**
 * Удаляет комментарии для точного поиска по коду с сохранением номеров строк
 * (кроме проверки `@ts-ignore`, которая выполняется по исходным строкам с комментариями).
 */
export function stripCommentsPreservingLines(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, ' '))
    .replace(/\/\/.*$/gm, '');
}

/**
 * Извлекает все статические и динамические импорты/реэкспорты файла с признаком `isTypeOnly` и номером строки.
 */
export function extractModuleImports(rawSource) {
  const clean = stripCommentsPreservingLines(rawSource);
  const imports = [];

  const fromRe = /\b(import|export)\s+([\s\S]*?)\s+from\s*['"]([^'"]+)['"]/g;
  let match;
  while ((match = fromRe.exec(clean)) !== null) {
    const clause = match[2].trim();
    const specifier = match[3].trim();
    let isTypeOnly = false;

    if (/^type\b/.test(clause)) {
      isTypeOnly = true;
    } else if (clause.startsWith('{') && clause.endsWith('}')) {
      const items = clause
        .slice(1, -1)
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean);
      if (items.length > 0 && items.every((item) => /^type\s+/.test(item))) {
        isTypeOnly = true;
      }
    }

    const line = clean.slice(0, match.index).split('\n').length;
    imports.push({
      specifier,
      isTypeOnly,
      line,
    });
  }

  const sideEffectRe = /(?:^|[;\n])\s*import\s*['"]([^'"]+)['"]/g;
  while ((match = sideEffectRe.exec(clean)) !== null) {
    const line = clean.slice(0, match.index).split('\n').length;
    imports.push({
      specifier: match[1].trim(),
      isTypeOnly: false,
      line,
    });
  }

  const dynamicRe = /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  while ((match = dynamicRe.exec(clean)) !== null) {
    const line = clean.slice(0, match.index).split('\n').length;
    imports.push({
      specifier: match[1].trim(),
      isTypeOnly: false,
      line,
    });
  }

  return imports;
}

/**
 * Разрешает относительный импорт `specifier` из `fromRelPath` во множество известных POSIX-путей `knownRelFiles`.
 */
export function resolveRelativeSourceImport(fromRelPath, specifier, knownRelFiles) {
  if (!specifier || !specifier.startsWith('.')) return null;
  const fromDir = path.posix.dirname(fromRelPath.replace(/\\/g, '/'));
  const base = path.posix.normalize(path.posix.join(fromDir, specifier));

  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.js`,
    `${base}.jsx`,
    `${base}.mjs`,
    path.posix.join(base, 'index.ts'),
    path.posix.join(base, 'index.tsx'),
    path.posix.join(base, 'index.js'),
  ];

  for (const cand of candidates) {
    if (knownRelFiles.has(cand)) {
      return cand;
    }
  }
  return null;
}

function classifySourceBucket(relPath) {
  const parts = relPath.replace(/\\/g, '/').split('/');
  if (parts[0] !== 'src' || parts.length < 2) {
    return { layer: 'other', domain: null };
  }
  const layer = parts[1];
  if ((layer === 'pages' || layer === 'features') && parts.length >= 3) {
    return { layer, domain: parts[2] };
  }
  return { layer, domain: null };
}

/**
 * Проверяет границы доменных модулей (`src/pages/<A>` <-> `src/pages/<B>`, `src/features/<A>` <-> `src/features/<B>`,
 * `src/features/<A>` -> `src/pages/<B>` и запрет импортов из общих слоёв в `pages`/`features`).
 * `filesMap` — `Map<relPath, rawContent>` либо объект `{ [relPath]: rawContent }`.
 */
export function auditModuleBoundaries(filesInput) {
  const entries =
    filesInput instanceof Map ? Array.from(filesInput.entries()) : Object.entries(filesInput);
  const knownFiles = new Set(entries.map(([rel]) => rel.replace(/\\/g, '/')));
  const violations = [];

  for (const [rawRel, rawContent] of entries) {
    const fromRel = rawRel.replace(/\\/g, '/');
    const fromBucket = classifySourceBucket(fromRel);
    const imports = extractModuleImports(rawContent);

    for (const imp of imports) {
      const toRel = resolveRelativeSourceImport(fromRel, imp.specifier, knownFiles);
      if (!toRel || toRel === fromRel) continue;

      const toBucket = classifySourceBucket(toRel);

      if (
        fromBucket.layer === 'pages' &&
        toBucket.layer === 'pages' &&
        fromBucket.domain &&
        toBucket.domain &&
        fromBucket.domain !== toBucket.domain
      ) {
        violations.push({
          rule: 'no-cross-domain-import',
          file: fromRel,
          line: imp.line,
          message: `Запрещён прямой импорт между разными модулями страниц (\`src/pages/${fromBucket.domain}\` -> \`src/pages/${toBucket.domain}\`: \`${toRel}\`). Вынесите общий код в \`src/core/\`, \`src/components/\`, \`src/hooks/\`, \`src/services/\`, \`src/utils/\` или \`src/types/\`.`,
        });
      } else if (
        fromBucket.layer === 'features' &&
        toBucket.layer === 'features' &&
        fromBucket.domain &&
        toBucket.domain &&
        fromBucket.domain !== toBucket.domain
      ) {
        violations.push({
          rule: 'no-cross-domain-import',
          file: fromRel,
          line: imp.line,
          message: `Запрещён прямой перекрёстный импорт между фичами (\`src/features/${fromBucket.domain}\` -> \`src/features/${toBucket.domain}\`: \`${toRel}\`). Вынесите общий код в \`src/core/\`, \`src/components/\`, \`src/hooks/\`, \`src/services/\`, \`src/utils/\` или \`src/types/\`.`,
        });
      } else if (fromBucket.layer === 'features' && toBucket.layer === 'pages') {
        violations.push({
          rule: 'no-cross-domain-import',
          file: fromRel,
          line: imp.line,
          message: `Запрещён импорт компонента страницы из слоя features (\`${fromRel}\` -> \`${toRel}\`). Вынесите общий компонент в \`src/components/\`.`,
        });
      } else if (
        SHARED_FOUNDATION_LAYERS.has(fromBucket.layer) &&
        (toBucket.layer === 'pages' || toBucket.layer === 'features')
      ) {
        violations.push({
          rule: 'no-cross-domain-import',
          file: fromRel,
          line: imp.line,
          message: `Общий слой \`src/${fromBucket.layer}/\` не может импортировать модули из \`src/${toBucket.layer}/\` (\`${toRel}\`).`,
        });
      }
    }
  }

  return violations;
}

/**
 * DFS-детектор циклических runtime-импортов (`A -> B -> ... -> A`) в `src/`
 * (чистые `import type` / `export type` игнорируются).
 */
export function detectRuntimeImportCycles(filesInput) {
  const entries =
    filesInput instanceof Map ? Array.from(filesInput.entries()) : Object.entries(filesInput);
  const sortedRelPaths = entries.map(([rel]) => rel.replace(/\\/g, '/')).sort();
  const knownFiles = new Set(sortedRelPaths);
  const contentByFile = new Map(
    entries.map(([rel, content]) => [rel.replace(/\\/g, '/'), content]),
  );

  const adjacency = new Map();
  const edgeLineMap = new Map();

  for (const fromRel of sortedRelPaths) {
    const rawContent = contentByFile.get(fromRel) ?? '';
    const imports = extractModuleImports(rawContent);
    const targets = [];
    for (const imp of imports) {
      if (imp.isTypeOnly) continue;
      const toRel = resolveRelativeSourceImport(fromRel, imp.specifier, knownFiles);
      if (!toRel || toRel === fromRel) continue;
      if (!targets.includes(toRel)) {
        targets.push(toRel);
        edgeLineMap.set(`${fromRel}=>${toRel}`, imp.line);
      }
    }
    adjacency.set(fromRel, targets);
  }

  const state = new Map(); // 0 = unvisited, 1 = visiting, 2 = done
  const stack = [];
  const seenCanonicalCycles = new Set();
  const violations = [];

  function canonicalizeCycleNodes(cycleNodes) {
    let best = '';
    for (let i = 0; i < cycleNodes.length; i += 1) {
      const rotated = [...cycleNodes.slice(i), ...cycleNodes.slice(0, i)].join('->');
      if (!best || rotated < best) {
        best = rotated;
      }
    }
    return best;
  }

  function dfs(node) {
    state.set(node, 1);
    stack.push(node);

    for (const neighbor of adjacency.get(node) ?? []) {
      const neighborState = state.get(neighbor) ?? 0;
      if (neighborState === 0) {
        dfs(neighbor);
      } else if (neighborState === 1) {
        const startIdx = stack.indexOf(neighbor);
        if (startIdx !== -1) {
          const cycleCore = stack.slice(startIdx);
          const canonical = canonicalizeCycleNodes(cycleCore);
          if (!seenCanonicalCycles.has(canonical)) {
            seenCanonicalCycles.add(canonical);
            const fullChain = [...cycleCore, neighbor];
            const firstFrom = fullChain[0];
            const firstTo = fullChain[1];
            const line = edgeLineMap.get(`${firstFrom}=>${firstTo}`) ?? 1;
            violations.push({
              rule: 'no-circular-runtime-import',
              file: firstFrom,
              line,
              cycle: fullChain,
              message: `Обнаружен циклический runtime-импорт: ${fullChain.join(' -> ')}. Разорвите цикл через общий слой или \`import type\`.`,
            });
          }
        }
      }
    }

    stack.pop();
    state.set(node, 2);
  }

  for (const fileRel of sortedRelPaths) {
    if ((state.get(fileRel) ?? 0) === 0) {
      dfs(fileRel);
    }
  }

  return violations;
}

/**
 * Проверяет содержимое одного файла `relPath` (относительно корня репозитория, POSIX-слэши)
 * и возвращает список найденных локальных архитектурных нарушений.
 */
export function auditSourceFileContent(relPath, rawContent) {
  const normalizedPath = relPath.replace(/\\/g, '/');
  const violations = [];
  const rawLines = rawContent.split('\n');
  const strippedContent = stripCommentsPreservingLines(rawContent);
  const codeLines = strippedContent.split('\n');

  const isUiLayer =
    normalizedPath.startsWith('src/pages/') ||
    normalizedPath.startsWith('src/features/') ||
    normalizedPath.startsWith('src/components/');

  const isScannerAudioSingleton = normalizedPath === 'src/utils/scannerAudio.ts';

  for (let i = 0; i < rawLines.length; i += 1) {
    const lineNo = i + 1;
    const rawLine = rawLines[i];
    const codeLine = codeLines[i] ?? '';

    // 1. Запрет @ts-ignore и @ts-expect-error в src/
    if (/@ts-ignore\b|@ts-expect-error\b/.test(rawLine)) {
      violations.push({
        rule: 'no-ts-ignore',
        file: normalizedPath,
        line: lineNo,
        message:
          'Запрещено подавление ошибок TypeScript (@ts-ignore / @ts-expect-error). Исправьте тип или используйте нормализатор в src/core/api.',
      });
    }

    // 2. Запрет прямых проверок .role === / .role !== в UI-слое
    if (isUiLayer && /\.\s*role\s*(?:===|!==|==|!=)/.test(codeLine)) {
      violations.push({
        rule: 'no-direct-role-comparison',
        file: normalizedPath,
        line: lineNo,
        message:
          'Запрещена прямая проверка `.role ===` / `.role !==` в UI-компонентах. Используйте `usePermissions()`, `RequirePermission` или `normalizeUserRole()` из `src/core/rbac`.',
      });
    }

    // 3. Запрет внутренней навигации через присваивание window.location.href =
    if (/(?:window\.)?location\.href\s*=[^=]/.test(codeLine)) {
      violations.push({
        rule: 'no-location-href-navigation',
        file: normalizedPath,
        line: lineNo,
        message:
          'Запрещено присваивание `window.location.href = ...` в SPA. Используйте роутинг разделов / `pushSpaHistoryUrl` / `replaceSpaHistoryUrl`.',
      });
    }

    // 4. Запрет создания AudioContext вне src/utils/scannerAudio.ts
    if (
      !isScannerAudioSingleton &&
      /\bnew\s+(?:window\.)?(?:AudioContext|webkitAudioContext)\b/.test(codeLine)
    ) {
      violations.push({
        rule: 'single-audio-context',
        file: normalizedPath,
        line: lineNo,
        message:
          'Запрещено создание `new AudioContext` вне `src/utils/scannerAudio.ts` (лимит 6 контекстов в браузере). Используйте `playScannerBeep` или `getSharedScannerAudioContext()`.',
      });
    }

    // 5. Запрет console.log в продакшен-коде src/
    if (/\bconsole\.log\s*\(/.test(codeLine)) {
      violations.push({
        rule: 'no-console-log',
        file: normalizedPath,
        line: lineNo,
        message:
          'Запрещён `console.log(...)` в продакшен-коде `src/`. Удалите отладочный вывод.',
      });
    }
  }

  // 6. Каждое открытие indexedDB.open обязано сопровождаться onversionchange
  if (/\bindexedDB\.open\s*\(/.test(strippedContent) && !/\bonversionchange\b/.test(strippedContent)) {
    violations.push({
      rule: 'indexeddb-onversionchange-required',
      file: normalizedPath,
      line: 1,
      message:
        'Вызов `indexedDB.open(...)` обязан устанавливать `db.onversionchange = () => db.close()`, чтобы не блокировать соседние вкладки при обновлении релиза.',
    });
  }

  return violations;
}

function collectSourceFiles(dirPath, acc = []) {
  if (!fs.existsSync(dirPath)) return acc;
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      collectSourceFiles(fullPath, acc);
    } else if (/\.(?:ts|tsx|js|jsx|mjs)$/.test(entry.name) && !entry.name.endsWith('.d.ts')) {
      acc.push(fullPath);
    }
  }
  return acc;
}

export function runArchGuard(rootDir = ROOT_DIR) {
  const srcDir = path.join(rootDir, 'src');
  const files = collectSourceFiles(srcDir).sort();
  const allViolations = [];
  const filesMap = new Map();

  for (const absFile of files) {
    const relPath = path.relative(rootDir, absFile).replace(/\\/g, '/');
    const content = fs.readFileSync(absFile, 'utf8');
    filesMap.set(relPath, content);
    const fileViolations = auditSourceFileContent(relPath, content);
    allViolations.push(...fileViolations);
  }

  const boundaryViolations = auditModuleBoundaries(filesMap);
  const cycleViolations = detectRuntimeImportCycles(filesMap);
  allViolations.push(...boundaryViolations, ...cycleViolations);

  return {
    checkedFilesCount: files.length,
    boundaryViolationsCount: boundaryViolations.length,
    cycleViolationsCount: cycleViolations.length,
    violations: allViolations,
  };
}

const isDirectCliRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectCliRun) {
  const { checkedFilesCount, violations } = runArchGuard(ROOT_DIR);
  if (violations.length > 0) {
    console.error(`\n[arch-guard] Найдено архитектурных нарушений: ${violations.length}`);
    for (const v of violations) {
      console.error(`  ✗ ${v.file}:${v.line} [${v.rule}] — ${v.message}`);
    }
    process.exit(1);
  }
  process.stdout.write(
    `[arch-guard] OK — проверено файлов: ${checkedFilesCount}, границ модулей и циклов нарушено: 0\n`,
  );
}
