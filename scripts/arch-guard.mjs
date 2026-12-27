#!/usr/bin/env node
/**
 * Автоматический архитектурный предохранитель iCase CRM (`npm run check:arch`).
 * Блокирует сборку при нарушении ключевых инвариантов надёжности в `src/`:
 * 1. Прямые проверки `.role ===` / `.role !==` в `src/pages/`, `src/features/`, `src/components/` (обязателен `src/core/rbac`).
 * 2. Жёсткая перезагрузка SPA через `window.location.href = ...`.
 * 3. Создание `new AudioContext` / `webkitAudioContext` вне единого синглтона `src/utils/scannerAudio.ts`.
 * 4. Подавление типизации через `@ts-ignore` или `@ts-expect-error` в `src/`.
 * 5. Отладочные `console.log(` в продакшен-коде `src/`.
 * 6. Открытие `indexedDB.open(` без обязательного обработчика `onversionchange`.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const SRC_DIR = path.join(ROOT_DIR, 'src');

/**
 * Удаляет строковые литералы и комментарии для точного поиска по коду с сохранением номеров строк
 * (кроме проверки `@ts-ignore`, которая выполняется по исходным строкам с комментариями).
 */
export function stripCommentsPreservingLines(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, ' '))
    .replace(/\/\/.*$/gm, '');
}

/**
 * Проверяет содержимое одного файла `relPath` (относительно корня репозитория, POSIX-слэши)
 * и возвращает список найденных архитектурных нарушений.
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
  const files = collectSourceFiles(srcDir);
  const allViolations = [];

  for (const absFile of files) {
    const relPath = path.relative(rootDir, absFile).replace(/\\/g, '/');
    const content = fs.readFileSync(absFile, 'utf8');
    const fileViolations = auditSourceFileContent(relPath, content);
    allViolations.push(...fileViolations);
  }

  return {
    checkedFilesCount: files.length,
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
  process.stdout.write(`[arch-guard] OK — проверено файлов: ${checkedFilesCount}, нарушений: 0\n`);
}
