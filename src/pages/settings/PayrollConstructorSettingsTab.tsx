import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Badge,
  Box,
  Button,
  Divider,
  Group,
  NumberInput,
  Paper,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  ThemeIcon,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  Calculator,
  Coins,
  ExternalLink,
  Percent,
  RotateCcw,
  SlidersHorizontal,
  Users,
  Wrench,
} from 'lucide-react';
import { pushSpaHistoryUrl } from '../../hooks/useUrlEntityId';
import { useRepairStaffOptions } from '../../api/repairs';
import type { StaffProfile } from '../../api/types';
import { isOwnerOrAdminUser } from '../../core/rbac';
import {
  COMMISSION_MODE_LABELS,
  computeRepairOrderPayrollPreview,
  computeRuleCommissionKopeks,
  createDefaultPayrollRules,
  formatCategoryRuleBadge,
  loadStoredPayrollState,
  PAYROLL_STORAGE_KEY,
  PAYROLL_UPDATED_EVENT,
  resolveEffectiveStaffCategoryRule,
  saveStoredPayrollState,
  type CommissionMode,
  type PayrollCategoryKey,
  type PayrollRulesConfig,
  type StaffCategoryOverrideRule,
  type StaffPayrollOverride,
  type StoredPayrollStateV1,
} from '../../services/analytics/payrollRules';
import { formatMoney, fromKopeks, toKopeks } from '../../utils/format';

export interface PayrollConstructorSettingsTabProps {
  staff: StaffProfile;
}

const MODE_SELECT_DATA: Array<{ value: CommissionMode; label: string }> = [
  { value: 'percent_revenue', label: COMMISSION_MODE_LABELS.percent_revenue },
  { value: 'percent_margin', label: '% от чистой прибыли (минус себестоимость)' },
  { value: 'fixed_per_unit', label: COMMISSION_MODE_LABELS.fixed_per_unit },
];

const CATEGORY_COLORS: Record<PayrollCategoryKey, string> = {
  new_devices: 'blue',
  used_devices: 'indigo',
  accessories: 'teal',
  services: 'grape',
  repairs: 'orange',
};

const QUICK_PERCENT_PRESETS: Record<PayrollCategoryKey, readonly number[]> = {
  accessories: [10, 15, 20, 25],
  new_devices: [1, 2, 3, 5],
  used_devices: [3, 5, 7, 10],
  services: [20, 25, 30, 50],
  repairs: [30, 40, 50],
};

export function PayrollConstructorSettingsTab({ staff }: PayrollConstructorSettingsTabProps) {
  const canEdit = isOwnerOrAdminUser(staff);
  const staffOptionsQuery = useRepairStaffOptions(true);

  const [storedState, setStoredState] = useState<StoredPayrollStateV1>(() =>
    loadStoredPayrollState(),
  );

  // Песочница для мгновенной проверки формулы расчёта
  const [simDevicePrice, setSimDevicePrice] = useState<number>(80_000);
  const [simDeviceCost, setSimDeviceCost] = useState<number>(68_000);
  const [simAccessoryPrice, setSimAccessoryPrice] = useState<number>(3_000);
  const [simAccessoryCost, setSimAccessoryCost] = useState<number>(900);
  const [simRepairPrice, setSimRepairPrice] = useState<number>(7_000);
  const [simRepairPartsCost, setSimRepairPartsCost] = useState<number>(2_500);

  useEffect(() => {
    const sync = () => setStoredState(loadStoredPayrollState());
    const onStorage = (e: StorageEvent) => {
      if (e.key === PAYROLL_STORAGE_KEY) sync();
    };
    window.addEventListener('storage', onStorage);
    window.addEventListener(PAYROLL_UPDATED_EVENT, sync);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener(PAYROLL_UPDATED_EVENT, sync);
    };
  }, []);

  const updateRules = useCallback(
    (patcher: (prev: PayrollRulesConfig) => PayrollRulesConfig) => {
      setStoredState((prev) => {
        const next: StoredPayrollStateV1 = {
          ...prev,
          rules: patcher(prev.rules),
        };
        saveStoredPayrollState(next);
        return next;
      });
    },
    [],
  );

  const rules = storedState.rules;

  const updateCategoryRule = (
    catKey: PayrollCategoryKey,
    patch: { mode?: CommissionMode; value?: number },
  ) => {
    updateRules((prev) => {
      const prevCat = prev.categories[catKey];
      const nextMode = patch.mode ?? prevCat.mode;
      let nextVal = patch.value !== undefined ? patch.value : prevCat.value;
      if (patch.mode && patch.value === undefined) {
        if (nextMode !== 'fixed_per_unit' && nextVal > 100) {
          nextVal = catKey === 'new_devices' ? 2 : 10;
        } else if (
          nextMode === 'fixed_per_unit' &&
          prevCat.mode !== 'fixed_per_unit' &&
          nextVal <= 25
        ) {
          nextVal = 500;
        }
      }
      const nextDeductRepairParts =
        catKey === 'repairs' && patch.mode
          ? nextMode === 'percent_margin'
          : prev.deductRepairPartsCost;
      return {
        ...prev,
        deductRepairPartsCost: nextDeductRepairParts,
        categories: {
          ...prev.categories,
          [catKey]: {
            ...prevCat,
            mode: nextMode,
            value: nextVal,
          },
        },
      };
    });
  };

  const updateStaffPersonalOverride = (
    staffId: string,
    updater: (prevOv: StaffPayrollOverride) => StaffPayrollOverride,
  ) => {
    updateRules((prev) => {
      const current: StaffPayrollOverride = prev.staffOverrides[staffId] ?? {
        customShiftFixRate: null,
        commissionMultiplierPct: 100,
        excludedFromPayroll: false,
      };
      const updated = updater(current);
      const nextMap = { ...prev.staffOverrides };
      const hasCats =
        updated.categoryOverrides && Object.keys(updated.categoryOverrides).length > 0;
      if (
        updated.customShiftFixRate === null &&
        updated.commissionMultiplierPct === 100 &&
        !updated.excludedFromPayroll &&
        !hasCats &&
        (updated.customRepairSellerPercent === null ||
          updated.customRepairSellerPercent === undefined)
      ) {
        delete nextMap[staffId];
      } else {
        nextMap[staffId] = updated;
      }
      return {
        ...prev,
        staffOverrides: nextMap,
      };
    });
  };

  const setStaffCategoryPercent = (
    staffId: string,
    catKey: PayrollCategoryKey,
    rawVal: string | number,
  ) => {
    updateStaffPersonalOverride(staffId, (prevOv) => {
      const nextCats: Partial<Record<PayrollCategoryKey, StaffCategoryOverrideRule>> = {
        ...(prevOv.categoryOverrides ?? {}),
      };
      if (rawVal === '' || rawVal === null || rawVal === undefined) {
        delete nextCats[catKey];
      } else {
        const num = typeof rawVal === 'number' ? rawVal : Number(rawVal);
        if (Number.isFinite(num) && num >= 0) {
          const baseMode =
            rules.categories[catKey].mode === 'fixed_per_unit'
              ? 'percent_revenue'
              : rules.categories[catKey].mode;
          nextCats[catKey] = {
            mode:
              catKey === 'repairs' && rules.deductRepairPartsCost !== false
                ? 'percent_margin'
                : baseMode,
            value: Math.min(100, Math.max(0, num)),
          };
        }
      }
      return {
        ...prevOv,
        categoryOverrides: nextCats,
      };
    });
  };

  const handleResetDefaults = () => {
    updateRules(() => createDefaultPayrollRules());
    notifications.show({
      color: 'blue',
      title: 'Правила сброшены',
      message: 'Восстановлены стандартные ставки мотивации',
    });
  };

  const simulation = useMemo(() => {
    const devRule = resolveEffectiveStaffCategoryRule(rules, null, 'new_devices').rule;
    const accRule = resolveEffectiveStaffCategoryRule(rules, null, 'accessories').rule;
    const devPayK = computeRuleCommissionKopeks({
      rule: devRule,
      qty: simDevicePrice > 0 ? 1 : 0,
      revenueKopeks: toKopeks(simDevicePrice),
      costKopeks: toKopeks(simDeviceCost),
    });
    const accPayK = computeRuleCommissionKopeks({
      rule: accRule,
      qty: simAccessoryPrice > 0 ? 1 : 0,
      revenueKopeks: toKopeks(simAccessoryPrice),
      costKopeks: toKopeks(simAccessoryCost),
    });
    const repPreview = computeRepairOrderPayrollPreview({
      rules,
      grossRepairRub: simRepairPrice,
      partsPurchaseCostRub: simRepairPartsCost,
    });
    return {
      devPayRub: fromKopeks(devPayK),
      accPayRub: fromKopeks(accPayK),
      repPreview,
      sellerTotalWithShiftRub: fromKopeks(
        toKopeks(rules.shiftFixRate) + devPayK + accPayK + toKopeks(repPreview.sellerPayRub),
      ),
    };
  }, [
    rules,
    simDevicePrice,
    simDeviceCost,
    simAccessoryPrice,
    simAccessoryCost,
    simRepairPrice,
    simRepairPartsCost,
  ]);

  const staffRows = staffOptionsQuery.data ?? [];
  const repairDeductActive =
    Boolean(rules.deductRepairPartsCost) || rules.categories.repairs.mode === 'percent_margin';

  return (
    <Stack gap="md" data-testid="payroll-constructor-tab">
      {/* Шапка конструктора */}
      <Paper p="md" withBorder style={{ borderColor: '#E2E8F0', backgroundColor: '#FFFFFF' }}>
        <Group justify="space-between" align="center" wrap="wrap" gap="sm">
          <Group gap="sm" align="center" style={{ flex: '1 1 280px', minWidth: 0 }}>
            <ThemeIcon size={36} radius="md" variant="light" color="blue">
              <Coins size={20} />
            </ThemeIcon>
            <Box style={{ minWidth: 0 }}>
              <Group gap="xs" align="center" wrap="wrap">
                <Title order={4}>Конструктор зарплат и процентов</Title>
                <Badge color="teal" variant="light">
                  Сохраняется автоматически
                </Badge>
              </Group>
              <Text size="xs" c="dimmed" mt={2}>
                Настройте процент с продажи аксессуаров, техники (новой и Б/У), услуг и ремонтов
                (с автоматическим вычетом себестоимости запчастей), а также ставку за выход и
                персональные проценты сотрудников.
              </Text>
            </Box>
          </Group>

          <Group gap="xs" wrap="wrap">
            {canEdit && (
              <Button
                size="xs"
                variant="default"
                leftSection={<RotateCcw size={14} />}
                onClick={handleResetDefaults}
              >
                Сбросить к стандарту
              </Button>
            )}
            <Button
              size="xs"
              color="blue"
              leftSection={<ExternalLink size={14} />}
              onClick={() => {
                try {
                  window.localStorage.setItem('crm_analytics_active_tab', JSON.stringify('payroll'));
                } catch {
                  // ignore storage errors
                }
                pushSpaHistoryUrl('/analytics#analytics');
                window.dispatchEvent(new PopStateEvent('popstate'));
              }}
              data-testid="payroll-open-sheet-btn"
            >
              Открыть ведомость зарплат
            </Button>
          </Group>
        </Group>
      </Paper>

      {/* 1. Ставка за выход и общие правила */}
      <Paper p="md" withBorder style={{ borderColor: '#E2E8F0', backgroundColor: '#FFFFFF' }}>
        <Stack gap="sm">
          <Group gap={6} align="center">
            <SlidersHorizontal size={16} color="#2563EB" />
            <Text size="xs" fw={700} tt="uppercase" c="dimmed">
              1. Выход за смену и общие параметры ФОТ
            </Text>
          </Group>

          <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm" style={{ alignItems: 'end' }}>
            <NumberInput
              size="xs"
              label="Фикс за выход / смену (₽)"
              disabled={!canEdit}
              min={0}
              max={500_000}
              step={100}
              thousandSeparator=" "
              suffix=" ₽"
              value={rules.shiftFixRate}
              data-testid="payroll-shift-fix-input"
              onChange={(val) =>
                updateRules((prev) => ({
                  ...prev,
                  shiftFixRate: Math.max(0, typeof val === 'number' ? val : Number(val) || 0),
                }))
              }
            />

            <NumberInput
              size="xs"
              label="План выручки точки в месяц (₽)"
              disabled={!canEdit}
              min={0}
              max={500_000_000}
              step={50_000}
              thousandSeparator=" "
              suffix=" ₽"
              value={rules.monthlyPlanTargetRub}
              onChange={(val) =>
                updateRules((prev) => ({
                  ...prev,
                  monthlyPlanTargetRub: Math.max(
                    0,
                    typeof val === 'number' ? val : Number(val) || 0,
                  ),
                }))
              }
            />

            <NumberInput
              size="xs"
              label="Премия за выполнение плана (₽)"
              disabled={!canEdit}
              min={0}
              max={5_000_000}
              step={500}
              thousandSeparator=" "
              suffix=" ₽"
              value={rules.planCompletionBonusRub}
              onChange={(val) =>
                updateRules((prev) => ({
                  ...prev,
                  planCompletionBonusRub: Math.max(
                    0,
                    typeof val === 'number' ? val : Number(val) || 0,
                  ),
                }))
              }
            />
          </SimpleGrid>

          <Group gap="lg" wrap="wrap" pt={2}>
            <Switch
              size="xs"
              color="teal"
              disabled={!canEdit}
              checked={rules.deductRefunds}
              onChange={(e) => {
                const checked = e.currentTarget.checked;
                updateRules((prev) => ({ ...prev, deductRefunds: checked }));
              }}
              label="Вычитать возвраты товаров из комиссии продавца"
            />
            <Switch
              size="xs"
              color="blue"
              disabled={!canEdit}
              checked={rules.includeOwnerInPayroll}
              onChange={(e) => {
                const checked = e.currentTarget.checked;
                updateRules((prev) => ({ ...prev, includeOwnerInPayroll: checked }));
              }}
              label="Учитывать профиль Владельца в общей зарплатной ведомости"
            />
          </Group>
        </Stack>
      </Paper>

      {/* 2. Проценты от продаж: Аксессуары, Техника (новая и Б/У), Услуги */}
      <Paper p="md" withBorder style={{ borderColor: '#E2E8F0', backgroundColor: '#FFFFFF' }}>
        <Stack gap="sm">
          <Group gap={6} align="center">
            <Percent size={16} color="#0D9488" />
            <Text size="xs" fw={700} tt="uppercase" c="dimmed">
              2. Проценты с продаж аксессуаров, техники и услуг
            </Text>
          </Group>

          <SimpleGrid cols={{ base: 1, md: 2 }} spacing="sm">
            {(['accessories', 'new_devices', 'used_devices', 'services'] as const).map((catKey) => {
              const catRule = rules.categories[catKey];
              const isFixed = catRule.mode === 'fixed_per_unit';
              const presets = QUICK_PERCENT_PRESETS[catKey];

              return (
                <Paper
                  key={catKey}
                  p="sm"
                  radius="md"
                  withBorder
                  style={{ borderColor: '#E2E8F0', backgroundColor: '#F8FAFC' }}
                  data-testid={`payroll-cat-card-${catKey}`}
                >
                  <Stack gap={8}>
                    <Group justify="space-between" align="center" wrap="nowrap" gap="xs">
                      <Group gap={6} align="center" style={{ minWidth: 0 }}>
                        <Badge size="xs" color={CATEGORY_COLORS[catKey]} variant="light">
                          {catRule.shortLabel}
                        </Badge>
                        <Text size="xs" fw={700} lineClamp={1}>
                          {catRule.label}
                        </Text>
                      </Group>
                      <Badge
                        size="sm"
                        color={CATEGORY_COLORS[catKey]}
                        variant="outline"
                        className="tabular-nums"
                      >
                        {formatCategoryRuleBadge(catRule)}
                      </Badge>
                    </Group>

                    <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs" style={{ alignItems: 'end' }}>
                      <Select
                        size="xs"
                        label="Как считать"
                        disabled={!canEdit}
                        allowDeselect={false}
                        data={MODE_SELECT_DATA}
                        value={catRule.mode}
                        data-testid={`payroll-mode-${catKey}`}
                        onChange={(val) => {
                          if (val) updateCategoryRule(catKey, { mode: val as CommissionMode });
                        }}
                      />

                      <NumberInput
                        size="xs"
                        label={isFixed ? 'Сумма за 1 шт. (₽)' : 'Процент в ЗП (%)'}
                        disabled={!canEdit}
                        min={0}
                        max={isFixed ? 1_000_000 : 100}
                        step={isFixed ? 100 : 0.5}
                        decimalScale={isFixed ? 0 : 2}
                        thousandSeparator=" "
                        suffix={isFixed ? ' ₽' : '%'}
                        value={catRule.value}
                        data-testid={`payroll-value-${catKey}`}
                        onChange={(val) => {
                          const num = typeof val === 'number' ? val : Number(val) || 0;
                          const clamped = isFixed
                            ? Math.max(0, Math.min(1_000_000, num))
                            : Math.max(0, Math.min(100, num));
                          updateCategoryRule(catKey, { value: clamped });
                        }}
                      />
                    </SimpleGrid>

                    {canEdit && (
                      <Group gap={4} wrap="wrap">
                        <Text size="10px" c="dimmed">
                          Быстрый выбор %:
                        </Text>
                        {presets.map((pct) => (
                          <Button
                            key={pct}
                            size="compact-xs"
                            variant={
                              !isFixed && catRule.value === pct ? 'filled' : 'light'
                            }
                            color={CATEGORY_COLORS[catKey]}
                            onClick={() =>
                              updateCategoryRule(catKey, {
                                mode:
                                  catRule.mode === 'fixed_per_unit'
                                    ? 'percent_revenue'
                                    : catRule.mode,
                                value: pct,
                              })
                            }
                          >
                            {pct}%
                          </Button>
                        ))}
                      </Group>
                    )}
                  </Stack>
                </Paper>
              );
            })}
          </SimpleGrid>
        </Stack>
      </Paper>

      {/* 3. Ремонты: вычет себестоимости запчастей, % Мастеру и % Продавцу */}
      <Paper p="md" withBorder style={{ borderColor: '#FED7AA', backgroundColor: '#FFFBEB' }}>
        <Stack gap="sm">
          <Group justify="space-between" align="center" wrap="wrap" gap="xs">
            <Group gap={6} align="center">
              <Wrench size={16} color="#EA580C" />
              <Text size="xs" fw={700} tt="uppercase" c="orange.9">
                3. Зарплата за ремонт (Мастер-исполнитель и Продавец-приёмщик)
              </Text>
            </Group>

            <Badge color="orange" variant="light" className="tabular-nums">
              Мастер: {formatCategoryRuleBadge(
                resolveEffectiveStaffCategoryRule(rules, null, 'repairs').rule,
              )}
              {(rules.repairSellerPercent ?? 0) > 0
                ? ` · Продавец: ${rules.repairSellerPercent}%`
                : ''}
            </Badge>
          </Group>

          <Switch
            size="xs"
            color="orange"
            disabled={!canEdit}
            checked={repairDeductActive}
            data-testid="payroll-deduct-repair-parts-switch"
            onChange={(e) => {
              const checked = e.currentTarget.checked;
              updateRules((prev) => ({
                ...prev,
                deductRepairPartsCost: checked,
                repairSellerDeductPartsCost: checked,
                categories: {
                  ...prev.categories,
                  repairs: {
                    ...prev.categories.repairs,
                    mode: checked ? 'percent_margin' : 'percent_revenue',
                  },
                },
              }));
            }}
            label="Автоматически вычитать себестоимость запчастей из стоимости ремонта перед расчётом зарплаты"
          />

          <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm" style={{ alignItems: 'end' }}>
            <Select
              size="xs"
              label="База расчёта мастеру"
              disabled={!canEdit}
              allowDeselect={false}
              data={[
                {
                  value: 'percent_margin',
                  label: '% за вычетом себестоимости запчастей',
                },
                {
                  value: 'percent_revenue',
                  label: '% от полной суммы ремонта',
                },
                {
                  value: 'fixed_per_unit',
                  label: 'Фикс ₽ за закрытый ремонт',
                },
              ]}
              value={
                repairDeductActive && rules.categories.repairs.mode === 'percent_revenue'
                  ? 'percent_margin'
                  : rules.categories.repairs.mode
              }
              onChange={(val) => {
                if (!val) return;
                const mode = val as CommissionMode;
                updateRules((prev) => ({
                  ...prev,
                  deductRepairPartsCost: mode === 'percent_margin',
                  categories: {
                    ...prev.categories,
                    repairs: {
                      ...prev.categories.repairs,
                      mode,
                    },
                  },
                }));
              }}
            />

            <NumberInput
              size="xs"
              label={
                rules.categories.repairs.mode === 'fixed_per_unit'
                  ? 'Мастеру за ремонт (₽)'
                  : 'Процент мастеру за ремонт (%)'
              }
              disabled={!canEdit}
              min={0}
              max={rules.categories.repairs.mode === 'fixed_per_unit' ? 1_000_000 : 100}
              step={rules.categories.repairs.mode === 'fixed_per_unit' ? 100 : 1}
              decimalScale={rules.categories.repairs.mode === 'fixed_per_unit' ? 0 : 2}
              suffix={rules.categories.repairs.mode === 'fixed_per_unit' ? ' ₽' : '%'}
              value={rules.categories.repairs.value}
              data-testid="payroll-value-repairs-master"
              onChange={(val) => {
                const num = typeof val === 'number' ? val : Number(val) || 0;
                const isFix = rules.categories.repairs.mode === 'fixed_per_unit';
                updateCategoryRule('repairs', {
                  value: Math.max(0, Math.min(isFix ? 1_000_000 : 100, num)),
                });
              }}
            />

            <NumberInput
              size="xs"
              label="Процент продавцу за приём ремонта (%)"
              disabled={!canEdit}
              min={0}
              max={100}
              step={1}
              decimalScale={2}
              suffix="%"
              value={rules.repairSellerPercent ?? 0}
              data-testid="payroll-value-repairs-seller"
              onChange={(val) => {
                const num = typeof val === 'number' ? val : Number(val) || 0;
                updateRules((prev) => ({
                  ...prev,
                  repairSellerPercent: Math.max(0, Math.min(100, num)),
                }));
              }}
            />
          </SimpleGrid>

          {canEdit && (
            <Group gap={6} wrap="wrap">
              <Text size="11px" c="dimmed">
                Быстрые пресеты мастеру:
              </Text>
              {[30, 40, 50].map((pct) => (
                <Button
                  key={pct}
                  size="compact-xs"
                  color="orange"
                  variant={
                    rules.categories.repairs.mode !== 'fixed_per_unit' &&
                    rules.categories.repairs.value === pct
                      ? 'filled'
                      : 'light'
                  }
                  onClick={() =>
                    updateRules((prev) => ({
                      ...prev,
                      deductRepairPartsCost: true,
                      categories: {
                        ...prev.categories,
                        repairs: {
                          ...prev.categories.repairs,
                          mode: 'percent_margin',
                          value: pct,
                        },
                      },
                    }))
                  }
                >
                  {pct}% (минус запчасти)
                </Button>
              ))}
            </Group>
          )}
        </Stack>
      </Paper>

      {/* 4. Персональные проценты по сотрудникам */}
      {staffRows.length > 0 && (
        <Paper p="md" withBorder style={{ borderColor: '#E2E8F0', backgroundColor: '#FFFFFF' }}>
          <Stack gap="sm">
            <Group justify="space-between" align="center" wrap="wrap" gap="xs">
              <Group gap={6} align="center">
                <Users size={16} color="#4F46E5" />
                <Text size="xs" fw={700} tt="uppercase" c="dimmed">
                  4. Индивидуальные ставки по сотрудникам ({staffRows.length})
                </Text>
              </Group>
              <Text size="11px" c="dimmed">
                Оставьте пустым, чтобы действовал общий процент из блоков выше
              </Text>
            </Group>

            <Stack gap="xs">
              {staffRows.map((member) => {
                const ov = rules.staffOverrides[member.id];
                const accOv = ov?.categoryOverrides?.accessories?.value;
                const devOv = ov?.categoryOverrides?.new_devices?.value;
                const repOv = ov?.categoryOverrides?.repairs?.value;
                const repSellerOv = ov?.customRepairSellerPercent;

                return (
                  <Paper
                    key={member.id}
                    p="xs"
                    radius="sm"
                    withBorder
                    style={{ borderColor: '#E2E8F0', backgroundColor: '#F8FAFC' }}
                  >
                    <Stack gap={6}>
                      <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                        <Group gap={6} align="center">
                          <Text size="xs" fw={700}>
                            {member.fullName}
                          </Text>
                          <Badge size="xs" variant="light" color="gray">
                            {({ owner: 'Владелец', manager: 'Управляющий', admin: 'Администратор', seller: 'Продавец', master: 'Мастер' } as Record<string, string>)[member.role.toLowerCase()] || member.role}
                          </Badge>
                        </Group>

                        <Switch
                          size="xs"
                          color="teal"
                          disabled={!canEdit}
                          checked={!ov?.excludedFromPayroll}
                          onChange={(e) => {
                            const active = e.currentTarget.checked;
                            updateStaffPersonalOverride(member.id, (prev) => ({
                              ...prev,
                              excludedFromPayroll: !active,
                            }));
                          }}
                          label={ov?.excludedFromPayroll ? 'Скрыт из ФОТ' : 'В ведомости ЗП'}
                        />
                      </Group>

                      <SimpleGrid
                        cols={{ base: 2, sm: 5 }}
                        spacing="xs"
                        style={{ alignItems: 'end' }}
                      >
                        <NumberInput
                          size="xs"
                          label="Выход (₽)"
                          placeholder={`${rules.shiftFixRate} ₽`}
                          disabled={!canEdit}
                          min={0}
                          max={500_000}
                          thousandSeparator=" "
                          value={ov?.customShiftFixRate ?? ''}
                          onChange={(val) =>
                            updateStaffPersonalOverride(member.id, (prev) => ({
                              ...prev,
                              customShiftFixRate:
                                val === '' || val === null || val === undefined
                                  ? null
                                  : Math.max(0, Number(val) || 0),
                            }))
                          }
                        />

                        <NumberInput
                          size="xs"
                          label="Аксессуары (%)"
                          placeholder={`${rules.categories.accessories.value}%`}
                          disabled={!canEdit}
                          min={0}
                          max={100}
                          decimalScale={2}
                          suffix="%"
                          value={accOv ?? ''}
                          onChange={(val) => setStaffCategoryPercent(member.id, 'accessories', val)}
                        />

                        <NumberInput
                          size="xs"
                          label="Техника (%)"
                          placeholder={formatCategoryRuleBadge(rules.categories.new_devices)}
                          disabled={!canEdit}
                          min={0}
                          max={100}
                          decimalScale={2}
                          suffix="%"
                          value={devOv ?? ''}
                          onChange={(val) => setStaffCategoryPercent(member.id, 'new_devices', val)}
                        />

                        <NumberInput
                          size="xs"
                          label="Ремонт мастер (%)"
                          placeholder={`${rules.categories.repairs.value}%`}
                          disabled={!canEdit}
                          min={0}
                          max={100}
                          decimalScale={2}
                          suffix="%"
                          value={repOv ?? ''}
                          onChange={(val) => setStaffCategoryPercent(member.id, 'repairs', val)}
                        />

                        <NumberInput
                          size="xs"
                          label="Приём ремонта (%)"
                          placeholder={`${rules.repairSellerPercent ?? 0}%`}
                          disabled={!canEdit}
                          min={0}
                          max={100}
                          decimalScale={2}
                          suffix="%"
                          value={repSellerOv ?? ''}
                          onChange={(val) =>
                            updateStaffPersonalOverride(member.id, (prev) => ({
                              ...prev,
                              customRepairSellerPercent:
                                val === '' || val === null || val === undefined
                                  ? null
                                  : Math.max(0, Math.min(100, Number(val) || 0)),
                            }))
                          }
                        />
                      </SimpleGrid>
                    </Stack>
                  </Paper>
                );
              })}
            </Stack>
          </Stack>
        </Paper>
      )}

      {/* 5. Живой калькулятор-проверка расчёта */}
      <Paper p="md" withBorder style={{ borderColor: '#BFDBFE', backgroundColor: '#EFF6FF' }}>
        <Stack gap="sm">
          <Group gap={6} align="center">
            <Calculator size={16} color="#2563EB" />
            <Text size="xs" fw={700} tt="uppercase" c="blue.9">
              5. Проверка расчёта на примере смены и ремонта
            </Text>
          </Group>

          <SimpleGrid cols={{ base: 2, sm: 3, md: 6 }} spacing="xs" style={{ alignItems: 'end' }}>
            <NumberInput
              size="xs"
              label="Продажа техники (₽)"
              thousandSeparator=" "
              min={0}
              value={simDevicePrice}
              onChange={(v) => setSimDevicePrice(Math.max(0, Number(v) || 0))}
            />
            <NumberInput
              size="xs"
              label="Закуп техники (₽)"
              thousandSeparator=" "
              min={0}
              value={simDeviceCost}
              onChange={(v) => setSimDeviceCost(Math.max(0, Number(v) || 0))}
            />
            <NumberInput
              size="xs"
              label="Аксессуар (₽)"
              thousandSeparator=" "
              min={0}
              value={simAccessoryPrice}
              onChange={(v) => setSimAccessoryPrice(Math.max(0, Number(v) || 0))}
            />
            <NumberInput
              size="xs"
              label="Закуп акс. (₽)"
              thousandSeparator=" "
              min={0}
              value={simAccessoryCost}
              onChange={(v) => setSimAccessoryCost(Math.max(0, Number(v) || 0))}
            />
            <NumberInput
              size="xs"
              label="Сумма ремонта (₽)"
              thousandSeparator=" "
              min={0}
              value={simRepairPrice}
              onChange={(v) => setSimRepairPrice(Math.max(0, Number(v) || 0))}
            />
            <NumberInput
              size="xs"
              label="Закуп запчасти (₽)"
              thousandSeparator=" "
              min={0}
              value={simRepairPartsCost}
              onChange={(v) => setSimRepairPartsCost(Math.max(0, Number(v) || 0))}
            />
          </SimpleGrid>

          <Divider color="#BFDBFE" />

          <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="xs">
            <Paper p="xs" radius="sm" style={{ backgroundColor: '#FFFFFF' }}>
              <Text size="11px" c="dimmed">
                Продавцу за смену + продажи + приём ремонта:
              </Text>
              <Text size="md" fw={800} c="blue.8" className="tabular-nums">
                {formatMoney(simulation.sellerTotalWithShiftRub)}
              </Text>
              <Text size="10px" c="dimmed" className="tabular-nums">
                Выход {formatMoney(rules.shiftFixRate)} + техника{' '}
                {formatMoney(simulation.devPayRub)} + акс. {formatMoney(simulation.accPayRub)}
                {simulation.repPreview.sellerPayRub > 0
                  ? ` + приём ремонта ${formatMoney(simulation.repPreview.sellerPayRub)}`
                  : ''}
              </Text>
            </Paper>

            <Paper p="xs" radius="sm" style={{ backgroundColor: '#FFFFFF' }}>
              <Text size="11px" c="dimmed">
                Чистая база ремонта (минус запчасти):
              </Text>
              <Text size="md" fw={800} c="teal.8" className="tabular-nums">
                {formatMoney(simulation.repPreview.netAfterPartsRub)}
              </Text>
              <Text size="10px" c="dimmed" className="tabular-nums">
                Ремонт {formatMoney(simRepairPrice)} − запчасти{' '}
                {formatMoney(simRepairPartsCost)}
              </Text>
            </Paper>

            <Paper p="xs" radius="sm" style={{ backgroundColor: '#FFFFFF' }}>
              <Text size="11px" c="dimmed">
                Мастеру в зарплату за этот ремонт:
              </Text>
              <Text size="md" fw={800} c="orange.8" className="tabular-nums">
                {formatMoney(simulation.repPreview.masterPayRub)}
              </Text>
              <Text size="10px" c="dimmed" className="tabular-nums">
                Ставка: {simulation.repPreview.masterRuleBadge}
              </Text>
            </Paper>
          </SimpleGrid>
        </Stack>
      </Paper>
    </Stack>
  );
}
