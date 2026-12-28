import { type ReactNode, useMemo } from 'react';
import { Box, Button, Group, Paper, Stack, Text } from '@mantine/core';
import { BatteryCharging, PackageCheck, Sparkles } from 'lucide-react';
import { getVisibleDictionaryLabels, useModuleConfig } from '../../core/config';
import { EditableChipGroup } from '../../core/ui';

export const USED_CONDITION_OPTIONS = [
  'Идеал',
  'Отличное',
  'Микроцарапины',
  'Следы эксплуатации',
] as const;

export type UsedConditionGrade = string;

export const USED_KIT_OPTIONS = [
  'Полный комплект',
  'Коробка + кабель',
  'Только устройство',
  'Есть чек',
  'Защитное стекло',
] as const;

export type UsedKitOption = string;

export const USED_BATTERY_OPTIONS = [100, 95, 90, 85, 80] as const;

export interface ParsedUsedComment {
  condition: UsedConditionGrade | null;
  kit: UsedKitOption[];
  manualText: string;
}

export interface BuildUsedCommentParams {
  condition?: string | null;
  kit?: readonly string[] | null;
  currentComment?: string | null;
  knownConditions?: readonly string[];
  knownKits?: readonly string[];
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function mergeUniqueStrings(
  base: readonly string[],
  extra?: readonly string[],
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of [...base, ...(extra ?? [])]) {
    const clean = String(item ?? '').trim();
    if (!clean || seen.has(clean.toLowerCase())) continue;
    seen.add(clean.toLowerCase());
    out.push(clean);
  }
  return out;
}

function trimCommentSeparators(raw: string): string {
  return raw
    .replace(/^[\s•·,;|.—–-]+/, '')
    .replace(/[\s•·,;|—–-]+$/, '')
    .trim();
}

/**
 * Разбирает текущий комментарий Б/У устройства на:
 * - выбранный чипс состояния (`condition`),
 * - выбранные чипсы комплектации (`kit`),
 * - произвольную ручную приписку пользователя (`manualText`), которую нельзя затирать.
 */
export function parseUsedComment(
  rawComment: string | null | undefined,
  extraConditions?: readonly string[],
  extraKits?: readonly string[],
): ParsedUsedComment {
  const source = String(rawComment ?? '').trim();
  if (!source) {
    return { condition: null, kit: [], manualText: '' };
  }

  const allConditions = mergeUniqueStrings(USED_CONDITION_OPTIONS, extraConditions);
  const allKits = mergeUniqueStrings(USED_KIT_OPTIONS, extraKits);
  const conditionsPatternInner = [...allConditions]
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp)
    .join('|');
  const kitOptionsSorted = [...allKits].sort((a, b) => b.length - a.length);

  let detectedCondition: string | null = null;
  const detectedKitSet = new Set<string>();

  // 1. Вырезаем структурированный сегмент «Состояние: <известный чипс>» в любой части строки
  const condRegex = new RegExp(
    `(?:^|[\\s•·,;|]+)?Состояние:\\s*(${conditionsPatternInner})(?=$|[\\s•·,;|.—–-])`,
    'i',
  );

  let working = source;
  const condMatch = condRegex.exec(working);
  if (condMatch) {
    const matchedLower = condMatch[1].trim().toLowerCase();
    const canonical =
      allConditions.find((opt) => opt.toLowerCase() === matchedLower) ?? null;
    if (canonical) {
      detectedCondition = canonical;
      const before = working.slice(0, condMatch.index);
      const after = working.slice(condMatch.index + condMatch[0].length);
      working = [trimCommentSeparators(before), trimCommentSeparators(after)]
        .filter(Boolean)
        .join(' • ');
    }
  }

  // 2. Вырезаем структурированный сегмент «Комплект: <список известных чипсов через запятую>»,
  //    оставляя нетронутым любой ручной текст сразу после последнего известного чипса!
  const kitHeaderRegex = /(?:^|[\s•·,;|]+)?Комплект:\s*/i;
  const kitHeaderMatch = kitHeaderRegex.exec(working);
  if (kitHeaderMatch) {
    const prefixBeforeKit = working.slice(0, kitHeaderMatch.index);
    let tail = working.slice(kitHeaderMatch.index + kitHeaderMatch[0].length);
    let consumedAnyKit = false;

    while (tail.length > 0) {
      const trimmedTail = tail.replace(/^\s+/, '');
      let matchedOption: string | null = null;
      let matchedLen = 0;

      for (const opt of kitOptionsSorted) {
        if (trimmedTail.toLowerCase().startsWith(opt.toLowerCase())) {
          const nextChar = trimmedTail.slice(opt.length, opt.length + 1);
          if (!nextChar || /[\s•·,;|.—–-]/.test(nextChar)) {
            matchedOption = opt;
            matchedLen = opt.length + (tail.length - trimmedTail.length);
            break;
          }
        }
      }

      if (!matchedOption) break;

      detectedKitSet.add(matchedOption);
      consumedAnyKit = true;
      tail = tail.slice(matchedLen);

      const commaMatch = /^\s*,\s*/.exec(tail);
      if (!commaMatch) break;

      const afterComma = tail.slice(commaMatch[0].length);
      const nextIsKnownKit = kitOptionsSorted.some((opt) => {
        if (!afterComma.toLowerCase().startsWith(opt.toLowerCase())) return false;
        const ch = afterComma.slice(opt.length, opt.length + 1);
        return !ch || /[\s•·,;|.—–-]/.test(ch);
      });

      if (nextIsKnownKit) {
        tail = afterComma;
      } else {
        break;
      }
    }

    if (consumedAnyKit) {
      working = [trimCommentSeparators(prefixBeforeKit), trimCommentSeparators(tail)]
        .filter(Boolean)
        .join(' • ');
    }
  }

  const orderedKit = allKits.filter((opt) => detectedKitSet.has(opt));
  const manualText = trimCommentSeparators(working);

  return {
    condition: detectedCondition,
    kit: orderedKit,
    manualText,
  };
}

/**
 * Умная автосборка комментария Б/У устройства из чипсов состояния и комплектации
 * с гарантированным сохранением произвольной ручной приписки пользователя.
 */
export function buildUsedComment(params: BuildUsedCommentParams): string {
  const cleanCondition = String(params.condition ?? '').trim();
  const rawKit = Array.isArray(params.kit) ? params.kit : [];
  const allKits = mergeUniqueStrings(USED_KIT_OPTIONS, params.knownKits);

  const seenLower = new Set<string>();
  const normalizedKitInput: string[] = [];
  for (const item of rawKit) {
    const t = String(item ?? '').trim();
    if (!t) continue;
    const low = t.toLowerCase();
    if (seenLower.has(low)) continue;
    seenLower.add(low);
    normalizedKitInput.push(t);
  }

  const canonicalKit: string[] = [];
  for (const opt of allKits) {
    if (seenLower.has(opt.toLowerCase())) {
      canonicalKit.push(opt);
    }
  }
  for (const custom of normalizedKitInput) {
    if (!allKits.some((opt) => opt.toLowerCase() === custom.toLowerCase())) {
      canonicalKit.push(custom);
    }
  }

  const { manualText } = parseUsedComment(
    params.currentComment,
    params.knownConditions,
    params.knownKits,
  );

  const structuredParts: string[] = [];
  if (cleanCondition) {
    structuredParts.push(`Состояние: ${cleanCondition}`);
  }
  if (canonicalKit.length > 0) {
    structuredParts.push(`Комплект: ${canonicalKit.join(', ')}`);
  }

  if (manualText) {
    structuredParts.push(manualText);
  }

  return structuredParts.join(' • ');
}

export interface UsedConditionChipsProps {
  comment: string;
  onCommentChange: (nextComment: string) => void;
  battery: number | null;
  onBatteryChange: (nextBattery: number) => void;
  batteryTrailingSlot?: ReactNode;
}

/**
 * Компактный блок быстрых чипсов в 1 касание для Б/У устройств:
 * 1) Состояние (выбор одного + кнопка «+ Своё»)
 * 2) Комплектация (мультивыбор + кнопка «+ Свой»)
 * 3) АКБ % (быстрая подстановка в поле battery)
 */
export function UsedConditionChips({
  comment,
  onCommentChange,
  battery,
  onBatteryChange,
  batteryTrailingSlot,
}: UsedConditionChipsProps) {
  const { config: moduleConfig, addOption } = useModuleConfig();
  const tradeInCfg = moduleConfig.tradeIn;

  const conditionOptions = useMemo(
    () => getVisibleDictionaryLabels(tradeInCfg.dictionaries.conditionGrades),
    [tradeInCfg.dictionaries.conditionGrades],
  );
  const kitOptions = useMemo(
    () => getVisibleDictionaryLabels(tradeInCfg.dictionaries.kitOptions),
    [tradeInCfg.dictionaries.kitOptions],
  );

  const parsed = useMemo(
    () => parseUsedComment(comment, conditionOptions, kitOptions),
    [comment, conditionOptions, kitOptions],
  );

  const handleConditionChange = (nextGrade: string) => {
    const nextComment = buildUsedComment({
      condition: nextGrade || null,
      kit: parsed.kit,
      currentComment: comment,
      knownConditions: conditionOptions,
      knownKits: kitOptions,
    });
    onCommentChange(nextComment);
  };

  const handleKitChange = (nextKits: string[]) => {
    const nextComment = buildUsedComment({
      condition: parsed.condition,
      kit: nextKits,
      currentComment: comment,
      knownConditions: conditionOptions,
      knownKits: kitOptions,
    });
    onCommentChange(nextComment);
  };

  return (
    <Paper
      p="xs"
      radius="md"
      data-testid="used-condition-chips"
      style={{
        backgroundColor: '#FFFBEB',
        border: '1px solid #FDE68A',
      }}
    >
      <Stack gap="xs">
        {/* Ряд 1: Состояние (выбор одного + Своё) */}
        <Box>
          <Group gap={5} mb={4} align="center">
            <Sparkles size={13} color="#D97706" />
            <Text size="xs" fw={700} c="dark.7">
              Состояние корпуса
            </Text>
          </Group>
          <EditableChipGroup
            options={conditionOptions}
            value={parsed.condition ?? ''}
            allowDeselect
            activeColor="orange"
            addButtonLabel="+ Своё"
            inputPlaceholder="Новое состояние…"
            onChange={handleConditionChange}
            onCreateOption={(newLabel) => addOption('tradeIn', 'conditionGrades', newLabel)}
            data-testid="used-condition-grade-chips"
          />
        </Box>

        {/* Ряд 2: Комплектация (мультивыбор + Свой) */}
        <Box>
          <Group gap={5} mb={4} align="center">
            <PackageCheck size={13} color="#0D9488" />
            <Text size="xs" fw={700} c="dark.7">
              Комплектация (можно несколько)
            </Text>
          </Group>
          <EditableChipGroup
            multiple
            options={kitOptions}
            value={parsed.kit}
            activeColor="teal"
            addButtonLabel="+ Свой"
            inputPlaceholder="Новый элемент…"
            onChange={handleKitChange}
            onCreateOption={(newLabel) => addOption('tradeIn', 'kitOptions', newLabel)}
            data-testid="used-kit-option-chips"
          />
        </Box>

        {/* Ряд 3: АКБ % (быстрая подстановка) */}
        <Box>
          <Group gap={5} mb={4} align="center">
            <BatteryCharging size={13} color="#059669" />
            <Text size="xs" fw={700} c="dark.7">
              Ёмкость АКБ (%)
            </Text>
          </Group>
          <Group gap="xs" wrap="wrap" align="center">
            {USED_BATTERY_OPTIONS.map((pct) => {
              const active = battery === pct;
              return (
                <Button
                  key={pct}
                  type="button"
                  size="compact-xs"
                  radius="xl"
                  variant={active ? 'filled' : 'default'}
                  color={active ? 'teal' : 'gray'}
                  className="tabular-nums"
                  onClick={() => onBatteryChange(pct)}
                >
                  {pct}%
                </Button>
              );
            })}
            {batteryTrailingSlot}
          </Group>
        </Box>
      </Stack>
    </Paper>
  );
}
