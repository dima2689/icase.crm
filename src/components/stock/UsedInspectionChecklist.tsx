import { Alert, Badge, Box, Button, Checkbox, Group, Paper, Stack, Text } from '@mantine/core';
import { AlertTriangle, CheckCheck, ShieldAlert } from 'lucide-react';

export type UsedInspectionStatus = 'unchecked' | 'ok' | 'defect';

export type UsedInspectionItemId =
  | 'fmi_off'
  | 'factory_reset'
  | 'imei_match'
  | 'biometrics'
  | 'display_truetone'
  | 'cameras'
  | 'microphones'
  | 'speakers'
  | 'charging'
  | 'connectivity'
  | 'sensors_buttons';

export interface UsedInspectionItemDef {
  id: UsedInspectionItemId;
  label: string;
  critical: boolean;
  /** Требует строго ручного нажатия OK (не проставляется кнопкой «Отметить все как OK») */
  requiresExplicitConfirm: boolean;
}

export const USED_INSPECTION_ITEMS: readonly UsedInspectionItemDef[] = [
  // Критичные проверки (обязательные перед выкупом Б/У)
  {
    id: 'fmi_off',
    label: 'FMI Off / Выход из iCloud (Google-аккаунта)',
    critical: true,
    requiresExplicitConfirm: true,
  },
  {
    id: 'factory_reset',
    label: 'Сброс до заводских настроек',
    critical: true,
    requiresExplicitConfirm: false,
  },
  {
    id: 'imei_match',
    label: 'Сверка IMEI в настройках и на лотке/корпусе',
    critical: true,
    requiresExplicitConfirm: true,
  },
  // Технические проверки
  {
    id: 'biometrics',
    label: 'Face ID / Touch ID',
    critical: false,
    requiresExplicitConfirm: false,
  },
  {
    id: 'display_truetone',
    label: 'True Tone / Экран (засветы, битые пиксели)',
    critical: false,
    requiresExplicitConfirm: false,
  },
  {
    id: 'cameras',
    label: 'Камеры (0.5x / 1x / 3x + фокус)',
    critical: false,
    requiresExplicitConfirm: false,
  },
  {
    id: 'microphones',
    label: 'Микрофоны (диктофон + запись видео)',
    critical: false,
    requiresExplicitConfirm: false,
  },
  {
    id: 'speakers',
    label: 'Динамики (разговорный + полифония)',
    critical: false,
    requiresExplicitConfirm: false,
  },
  {
    id: 'charging',
    label: 'Зарядка (кабель + MagSafe / беспроводная)',
    critical: false,
    requiresExplicitConfirm: false,
  },
  {
    id: 'connectivity',
    label: 'Связь (SIM / eSIM / Wi-Fi / Bluetooth)',
    critical: false,
    requiresExplicitConfirm: false,
  },
  {
    id: 'sensors_buttons',
    label: 'Датчик приближения и кнопки',
    critical: false,
    requiresExplicitConfirm: false,
  },
] as const;

export type UsedInspectionState = Record<UsedInspectionItemId, UsedInspectionStatus>;

export function createInitialInspectionState(): UsedInspectionState {
  return {
    fmi_off: 'unchecked',
    factory_reset: 'unchecked',
    imei_match: 'unchecked',
    biometrics: 'unchecked',
    display_truetone: 'unchecked',
    cameras: 'unchecked',
    microphones: 'unchecked',
    speakers: 'unchecked',
    charging: 'unchecked',
    connectivity: 'unchecked',
    sensors_buttons: 'unchecked',
  };
}

/**
 * Проставляет «OK» всем техническим пунктам (и сбросу настроек, если он ещё не отмечен как дефект),
 * оставляя критичные ручные проверки `FMI Off` и `Сверка IMEI` для явного подтверждения продавцом.
 */
export function markTechnicalInspectionItemsOk(
  prev: UsedInspectionState,
): UsedInspectionState {
  const next: UsedInspectionState = { ...prev };
  for (const item of USED_INSPECTION_ITEMS) {
    if (item.requiresExplicitConfirm) {
      continue;
    }
    if (next[item.id] !== 'defect') {
      next[item.id] = 'ok';
    }
  }
  return next;
}

export interface UsedInspectionValidationResult {
  isValidWithoutOverride: boolean;
  hasCriticalWarning: boolean;
  fmiNotConfirmed: boolean;
  unconfirmedCriticalIds: UsedInspectionItemId[];
  unconfirmedCriticalLabels: string[];
  checkedCount: number;
  totalCount: number;
  defectCount: number;
  defectIds: UsedInspectionItemId[];
  defectLabels: string[];
  warningMessage: string;
}

/**
 * Чистая функция валидации чек-листа Б/У:
 * возвращает предупреждение, если хотя бы один критичный пункт (в первую очередь FMI Off) не имеет статуса `ok`.
 */
export function getInspectionValidation(
  state: Partial<UsedInspectionState> | null | undefined,
): UsedInspectionValidationResult {
  const safeState = state ?? {};
  const unconfirmedCriticalIds: UsedInspectionItemId[] = [];
  const unconfirmedCriticalLabels: string[] = [];
  const defectIds: UsedInspectionItemId[] = [];
  const defectLabels: string[] = [];
  let checkedCount = 0;

  for (const item of USED_INSPECTION_ITEMS) {
    const st: UsedInspectionStatus = safeState[item.id] ?? 'unchecked';
    if (st === 'ok' || st === 'defect') {
      checkedCount += 1;
    }
    if (st === 'defect') {
      defectIds.push(item.id);
      defectLabels.push(item.label);
    }
    if (item.critical && st !== 'ok') {
      unconfirmedCriticalIds.push(item.id);
      unconfirmedCriticalLabels.push(item.label);
    }
  }

  const fmiNotConfirmed = (safeState.fmi_off ?? 'unchecked') !== 'ok';
  const hasCriticalWarning = unconfirmedCriticalIds.length > 0;

  const warningMessage = fmiNotConfirmed
    ? 'Внимание: не подтверждён выход из iCloud / FMI Off! Убедитесь, что устройство отвязано перед выкупом'
    : hasCriticalWarning
      ? `Внимание: не подтверждены обязательные проверки перед выкупом (${unconfirmedCriticalLabels.join(', ')})`
      : '';

  return {
    isValidWithoutOverride: !hasCriticalWarning,
    hasCriticalWarning,
    fmiNotConfirmed,
    unconfirmedCriticalIds,
    unconfirmedCriticalLabels,
    checkedCount,
    totalCount: USED_INSPECTION_ITEMS.length,
    defectCount: defectIds.length,
    defectIds,
    defectLabels,
    warningMessage,
  };
}

export function getInspectionDefectLabels(
  state: Partial<UsedInspectionState> | null | undefined,
): string[] {
  return getInspectionValidation(state).defectLabels;
}

/**
 * Формирует строку результатов диагностики чек-листа для Акта выкупа (`pdfme`).
 */
export function formatInspectionSummaryForAct(
  state: Partial<UsedInspectionState> | null | undefined,
  extraNotes?: string | null,
): string {
  const v = getInspectionValidation(state);
  const parts: string[] = [];

  if (v.defectLabels.length > 0) {
    parts.push(`Дефекты по чек-листу: ${v.defectLabels.join(', ')}`);
  } else if (v.checkedCount > 0) {
    parts.push(`Диагностика ${v.checkedCount}/${v.totalCount} OK, дефектов по чек-листу не выявлено`);
  }

  if (!v.fmiNotConfirmed) {
    parts.push('FMI Off / iCloud отвязан');
  }

  const cleanExtra = String(extraNotes ?? '').trim();
  if (cleanExtra) {
    parts.push(cleanExtra);
  }

  return parts.length > 0 ? parts.join(' • ') : 'Дефектов по чек-листу не выявлено';
}

function trimSeparators(raw: string): string {
  return raw
    .replace(/^[\s•·;|—–-]+/, '')
    .replace(/[\s•·;|—–-]+$/, '')
    .trim();
}

/**
 * Аккуратно синхронизирует сегмент `Дефекты: ...` внутри комментария Б/У устройства,
 * сохраняя сегменты `Состояние: ...`, `Комплект: ...` и любую ручную приписку пользователя.
 */
export function syncInspectionDefectsIntoComment(
  currentComment: string | null | undefined,
  state: Partial<UsedInspectionState> | null | undefined,
): string {
  const source = String(currentComment ?? '').trim();
  const defectLabels = getInspectionDefectLabels(state);

  // Удаляем только предыдущий авто-сегмент «Дефекты: ...» до разделителя «•» / «·» / «;» / «|»
  const defectSegmentRegex = /(?:^|[\s•·;|]+)?Дефекты:\s*[^•·;|]+/i;
  let withoutDefects = source;
  const match = defectSegmentRegex.exec(withoutDefects);
  if (match) {
    const before = trimSeparators(withoutDefects.slice(0, match.index));
    const after = trimSeparators(withoutDefects.slice(match.index + match[0].length));
    withoutDefects = [before, after].filter(Boolean).join(' • ');
  } else {
    withoutDefects = trimSeparators(withoutDefects);
  }

  if (defectLabels.length === 0) {
    return withoutDefects;
  }

  const defectsChunk = `Дефекты: ${defectLabels.join(', ')}`;
  return [withoutDefects, defectsChunk].filter(Boolean).join(' • ');
}

export interface UsedInspectionChecklistProps {
  value: UsedInspectionState;
  onChange: (nextState: UsedInspectionState) => void;
  /** Показывать ли красный блокирующий Alert при попытке сохранения без подтверждения FMI Off / критичных пунктов */
  showWarningAlert?: boolean;
  /** Флаг явного подтверждения «Подтверждаю выкуп несмотря на предупреждение» */
  overrideConfirmed?: boolean;
  onOverrideConfirmedChange?: (confirmed: boolean) => void;
  compact?: boolean;
}

const STATUS_BUTTONS: ReadonlyArray<{
  status: UsedInspectionStatus;
  shortLabel: string;
  color: string;
}> = [
  { status: 'unchecked', shortLabel: 'Не пров.', color: 'gray' },
  { status: 'ok', shortLabel: 'OK', color: 'teal' },
  { status: 'defect', shortLabel: 'Дефект', color: 'red' },
];

export function UsedInspectionChecklist({
  value,
  onChange,
  showWarningAlert = false,
  overrideConfirmed = false,
  onOverrideConfirmedChange,
  compact = false,
}: UsedInspectionChecklistProps) {
  const validation = getInspectionValidation(value);

  const handleSetStatus = (id: UsedInspectionItemId, nextStatus: UsedInspectionStatus) => {
    onChange({
      ...value,
      [id]: nextStatus,
    });
  };

  const handleMarkTechnicalOk = () => {
    onChange(markTechnicalInspectionItemsOk(value));
  };

  const criticalItems = USED_INSPECTION_ITEMS.filter((item) => item.critical);
  const technicalItems = USED_INSPECTION_ITEMS.filter((item) => !item.critical);

  const shouldRenderAlert =
    validation.hasCriticalWarning && (showWarningAlert || value.fmi_off === 'defect');

  const renderItemRow = (item: UsedInspectionItemDef) => {
    const currentStatus: UsedInspectionStatus = value[item.id] ?? 'unchecked';
    const isMissingCritical = item.critical && showWarningAlert && currentStatus !== 'ok';

    return (
      <Box
        key={item.id}
        data-testid={`inspection-row-${item.id}`}
        p={compact ? 6 : 8}
        style={{
          borderRadius: 8,
          backgroundColor:
            currentStatus === 'defect'
              ? '#FEF2F2'
              : currentStatus === 'ok'
                ? '#F0FDF4'
                : isMissingCritical
                  ? '#FFF1F2'
                  : '#FFFFFF',
          border: `1px solid ${
            currentStatus === 'defect'
              ? '#FECACA'
              : currentStatus === 'ok'
                ? '#BBF7D0'
                : isMissingCritical
                  ? '#FDA4AF'
                  : '#E2E8F0'
          }`,
        }}
      >
        <Group justify="space-between" align="center" gap={6} wrap="wrap">
          <Group gap={6} align="center" wrap="wrap" style={{ flex: '1 1 170px', minWidth: 0 }}>
            <Text size="xs" fw={item.critical ? 700 : 500} c="#0F172A" style={{ lineHeight: 1.25 }}>
              {item.label}
            </Text>
            {item.critical && (
              <Badge size="xs" color="red" variant="light">
                Обязательно
              </Badge>
            )}
          </Group>

          <Group gap={4} wrap="nowrap" style={{ flexShrink: 0 }}>
            {STATUS_BUTTONS.map((btn) => {
              const active = currentStatus === btn.status;
              return (
                <Button
                  key={btn.status}
                  type="button"
                  size="compact-xs"
                  radius="xl"
                  color={btn.color}
                  variant={active ? 'filled' : 'light'}
                  aria-pressed={active}
                  data-testid={`inspection-${item.id}-${btn.status}`}
                  onClick={() => handleSetStatus(item.id, btn.status)}
                  styles={{
                    root: {
                      paddingInline: 8,
                      fontWeight: active ? 700 : 500,
                    },
                  }}
                >
                  {btn.shortLabel}
                </Button>
              );
            })}
          </Group>
        </Group>
      </Box>
    );
  };

  return (
    <Paper
      p={compact ? 'xs' : 'sm'}
      radius="md"
      data-testid="used-inspection-checklist"
      style={{
        backgroundColor: '#F8FAFC',
        border: '1px solid #CBD5E1',
      }}
    >
      <Stack gap={8}>
        <Group justify="space-between" align="center" gap="xs" wrap="wrap">
          <Group gap={6} align="center" wrap="wrap">
            <ShieldAlert size={15} color="#DC2626" />
            <Text size="xs" fw={700} c="#0F172A">
              Чек-лист диагностики Б/У
            </Text>
            <Badge
              size="sm"
              variant="light"
              color={
                validation.defectCount > 0
                  ? 'red'
                  : validation.checkedCount === validation.totalCount
                    ? 'teal'
                    : 'blue'
              }
              className="tabular-nums"
              data-testid="inspection-progress-badge"
            >
              Проверено {validation.checkedCount}/{validation.totalCount} • Дефектов:{' '}
              {validation.defectCount}
            </Badge>
          </Group>

          <Button
            type="button"
            size="compact-xs"
            variant="light"
            color="teal"
            leftSection={<CheckCheck size={13} />}
            data-testid="inspection-mark-all-ok"
            onClick={handleMarkTechnicalOk}
          >
            Отметить все как OK
          </Button>
        </Group>

        <Text size="11px" c="dimmed" style={{ lineHeight: 1.3 }}>
          Кнопка «Отметить все как OK» заполняет технические тесты; <b>FMI Off / iCloud</b> и{' '}
          <b>Сверку IMEI</b> продавец подтверждает вручную.
        </Text>

        {/* Критичные пункты */}
        <Stack gap={5}>
          <Text size="11px" fw={700} c="red.8" tt="uppercase">
            Критичные проверки безопасности
          </Text>
          {criticalItems.map(renderItemRow)}
        </Stack>

        {/* Технические пункты */}
        <Stack gap={5}>
          <Text size="11px" fw={700} c="dimmed" tt="uppercase">
            Техническая проверка узлов
          </Text>
          {technicalItems.map(renderItemRow)}
        </Stack>

        {shouldRenderAlert && (
          <Alert
            color="red"
            variant="light"
            radius="md"
            icon={<AlertTriangle size={18} />}
            title="Требуется подтверждение отвязки аккаунта"
            data-testid="inspection-fmi-alert"
          >
            <Stack gap={8}>
              <Text size="xs" fw={600} c="red.9" style={{ lineHeight: 1.35 }}>
                {validation.warningMessage}
              </Text>
              {onOverrideConfirmedChange && (
                <Checkbox
                  size="xs"
                  color="red"
                  checked={overrideConfirmed}
                  onChange={(event) => onOverrideConfirmedChange(event.currentTarget.checked)}
                  data-testid="inspection-override-checkbox"
                  label={
                    <Text size="xs" fw={700} c="red.9">
                      Подтверждаю выкуп несмотря на предупреждение
                    </Text>
                  }
                />
              )}
            </Stack>
          </Alert>
        )}
      </Stack>
    </Paper>
  );
}
