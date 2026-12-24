import { type ReactNode, useMemo } from 'react';
import { Box, Button, Group, Paper, Stack, Text } from '@mantine/core';
import { BatteryCharging, Check, PackageCheck, Sparkles } from 'lucide-react';

export const USED_CONDITION_OPTIONS = [
  'Идеал',
  'Отличное',
  'Микроцарапины',
  'Следы эксплуатации',
] as const;

export type UsedConditionGrade = (typeof USED_CONDITION_OPTIONS)[number];

export const USED_KIT_OPTIONS = [
  'Полный комплект',
  'Коробка + кабель',
  'Только устройство',
  'Есть чек',
  'Защитное стекло',
] as const;

export type UsedKitOption = (typeof USED_KIT_OPTIONS)[number];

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
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const CONDITION_PATTERN_INNER = [...USED_CONDITION_OPTIONS]
  .sort((a, b) => b.length - a.length)
  .map(escapeRegExp)
  .join('|');

const KIT_OPTIONS_SORTED = [...USED_KIT_OPTIONS].sort((a, b) => b.length - a.length);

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
export function parseUsedComment(rawComment: string | null | undefined): ParsedUsedComment {
  const source = String(rawComment ?? '').trim();
  if (!source) {
    return { condition: null, kit: [], manualText: '' };
  }

  let detectedCondition: UsedConditionGrade | null = null;
  const detectedKitSet = new Set<UsedKitOption>();

  // 1. Вырезаем структурированный сегмент «Состояние: <известный чипс>» в любой части строки
  const condRegex = new RegExp(
    `(?:^|[\\s•·,;|]+)?Состояние:\\s*(${CONDITION_PATTERN_INNER})(?=$|[\\s•·,;|.—–-])`,
    'i',
  );

  let working = source;
  const condMatch = condRegex.exec(working);
  if (condMatch) {
    const matchedLower = condMatch[1].trim().toLowerCase();
    const canonical =
      USED_CONDITION_OPTIONS.find((opt) => opt.toLowerCase() === matchedLower) ?? null;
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
      let matchedOption: UsedKitOption | null = null;
      let matchedLen = 0;

      for (const opt of KIT_OPTIONS_SORTED) {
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

      // Проверяем, идёт ли следом через запятую ещё один известный чипс комплектации
      const commaMatch = /^\s*,\s*/.exec(tail);
      if (!commaMatch) break;

      const afterComma = tail.slice(commaMatch[0].length);
      const nextIsKnownKit = KIT_OPTIONS_SORTED.some((opt) => {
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

  const orderedKit = USED_KIT_OPTIONS.filter((opt) => detectedKitSet.has(opt));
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
 *
 * Пример: `Состояние: Отличное • Комплект: Коробка + кабель`
 * С ручным текстом: `Состояние: Отличное • Комплект: Коробка + кабель • царапина на рамке сверху`
 */
export function buildUsedComment(params: BuildUsedCommentParams): string {
  const cleanCondition = String(params.condition ?? '').trim();
  const rawKit = Array.isArray(params.kit) ? params.kit : [];

  // Сохраняем канонический порядок чипсов комплектации + любые нестандартные элементы без дублей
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
  for (const opt of USED_KIT_OPTIONS) {
    if (seenLower.has(opt.toLowerCase())) {
      canonicalKit.push(opt);
    }
  }
  for (const custom of normalizedKitInput) {
    if (!USED_KIT_OPTIONS.some((opt) => opt.toLowerCase() === custom.toLowerCase())) {
      canonicalKit.push(custom);
    }
  }

  const { manualText } = parseUsedComment(params.currentComment);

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
 * 1) Состояние (выбор одного)
 * 2) Комплектация (мультивыбор)
 * 3) АКБ % (быстрая подстановка в поле battery)
 */
export function UsedConditionChips({
  comment,
  onCommentChange,
  battery,
  onBatteryChange,
  batteryTrailingSlot,
}: UsedConditionChipsProps) {
  const parsed = useMemo(() => parseUsedComment(comment), [comment]);

  const handleToggleCondition = (grade: UsedConditionGrade) => {
    const nextCondition = parsed.condition === grade ? null : grade;
    const nextComment = buildUsedComment({
      condition: nextCondition,
      kit: parsed.kit,
      currentComment: comment,
    });
    onCommentChange(nextComment);
  };

  const handleToggleKit = (kitOption: UsedKitOption) => {
    const exists = parsed.kit.includes(kitOption);
    const nextKit = exists
      ? parsed.kit.filter((item) => item !== kitOption)
      : [...parsed.kit, kitOption];
    const nextComment = buildUsedComment({
      condition: parsed.condition,
      kit: nextKit,
      currentComment: comment,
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
        {/* Ряд 1: Состояние (выбор одного) */}
        <Box>
          <Group gap={5} mb={4} align="center">
            <Sparkles size={13} color="#D97706" />
            <Text size="xs" fw={700} c="dark.7">
              Состояние корпуса
            </Text>
          </Group>
          <Group gap="xs" wrap="wrap">
            {USED_CONDITION_OPTIONS.map((grade) => {
              const active = parsed.condition === grade;
              return (
                <Button
                  key={grade}
                  type="button"
                  size="compact-xs"
                  radius="xl"
                  variant={active ? 'filled' : 'default'}
                  color={active ? 'orange' : 'gray'}
                  leftSection={active ? <Check size={11} /> : undefined}
                  onClick={() => handleToggleCondition(grade)}
                >
                  {grade}
                </Button>
              );
            })}
          </Group>
        </Box>

        {/* Ряд 2: Комплектация (мультивыбор) */}
        <Box>
          <Group gap={5} mb={4} align="center">
            <PackageCheck size={13} color="#0D9488" />
            <Text size="xs" fw={700} c="dark.7">
              Комплектация (можно несколько)
            </Text>
          </Group>
          <Group gap="xs" wrap="wrap">
            {USED_KIT_OPTIONS.map((kitItem) => {
              const active = parsed.kit.includes(kitItem);
              return (
                <Button
                  key={kitItem}
                  type="button"
                  size="compact-xs"
                  radius="xl"
                  variant={active ? 'filled' : 'default'}
                  color={active ? 'teal' : 'gray'}
                  leftSection={active ? <Check size={11} /> : undefined}
                  onClick={() => handleToggleKit(kitItem)}
                >
                  {kitItem}
                </Button>
              );
            })}
          </Group>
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
