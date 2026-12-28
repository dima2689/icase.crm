import { useEffect, useMemo, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  ActionIcon,
  Alert,
  Anchor,
  Autocomplete,
  Badge,
  Box,
  Button,
  Checkbox,
  CopyButton,
  Group,
  Image,
  Loader,
  Paper,
  ScrollArea,
  SegmentedControl,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  AlertCircle,
  AlertTriangle,
  Calendar,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  Droplets,
  Eye,
  EyeOff,
  KeyRound,
  Pencil,
  Phone,
  Plus,
  Printer,
  RotateCcw,
  ShieldCheck,
  Trash2,
  User,
  Wrench,
  X,
  ZoomIn,
} from 'lucide-react';
import { Controller, useForm } from 'react-hook-form';
import { useShopSettings } from '../../api/pos';
import {
  useAddRepairPart,
  useAddRepairWork,
  useAvailableServiceParts,
  useCompleteRepair,
  useDeleteRepairWork,
  useRepairDetails,
  useReturnRepairPart,
  useServicePriceCatalog,
  useUpdateRepairStatus,
} from '../../api/repairs';
import {
  REPAIR_STATUS_META,
  type RepairRecord,
  type RepairStatusKey,
  type SalePaymentPayload,
  type ShiftRecord,
  type StaffProfile,
  type StorePoint,
} from '../../api/types';
import { isOwnerOrAdminUser, usePermissions } from '../../auth/permissions';
import { MessengerActionMenu } from '../../components/MessengerActionMenu';
import {
  getVisibleDictionaryItems,
  getVisibleDictionaryLabels,
  useModuleConfig,
} from '../../core/config';
import {
  MoneyInput,
  SafeDrawer,
  SafeModal,
  SafeMultiSelect,
  SafeNumberInput,
  SafeSelect,
} from '../../core/ui';
import {
  NO_POWER_CONDITION_CHIP,
  parseRepairRecordToIntakeSnapshot,
  PASSCODE_NOT_PROVIDED_LABEL,
  WATER_DAMAGE_CHIP,
} from '../../features/repairs/utils/repairIntakeCodec';
import { useResponsive } from '../../hooks/useResponsive';
import {
  repairToIntakeActPrintData,
  repairToWarrantyPrintData,
} from '../../services/printing/presets';
import { printByTemplateType, printRepairActA4 } from '../../services/printing/printEngine';
import { useServicesCatalog } from '../../services/servicesCatalog';
import {
  formatDateTime,
  formatMoney,
  fromKopeks,
  generateUuid,
  toKopeks,
} from '../../utils/format';
import {
  createCompleteRepairSchema,
  type CompleteRepairFormValues,
  type RepairPaymentMode,
} from '../../validators/repair.schema';
import { EditRepairModal } from './CreateRepairModal';

const WORKFLOW_STATUS_OPTIONS: Array<{
  value: Exclude<RepairStatusKey, 'done' | 'cancel'>;
  label: string;
}> = [
  { value: 'new', label: 'Принят' },
  { value: 'diag', label: 'Диагностика' },
  { value: 'approve', label: 'Согласование' },
  { value: 'work', label: 'В работе' },
  { value: 'parts', label: 'Ждёт запчасть' },
  { value: 'ready', label: 'Готов к выдаче' },
];

export interface RepairDetailsDrawerProps {
  repairId: string | null;
  fallbackRepair: RepairRecord | null;
  onClose: () => void;
  staff: StaffProfile;
  points: StorePoint[];
  currentShift: ShiftRecord | null;
  onRequestOpenShift: () => void;
  pastRepairs?: readonly RepairRecord[];
}

export function RepairDetailsDrawer({
  repairId,
  fallbackRepair,
  onClose,
  staff,
  points,
  currentShift,
  onRequestOpenShift,
  pastRepairs = [],
}: RepairDetailsDrawerProps) {
  const { isMobile } = useResponsive();
  const shopSettingsQuery = useShopSettings();

  const detailsQuery = useRepairDetails(repairId, points);
  const repair = detailsQuery.data ?? fallbackRepair;

  const repairPoint = useMemo(
    () => points.find((p) => p.id === repair?.pointId) ?? points[0] ?? null,
    [points, repair?.pointId],
  );

  const { config: moduleConfig, addOption } = useModuleConfig();
  const repairsCfg = moduleConfig.repairs;

  const serviceCatalogQuery = useServicePriceCatalog();
  const { activeServices: localCatalogServices } = useServicesCatalog();
  const [pickedCatalogIds, setPickedCatalogIds] = useState<string[]>([]);
  const [saveCustomWorkToCatalog, setSaveCustomWorkToCatalog] = useState<boolean>(true);
  const [editingWorkId, setEditingWorkId] = useState<number | null>(null);
  const [editingWorkPrice, setEditingWorkPrice] = useState<number>(0);

  const mergedRepairCatalog = useMemo(() => {
    const list: Array<{ id: string; name: string; price: number; dbId: string | null }> = [];
    const seen = new Set<string>();
    for (const cfgSvc of getVisibleDictionaryItems(repairsCfg.dictionaries.services)) {
      const key = cfgSvc.label.trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      list.push({
        id: `cfg:${cfgSvc.id}`,
        name: cfgSvc.label.trim(),
        price: cfgSvc.price,
        dbId: null,
      });
    }
    for (const svc of localCatalogServices) {
      const key = svc.name.trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      list.push({ id: `local:${svc.id}`, name: svc.name, price: svc.price, dbId: null });
    }
    for (const dbSvc of serviceCatalogQuery.data ?? []) {
      const key = dbSvc.name.trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      list.push({ id: `db:${dbSvc.id}`, name: dbSvc.name, price: dbSvc.price, dbId: dbSvc.id });
    }
    return list;
  }, [repairsCfg.dictionaries.services, localCatalogServices, serviceCatalogQuery.data]);

  const availablePartsQuery = useAvailableServiceParts(repairPoint);

  const updateStatusMutation = useUpdateRepairStatus();
  const addWorkMutation = useAddRepairWork();
  const deleteWorkMutation = useDeleteRepairWork();
  const addPartMutation = useAddRepairPart();
  const returnPartMutation = useReturnRepairPart();

  const [diagnosisDraft, setDiagnosisDraft] = useState('');
  const [workName, setWorkName] = useState('');
  const [workPrice, setWorkPrice] = useState<number>(0);
  const [selectedPartProductId, setSelectedPartProductId] = useState<string | null>(null);
  const [partPriceMode, setPartPriceMode] = useState<'retail' | 'included'>('retail');
  const [previewPhotoUrl, setPreviewPhotoUrl] = useState<string | null>(null);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [editIntakeOpen, setEditIntakeOpen] = useState(false);
  const [passcodeRevealed, setPasscodeRevealed] = useState(false);
  const [printingAct, setPrintingAct] = useState(false);
  const [printingWarranty, setPrintingWarranty] = useState(false);

  useEffect(() => {
    setDiagnosisDraft(repair?.diagnosis ?? '');
    setPasscodeRevealed(false);
  }, [repair?.id, repair?.diagnosis]);

  const isClosed = repair?.status === 'done' || repair?.status === 'cancel';
  const perms = usePermissions(staff);
  const canInstallParts = perms.canInstallRepairParts;
  const canEditIntake = !isClosed || isOwnerOrAdminUser(staff);

  const intakeSnapshot = useMemo(
    () =>
      repair
        ? parseRepairRecordToIntakeSnapshot(repair, {
            extraFaultChips: getVisibleDictionaryLabels(repairsCfg.dictionaries.faultChips),
            extraKitChips: getVisibleDictionaryLabels(repairsCfg.dictionaries.equipmentChips),
            extraConditionChips: getVisibleDictionaryLabels(repairsCfg.dictionaries.conditionChips),
          })
        : null,
    [
      repair,
      repairsCfg.dictionaries.faultChips,
      repairsCfg.dictionaries.equipmentChips,
      repairsCfg.dictionaries.conditionChips,
    ],
  );

  const services = repair?.services ?? [];
  const activeParts = (repair?.parts ?? []).filter((p) => !p.returned);

  const worksTotalK = services.reduce((acc, s) => acc + toKopeks(s.price) * s.qty, 0);
  const partsTotalK = activeParts.reduce((acc, p) => acc + toKopeks(p.price) * p.qty, 0);
  const intakePartsOnlyK =
    partsTotalK === 0 && intakeSnapshot && intakeSnapshot.partsCostRub > 0
      ? toKopeks(intakeSnapshot.partsCostRub)
      : 0;
  const linesSumK = worksTotalK + partsTotalK + intakePartsOnlyK;

  const baseTotalRub =
    linesSumK > 0
      ? fromKopeks(linesSumK)
      : repair?.approvedSum && repair.approvedSum > 0
        ? repair.approvedSum
        : repair?.estimate ?? 0;

  // Кассовая предоплата из RPC repair_paid (используется при выдаче через repair_issue)
  const cashRecordedPaidRub = repair?.paidAmount ?? 0;
  // Отображаемая предоплата с учётом отметки при приёмке (если смена была закрыта при создании)
  const displayedPrepayRub =
    cashRecordedPaidRub > 0
      ? cashRecordedPaidRub
      : intakeSnapshot?.prepaymentRub ?? 0;
  const displayedDueRub = fromKopeks(
    Math.max(0, toKopeks(baseTotalRub) - toKopeks(displayedPrepayRub)),
  );
  const checkoutDueRub = fromKopeks(
    Math.max(0, toKopeks(baseTotalRub) - toKopeks(cashRecordedPaidRub)),
  );

  const handleBatchAddCatalogWorks = async () => {
    if (!repair || pickedCatalogIds.length === 0) return;
    for (const cid of pickedCatalogIds) {
      const found = mergedRepairCatalog.find((x) => x.id === cid);
      if (!found) continue;
      await addWorkMutation.mutateAsync({
        repairId: repair.id,
        name: found.name,
        price: found.price,
        serviceId: found.dbId,
      });
    }
    setPickedCatalogIds([]);
  };

  const handleStatusChange = async (val: string | null) => {
    if (!repair || !val || val === repair.status) return;
    const nextStatus = val as Exclude<RepairStatusKey, 'done' | 'cancel'>;
    try {
      await updateStatusMutation.mutateAsync({
        repairId: repair.id,
        status: nextStatus,
      });
      notifications.show({
        color: 'teal',
        title: 'Статус обновлён',
        message: `Заказ №${repair.num} → «${REPAIR_STATUS_META[nextStatus].label}»`,
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Ошибка смены статуса',
        message: err instanceof Error ? err.message : 'Не удалось обновить статус заказа',
      });
    }
  };

  const handleSaveDiagnosis = async () => {
    if (!repair) return;
    try {
      await updateStatusMutation.mutateAsync({
        repairId: repair.id,
        diagnosis: diagnosisDraft.trim(),
      });
      notifications.show({
        color: 'teal',
        title: 'Диагностика сохранена',
        message: `Комментарий мастера по заказу №${repair.num} обновлён`,
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Ошибка сохранения',
        message: err instanceof Error ? err.message : 'Проверьте доступ',
      });
    }
  };

  const handleAddWork = async () => {
    if (!repair || !workName.trim()) {
      notifications.show({
        color: 'orange',
        title: 'Укажите работу',
        message: 'Введите название выполненной работы',
      });
      return;
    }

    const cleanName = workName.trim();
    const cleanPrice = Number(workPrice) || 0;
    if (saveCustomWorkToCatalog) {
      addOption('repairs', 'services', cleanName, { price: cleanPrice });
    }

    const matchedSvc = (serviceCatalogQuery.data ?? []).find(
      (s) => s.name.trim().toLowerCase() === cleanName.toLowerCase(),
    );

    try {
      await addWorkMutation.mutateAsync({
        repairId: repair.id,
        name: cleanName,
        price: cleanPrice,
        serviceId: matchedSvc?.id ?? null,
      });
      setWorkName('');
      setWorkPrice(0);
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Не удалось добавить работу',
        message: err instanceof Error ? err.message : 'Проверьте статус ремонта',
      });
    }
  };

  const handleSaveEditedWorkPrice = async (svc: {
    id: number;
    name: string;
    serviceId?: string | null;
  }) => {
    if (!repair) return;
    try {
      await deleteWorkMutation.mutateAsync(svc.id);
      await addWorkMutation.mutateAsync({
        repairId: repair.id,
        name: svc.name,
        price: Math.max(0, Number(editingWorkPrice) || 0),
        serviceId: svc.serviceId ?? null,
      });
      setEditingWorkId(null);
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Не удалось обновить цену услуги',
        message: err instanceof Error ? err.message : 'Проверьте соединение',
      });
    }
  };

  const handleInstallPart = async () => {
    if (!repair || !selectedPartProductId) return;
    const part = (availablePartsQuery.data ?? []).find(
      (p) => p.productId === selectedPartProductId,
    );
    if (!part) return;

    try {
      await addPartMutation.mutateAsync({
        requestId: generateUuid(),
        repairId: repair.id,
        productId: part.productId,
        warehouseId: part.warehouseId,
        name: part.name,
        price: partPriceMode === 'retail' ? part.price : 0,
      });
      setSelectedPartProductId(null);
      notifications.show({
        color: 'teal',
        title: 'Запчасть списана в ремонт',
        message: `${part.name} (1 шт.) списана со склада «${part.warehouseName}»`,
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Не удалось списать запчасть',
        message: err instanceof Error ? err.message : 'Проверьте склад сервиса точки',
      });
    }
  };

  const handleReturnPart = async (partLineId: number, partName: string) => {
    try {
      await returnPartMutation.mutateAsync(partLineId);
      notifications.show({
        color: 'blue',
        title: 'Запчасть возвращена на склад',
        message: `«${partName}» (+1 шт.) возвращена в остатки склада`,
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Ошибка возврата запчасти',
        message: err instanceof Error ? err.message : 'Не удалось отменить списание',
      });
    }
  };

  const handlePrintIntakeAct = async () => {
    if (!repair) return;
    setPrintingAct(true);
    try {
      await printRepairActA4([
        repairToIntakeActPrintData(repair, repairPoint?.name || 'iCase'),
      ]);
    } catch {
      // уведомление уже показано printEngine
    } finally {
      setPrintingAct(false);
    }
  };

  const handlePrintWarranty = async () => {
    if (!repair) return;
    setPrintingWarranty(true);
    try {
      await printByTemplateType('document', [
        repairToWarrantyPrintData(
          repair,
          repair.finalPrice > 0 ? repair.finalPrice : baseTotalRub,
          repair.warrantyDays,
        ),
      ]);
    } catch {
      // уведомление уже показано printEngine
    } finally {
      setPrintingWarranty(false);
    }
  };

  const statusMeta = repair ? REPAIR_STATUS_META[repair.status] : REPAIR_STATUS_META.new;

  return (
    <>
      <SafeDrawer
        opened={Boolean(repairId)}
        onClose={onClose}
        position="right"
        size={isMobile ? '100%' : 'lg'}
        title={
          repair ? (
            <Group gap="xs" wrap="nowrap">
              <Text fw={700} size="md" className="tabular-nums">
                Заказ №{repair.num}
              </Text>
              <Badge size="sm" variant="light" color={statusMeta.color}>
                {statusMeta.label}
              </Badge>
              {intakeSnapshot?.hasWaterDamage && (
                <Badge size="xs" color="orange" variant="filled">
                  После влаги
                </Badge>
              )}
              {detailsQuery.isFetching && <Loader size={14} color="blue" />}
            </Group>
          ) : (
            <Text fw={700}>Карточка ремонта</Text>
          )
        }
        styles={{
          body: {
            display: 'flex',
            flexDirection: 'column',
            height: 'calc(100% - 60px)',
            padding: '0 16px 16px',
            overflow: 'hidden',
          },
        }}
      >
        {!repair || !intakeSnapshot ? (
          <Group justify="center" py="xl">
            <Loader color="blue" size="sm" />
          </Group>
        ) : (
          <>
            <ScrollArea style={{ flex: 1, minHeight: 0 }} offsetScrollbars pr={4}>
              <Stack gap="sm" py="xs">
                {/* 1. Блок «Устройство + IMEI» и быстрые статусы в 1 клик */}
                <Paper
                  p="sm"
                  radius="md"
                  withBorder
                  style={{ backgroundColor: '#F8FAFC', borderColor: '#E2E8F0' }}
                >
                  <Stack gap="xs">
                    <Group justify="space-between" align="flex-start" wrap="wrap" gap="xs">
                      <Box style={{ minWidth: 0, flex: 1 }}>
                        <Group gap={6} wrap="wrap" align="center">
                          <Text fw={700} size="md">
                            {repair.device}
                          </Text>
                          {intakeSnapshot.duePresetLabel ? (
                            <Badge size="xs" color="blue" variant="light">
                              {intakeSnapshot.duePresetLabel}
                            </Badge>
                          ) : repair.dueDate ? (
                            <Badge
                              size="xs"
                              color="blue"
                              variant="light"
                              leftSection={<Calendar size={10} />}
                            >
                              до {new Date(`${repair.dueDate.slice(0, 10)}T00:00:00`).toLocaleDateString('ru-RU')}
                            </Badge>
                          ) : null}
                        </Group>

                        <Group gap={4} mt={3} align="center" wrap="wrap">
                          <Text size="xs" c="dimmed" className="mono-imei">
                            IMEI / S/N:{' '}
                            <b>{repair.imei ? repair.imei : 'Без серийника'}</b>
                          </Text>
                          {repair.imei && repair.imei.toUpperCase() !== 'БЕЗ S/N' && (
                            <CopyButton value={repair.imei} timeout={1500}>
                              {({ copied, copy }) => (
                                <Tooltip label={copied ? 'Скопировано' : 'Копировать IMEI / S/N'}>
                                  <ActionIcon
                                    size="xs"
                                    variant="subtle"
                                    color={copied ? 'teal' : 'gray'}
                                    onClick={copy}
                                    aria-label="Скопировать IMEI"
                                  >
                                    {copied ? <Check size={12} /> : <Copy size={12} />}
                                  </ActionIcon>
                                </Tooltip>
                              )}
                            </CopyButton>
                          )}
                        </Group>
                      </Box>

                      <Group gap={6} wrap="nowrap">
                        {canEditIntake && (
                          <Button
                            size="compact-xs"
                            variant="default"
                            leftSection={<Pencil size={12} />}
                            onClick={() => setEditIntakeOpen(true)}
                            data-testid="repair-edit-intake-btn"
                          >
                            Изменить
                          </Button>
                        )}
                        {isClosed && (
                          <Box ta="right">
                            <Badge size="md" color={statusMeta.color} variant="filled">
                              {statusMeta.label}
                            </Badge>
                            {repair.closedAt && (
                              <Text size="10px" c="dimmed" mt={2}>
                                {formatDateTime(repair.closedAt)}
                              </Text>
                            )}
                          </Box>
                        )}
                      </Group>
                    </Group>

                    {/* Быстрые кнопки смены статуса в 1 клик */}
                    {!isClosed && (
                      <Box>
                        <Text size="10px" fw={700} c="dimmed" tt="uppercase" mb={4}>
                          Статус ремонта (смена в 1 клик)
                        </Text>
                        <Group gap={5} wrap="wrap">
                          {WORKFLOW_STATUS_OPTIONS.map((opt) => {
                            const active = repair.status === opt.value;
                            const optMeta = REPAIR_STATUS_META[opt.value];
                            return (
                              <Button
                                key={opt.value}
                                size="compact-xs"
                                radius="xl"
                                variant={active ? 'filled' : 'light'}
                                color={optMeta.color}
                                disabled={updateStatusMutation.isPending}
                                onClick={() => void handleStatusChange(opt.value)}
                                data-testid={`repair-quick-status-${opt.value}`}
                              >
                                {opt.label}
                              </Button>
                            );
                          })}
                        </Group>
                      </Box>
                    )}

                    <Text size="11px" c="dimmed">
                      Принят: {formatDateTime(repair.createdAt)} · Точка: {repair.pointName} ·
                      Мастер: {repair.masterName}
                    </Text>
                  </Stack>
                </Paper>

                {/* 2. Блок «Клиент и уведомление о готовности (WhatsApp / Telegram)» */}
                <Paper p="sm" radius="md" withBorder style={{ borderColor: '#E2E8F0' }}>
                  <Stack gap={6}>
                    <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                      <Group gap={6} align="center">
                        <User size={14} color="#2563EB" />
                        <Text size="xs" fw={700} c="dimmed" tt="uppercase">
                          Клиент и связь
                        </Text>
                      </Group>

                      <MessengerActionMenu
                        phone={repair.customerPhone}
                        context="repair"
                        defaultTemplateId={
                          repair.status === 'diag' || repair.status === 'approve'
                            ? 'repair_diag_approval'
                            : 'repair_ready'
                        }
                        variables={{
                          clientName: repair.customerName,
                          model: repair.device,
                          orderNumber: repair.num,
                          sum:
                            repair.status === 'done' && repair.finalPrice > 0
                              ? repair.finalPrice
                              : displayedDueRub,
                          storeName: repair.pointName
                            ? `${shopSettingsQuery.data?.shopName || 'iCase'} (${repair.pointName})`
                            : shopSettingsQuery.data?.shopName || 'iCase',
                        }}
                      />
                    </Group>

                    <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                      <Text size="sm" fw={700}>
                        {repair.customerName}
                      </Text>
                      {repair.customerPhone ? (
                        <Anchor
                          href={`tel:${repair.customerPhone.replace(/[^\d+]/g, '')}`}
                          size="xs"
                          fw={700}
                          className="tabular-nums"
                          style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                        >
                          <Phone size={12} />
                          {repair.customerPhone}
                        </Anchor>
                      ) : (
                        <Text size="xs" c="dimmed">
                          Телефон не указан
                        </Text>
                      )}
                    </Group>
                  </Stack>
                </Paper>

                {/* 3. Блок «Код-пароль устройства, осмотр и симптомы при приёмке» */}
                <Paper p="sm" radius="md" withBorder style={{ borderColor: '#E2E8F0' }}>
                  <Stack gap="xs">
                    <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                      <Text size="xs" fw={700} c="dimmed" tt="uppercase">
                        Приёмка, доступ и первичный осмотр
                      </Text>
                      <Group gap={5} wrap="wrap">
                        {intakeSnapshot.fmiDisabled && (
                          <Badge
                            size="xs"
                            color="teal"
                            variant="light"
                            leftSection={<ShieldCheck size={10} />}
                          >
                            FMI отключён
                          </Badge>
                        )}
                        {intakeSnapshot.hasWaterDamage && (
                          <Badge
                            size="xs"
                            color="orange"
                            variant="light"
                            leftSection={<Droplets size={10} />}
                          >
                            После влаги
                          </Badge>
                        )}
                        {intakeSnapshot.hasNoPower && (
                          <Badge
                            size="xs"
                            color="red"
                            variant="light"
                            leftSection={<AlertTriangle size={10} />}
                          >
                            Не включается
                          </Badge>
                        )}
                      </Group>
                    </Group>

                    {/* Код-пароль устройства (скрыт под глазиком для мастера) */}
                    <Paper
                      p="xs"
                      radius="sm"
                      style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}
                    >
                      <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                        <Group gap={6} align="center">
                          <KeyRound size={14} color="#2563EB" />
                          <Text size="xs" c="dimmed" fw={600}>
                            Код-пароль устройства:
                          </Text>
                        </Group>

                        {intakeSnapshot.passcode ? (
                          <Group gap={4} align="center" wrap="nowrap">
                            <Badge
                              size="sm"
                              variant="light"
                              color={passcodeRevealed ? 'blue' : 'gray'}
                              className="mono-imei"
                              data-testid="repair-passcode-badge"
                            >
                              {passcodeRevealed ? intakeSnapshot.passcode : '••••••'}
                            </Badge>
                            <Tooltip
                              label={
                                passcodeRevealed
                                  ? 'Скрыть код-пароль'
                                  : 'Показать код-пароль мастеру'
                              }
                            >
                              <ActionIcon
                                size="xs"
                                variant="subtle"
                                color="blue"
                                onClick={() => setPasscodeRevealed((prev) => !prev)}
                                aria-label="Показать код-пароль устройства"
                                data-testid="repair-passcode-toggle"
                              >
                                {passcodeRevealed ? <EyeOff size={13} /> : <Eye size={13} />}
                              </ActionIcon>
                            </Tooltip>
                            <CopyButton value={intakeSnapshot.passcode} timeout={1500}>
                              {({ copied, copy }) => (
                                <Tooltip label={copied ? 'Скопировано' : 'Копировать код'}>
                                  <ActionIcon
                                    size="xs"
                                    variant="subtle"
                                    color={copied ? 'teal' : 'gray'}
                                    onClick={copy}
                                    aria-label="Скопировать код-пароль"
                                  >
                                    {copied ? <Check size={12} /> : <Copy size={12} />}
                                  </ActionIcon>
                                </Tooltip>
                              )}
                            </CopyButton>
                          </Group>
                        ) : (
                          <Badge size="xs" color="gray" variant="light">
                            {intakeSnapshot.passcodeNotProvided
                              ? PASSCODE_NOT_PROVIDED_LABEL
                              : 'Не указан'}
                          </Badge>
                        )}
                      </Group>
                    </Paper>

                    {/* Заявленная неисправность (чипсы + текст) */}
                    <Box>
                      <Text size="11px" c="dimmed" mb={3}>
                        Заявленная неисправность:
                      </Text>
                      {intakeSnapshot.selectedFaultChips.length > 0 && (
                        <Group gap={5} wrap="wrap" mb={intakeSnapshot.customProblemNotes ? 4 : 0}>
                          {intakeSnapshot.selectedFaultChips.map((chip) => (
                            <Badge
                              key={chip}
                              size="xs"
                              variant="light"
                              color={chip === WATER_DAMAGE_CHIP ? 'orange' : 'indigo'}
                            >
                              {chip}
                            </Badge>
                          ))}
                        </Group>
                      )}
                      {(intakeSnapshot.customProblemNotes ||
                        intakeSnapshot.selectedFaultChips.length === 0) && (
                        <Text size="xs" fw={600}>
                          {intakeSnapshot.customProblemNotes || repair.problem}
                        </Text>
                      )}
                    </Box>

                    {/* Внешний вид при приёмке и комплектация */}
                    <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="xs">
                      <Box>
                        <Text size="11px" c="dimmed" mb={3}>
                          Внешний вид при приёмке:
                        </Text>
                        {intakeSnapshot.conditionChips.length > 0 ? (
                          <Stack gap={4}>
                            <Group gap={4} wrap="wrap">
                              {intakeSnapshot.conditionChips.map((cond) => (
                                <Badge
                                  key={cond}
                                  size="xs"
                                  variant="light"
                                  color={cond === NO_POWER_CONDITION_CHIP ? 'orange' : 'gray'}
                                >
                                  {cond}
                                </Badge>
                              ))}
                            </Group>
                            {intakeSnapshot.customAppearanceNote && (
                              <Text size="xs">{intakeSnapshot.customAppearanceNote}</Text>
                            )}
                          </Stack>
                        ) : (
                          <Text size="xs" c={intakeSnapshot.cleanAppearanceSummary ? undefined : 'dimmed'}>
                            {intakeSnapshot.cleanAppearanceSummary || 'Без замечаний'}
                          </Text>
                        )}
                      </Box>

                      <Box>
                        <Text size="11px" c="dimmed" mb={3}>
                          Комплектность:
                        </Text>
                        <Text size="xs" fw={500}>
                          {repair.kit || 'Только устройство'}
                        </Text>
                      </Box>
                    </SimpleGrid>

                    {/* Диагностика мастера */}
                    <Stack gap={4}>
                      <Textarea
                        size="xs"
                        label="Результат диагностики / заметки мастера"
                        placeholder="Укажите выявленную причину поломки и рекомендации…"
                        minRows={2}
                        autosize
                        disabled={isClosed && !isOwnerOrAdminUser(staff)}
                        value={diagnosisDraft}
                        onChange={(e) => setDiagnosisDraft(e.currentTarget.value)}
                      />
                      {diagnosisDraft.trim() !== (repair.diagnosis ?? '').trim() && (
                        <Group justify="flex-end">
                          <Button
                            size="compact-xs"
                            variant="light"
                            loading={updateStatusMutation.isPending}
                            onClick={() => void handleSaveDiagnosis()}
                          >
                            Сохранить диагностику
                          </Button>
                        </Group>
                      )}
                    </Stack>

                    {/* Галерея фото до ремонта */}
                    {repair.photos && repair.photos.length > 0 && (
                      <Stack gap={6} pt={4}>
                        <Text size="11px" fw={600} c="dimmed">
                          Фото состояния до ремонта ({repair.photos.length})
                        </Text>
                        <Group gap="xs" wrap="wrap">
                          {repair.photos.map((ph) => (
                            <Paper
                              key={ph.id}
                              p={3}
                              pos="relative"
                              style={{ cursor: ph.url ? 'pointer' : 'default' }}
                              onClick={() => {
                                if (ph.url) setPreviewPhotoUrl(ph.url);
                              }}
                            >
                              <Image
                                src={ph.url}
                                alt="Фото до ремонта"
                                w={78}
                                h={62}
                                radius="sm"
                                fit="cover"
                              />
                              <ActionIcon
                                size="xs"
                                variant="filled"
                                color="dark"
                                radius="xl"
                                pos="absolute"
                                bottom={5}
                                right={5}
                                style={{ opacity: 0.78 }}
                                aria-label="Увеличить фото"
                              >
                                <ZoomIn size={10} />
                              </ActionIcon>
                            </Paper>
                          ))}
                        </Group>
                      </Stack>
                    )}
                  </Stack>
                </Paper>

                {/* 4. Выполненные работы */}
                <Paper p="sm" radius="md" withBorder style={{ borderColor: '#E2E8F0' }}>
                  <Stack gap="xs">
                    <Group justify="space-between" align="center">
                      <Group gap={6}>
                        <Wrench size={15} color="#2563EB" />
                        <Text size="xs" fw={700} tt="uppercase">
                          Работы ({services.length})
                        </Text>
                      </Group>
                      <Text size="xs" fw={700} className="tabular-nums">
                        {formatMoney(fromKopeks(worksTotalK))}
                      </Text>
                    </Group>

                    {services.length === 0 ? (
                      <Text size="xs" c="dimmed">
                        Работы пока не детализированы (ориентировочная оценка при приёмке:{' '}
                        {formatMoney(repair.estimate)})
                      </Text>
                    ) : (
                      <Stack gap={6}>
                        {services.map((svc) => (
                          <Paper key={svc.id} p="xs" style={{ backgroundColor: '#F8FAFC' }}>
                            <Group justify="space-between" wrap="nowrap" gap="xs">
                              <Text size="xs" fw={600} style={{ flex: 1, minWidth: 0 }}>
                                {svc.name}
                              </Text>
                              {editingWorkId === svc.id && !isClosed ? (
                                <Group gap={4} wrap="nowrap">
                                  <MoneyInput
                                    size="xs"
                                    w={100}
                                    value={editingWorkPrice}
                                    onChange={(val) => setEditingWorkPrice(val)}
                                  />
                                  <ActionIcon
                                    size="xs"
                                    color="teal"
                                    variant="filled"
                                    aria-label="Сохранить цену работы"
                                    loading={
                                      deleteWorkMutation.isPending || addWorkMutation.isPending
                                    }
                                    onClick={() => void handleSaveEditedWorkPrice(svc)}
                                  >
                                    <Check size={12} />
                                  </ActionIcon>
                                  <ActionIcon
                                    size="xs"
                                    color="gray"
                                    variant="subtle"
                                    aria-label="Отменить изменение цены"
                                    onClick={() => setEditingWorkId(null)}
                                  >
                                    <X size={12} />
                                  </ActionIcon>
                                </Group>
                              ) : (
                                <Group gap={6} wrap="nowrap">
                                  <Text size="xs" fw={700} className="tabular-nums">
                                    {formatMoney(svc.price * svc.qty)}
                                  </Text>
                                  {!isClosed && (
                                    <>
                                      <Tooltip label="Изменить цену">
                                        <ActionIcon
                                          size="xs"
                                          color="blue"
                                          variant="subtle"
                                          onClick={() => {
                                            setEditingWorkId(svc.id);
                                            setEditingWorkPrice(svc.price * svc.qty);
                                          }}
                                          aria-label="Изменить цену работы"
                                        >
                                          <Pencil size={12} />
                                        </ActionIcon>
                                      </Tooltip>
                                      <ActionIcon
                                        size="xs"
                                        color="red"
                                        variant="subtle"
                                        loading={deleteWorkMutation.isPending}
                                        onClick={() => void deleteWorkMutation.mutateAsync(svc.id)}
                                        aria-label="Удалить работу"
                                      >
                                        <Trash2 size={13} />
                                      </ActionIcon>
                                    </>
                                  )}
                                </Group>
                              )}
                            </Group>
                          </Paper>
                        ))}
                      </Stack>
                    )}

                    {!isClosed && (
                      <Stack gap={6}>
                        <Group gap={6} align="flex-end" wrap="wrap">
                          <SafeMultiSelect
                            size="xs"
                            style={{ flex: '1 1 220px', minWidth: 0 }}
                            label="Добавить работы из справочника услуг"
                            placeholder="Выберите услуги из прайса…"
                            searchable
                            clearable
                            value={pickedCatalogIds}
                            onChange={setPickedCatalogIds}
                            data={mergedRepairCatalog.map((item) => ({
                              value: String(item.id),
                              label: `${item.name} — ${item.price === 0 ? '0 ₽' : formatMoney(item.price)}`,
                            }))}
                          />
                          {pickedCatalogIds.length > 0 && (
                            <Button
                              size="xs"
                              color="blue"
                              loading={addWorkMutation.isPending}
                              onClick={() => void handleBatchAddCatalogWorks()}
                            >
                              Добавить ({pickedCatalogIds.length})
                            </Button>
                          )}
                        </Group>

                        <Paper
                          p="xs"
                          radius="sm"
                          withBorder
                          style={{ borderColor: '#E2E8F0', backgroundColor: '#F8FAFC' }}
                        >
                          <Stack gap={6}>
                            <Text size="11px" fw={700} c="dimmed">
                              + Произвольная услуга / работа
                            </Text>
                            <Group gap={6} align="flex-end" wrap="wrap">
                              <Autocomplete
                                size="xs"
                                style={{ flex: '1 1 180px', minWidth: 0 }}
                                placeholder="Название работы или услуги…"
                                data={mergedRepairCatalog.map((s) => s.name)}
                                value={workName}
                                onChange={(val) => {
                                  setWorkName(val);
                                  const found = mergedRepairCatalog.find(
                                    (s) => s.name.trim().toLowerCase() === val.trim().toLowerCase(),
                                  );
                                  if (found && found.price >= 0 && !workPrice) {
                                    setWorkPrice(found.price);
                                  }
                                }}
                              />
                              <SafeNumberInput
                                size="xs"
                                w={105}
                                placeholder="Цена ₽"
                                thousandSeparator=" "
                                min={0}
                                hideControls
                                value={workPrice === 0 ? '' : workPrice}
                                onChange={(safeNum) => setWorkPrice(safeNum)}
                              />
                              <Button
                                size="xs"
                                variant="light"
                                leftSection={<Plus size={13} />}
                                loading={addWorkMutation.isPending}
                                onClick={() => void handleAddWork()}
                              >
                                Добавить
                              </Button>
                            </Group>
                            <Checkbox
                              size="xs"
                              label="Сохранить в справочник услуг"
                              checked={saveCustomWorkToCatalog}
                              onChange={(e) => setSaveCustomWorkToCatalog(e.currentTarget.checked)}
                            />
                          </Stack>
                        </Paper>
                      </Stack>
                    )}
                  </Stack>
                </Paper>

                {/* 5. Списанные запчасти со склада */}
                <Paper p="sm" radius="md" withBorder style={{ borderColor: '#E2E8F0' }}>
                  <Stack gap="xs">
                    <Group justify="space-between" align="center">
                      <Group gap={6}>
                        <Cpu size={15} color="#0D9488" />
                        <Text size="xs" fw={700} tt="uppercase">
                          Запчасти со склада ({activeParts.length})
                        </Text>
                      </Group>
                      <Text size="xs" fw={700} className="tabular-nums">
                        {formatMoney(fromKopeks(partsTotalK + intakePartsOnlyK))}
                      </Text>
                    </Group>

                    {activeParts.length === 0 ? (
                      <Text size="xs" c="dimmed">
                        {intakePartsOnlyK > 0
                          ? `Предварительная оценка запчастей при приёмке: ${formatMoney(fromKopeks(intakePartsOnlyK))}`
                          : 'Списанных запчастей по заказу нет'}
                      </Text>
                    ) : (
                      <Stack gap={6}>
                        {activeParts.map((pt) => (
                          <Paper key={pt.id} p="xs" style={{ backgroundColor: '#F8FAFC' }}>
                            <Group justify="space-between" wrap="nowrap" gap="xs">
                              <Box style={{ minWidth: 0, flex: 1 }}>
                                <Text size="xs" fw={600} lineClamp={1}>
                                  {pt.name}
                                </Text>
                                <Text size="10px" c="dimmed">
                                  Списано: {pt.qty} шт.
                                  {pt.price === 0 ? ' · Включено в стоимость работы' : ''}
                                </Text>
                              </Box>
                              <Group gap={6} wrap="nowrap">
                                <Text size="xs" fw={700} className="tabular-nums">
                                  {formatMoney(pt.price * pt.qty)}
                                </Text>
                                {!isClosed && canInstallParts && (
                                  <Tooltip label="Вернуть запчасть на склад (+1 шт.)">
                                    <ActionIcon
                                      size="xs"
                                      color="orange"
                                      variant="subtle"
                                      loading={returnPartMutation.isPending}
                                      onClick={() => void handleReturnPart(pt.id, pt.name)}
                                      aria-label="Вернуть запчасть на склад"
                                    >
                                      <RotateCcw size={13} />
                                    </ActionIcon>
                                  </Tooltip>
                                )}
                              </Group>
                            </Group>
                          </Paper>
                        ))}
                      </Stack>
                    )}

                    {!isClosed && (
                      <>
                        {!repairPoint?.serviceWh ? (
                          <Alert
                            color="orange"
                            variant="light"
                            py={6}
                            icon={<AlertCircle size={15} />}
                          >
                            <Text size="xs">
                              У точки «{repairPoint?.name}» не назначен склад сервиса (
                              <code>service_wh</code>). Назначьте сервисный склад для поштучного
                              списания запчастей.
                            </Text>
                          </Alert>
                        ) : !canInstallParts ? (
                          <Text size="xs" c="dimmed">
                            Списание запчастей со склада сервиса доступно мастеру, управляющему и
                            владельцу.
                          </Text>
                        ) : (
                          <Stack gap={6}>
                            <SafeSelect
                              size="xs"
                              searchable
                              clearable
                              placeholder="Поиск запчасти в наличии на складе сервиса…"
                              value={selectedPartProductId}
                              onChange={setSelectedPartProductId}
                              data={Array.from(
                                (availablePartsQuery.data ?? [])
                                  .reduce(
                                    (acc, p) => {
                                      const key = String(p.productId);
                                      const prev = acc.get(key);
                                      if (prev) {
                                        prev.qty += Number(p.qty) || 0;
                                      } else {
                                        acc.set(key, {
                                          productId: key,
                                          name: p.name,
                                          qty: Number(p.qty) || 0,
                                          price: Number(p.price) || 0,
                                        });
                                      }
                                      return acc;
                                    },
                                    new Map<
                                      string,
                                      {
                                        productId: string;
                                        name: string;
                                        qty: number;
                                        price: number;
                                      }
                                    >(),
                                  )
                                  .values(),
                              ).map((p) => ({
                                value: p.productId,
                                label: `${p.name} — ${p.qty} шт. (${formatMoney(p.price)})`,
                              }))}
                            />

                            {selectedPartProductId && (
                              <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                                <SegmentedControl
                                  size="xs"
                                  value={partPriceMode}
                                  onChange={(v) => setPartPriceMode(v as 'retail' | 'included')}
                                  data={[
                                    { label: 'По цене прайса', value: 'retail' },
                                    { label: 'Входит в работу (0 ₽)', value: 'included' },
                                  ]}
                                />
                                <Button
                                  size="xs"
                                  color="teal"
                                  loading={addPartMutation.isPending}
                                  onClick={() => void handleInstallPart()}
                                >
                                  Списать 1 шт.
                                </Button>
                              </Group>
                            )}
                          </Stack>
                        )}
                      </>
                    )}
                  </Stack>
                </Paper>
              </Stack>
            </ScrollArea>

            {/* 6. Закреплённый подвал карточки ремонта */}
            <Box pt="xs" style={{ borderTop: '1px solid #E2E8F0', flexShrink: 0 }}>
              <Stack gap="xs">
                <Group justify="space-between" align="baseline">
                  <Box>
                    <Text size="xs" c="dimmed">
                      {repair.status === 'done' ? 'Оплачено при выдаче' : 'Итого к оплате'}
                    </Text>
                    {displayedPrepayRub > 0 && repair.status !== 'done' && (
                      <Text size="11px" c="teal" className="tabular-nums">
                        Предоплата: −{formatMoney(displayedPrepayRub)}
                      </Text>
                    )}
                  </Box>
                  <Text size="xl" fw={800} c="blue.7" className="tabular-nums">
                    {formatMoney(
                      repair.status === 'done' ? repair.computedTotal : displayedDueRub,
                    )}
                  </Text>
                </Group>

                <Group gap="xs" wrap={isMobile ? 'wrap' : 'nowrap'}>
                  <Button
                    variant="default"
                    className="crm-touch-btn"
                    leftSection={<Printer size={15} />}
                    loading={printingAct}
                    onClick={() => void handlePrintIntakeAct()}
                    style={{ flex: isClosed || isMobile ? '1 1 auto' : undefined }}
                  >
                    Печать квитанции
                  </Button>

                  {repair.status === 'done' && (
                    <Button
                      variant="light"
                      color="indigo"
                      style={{ flex: 1 }}
                      leftSection={<Printer size={15} />}
                      loading={printingWarranty}
                      onClick={() => void handlePrintWarranty()}
                    >
                      Гарантийный талон
                    </Button>
                  )}

                  {!isClosed && (
                    <Button
                      color="teal"
                      className="crm-touch-btn tabular-nums"
                      style={{ flex: '1 1 210px' }}
                      leftSection={<CheckCircle2 size={16} />}
                      onClick={() => setCheckoutOpen(true)}
                    >
                      Выдать / Провести через кассу • {formatMoney(checkoutDueRub)}
                    </Button>
                  )}
                </Group>
              </Stack>
            </Box>
          </>
        )}
      </SafeDrawer>

      {/* Модалка редактирования приёмки ремонта */}
      <EditRepairModal
        opened={editIntakeOpen}
        onClose={() => setEditIntakeOpen(false)}
        repair={repair}
        staff={staff}
        currentStore={repairPoint}
        pastRepairs={pastRepairs}
      />

      {/* Lightbox-модалка увеличения фото состояния до ремонта */}
      <SafeModal
        closeOnClickOutside={false}
        opened={Boolean(previewPhotoUrl)}
        onClose={() => setPreviewPhotoUrl(null)}
        fullScreen={isMobile}
        centered
        size="xl"
        zIndex={340}
        title="Фото состояния устройства до ремонта"
      >
        {previewPhotoUrl && (
          <Image
            src={previewPhotoUrl}
            alt="Увеличенное фото"
            radius="md"
            fit="contain"
            mah="75vh"
          />
        )}
      </SafeModal>

      {repair && (
        <CompleteRepairModal
          opened={checkoutOpen}
          onClose={() => setCheckoutOpen(false)}
          repair={repair}
          baseTotal={baseTotalRub}
          alreadyPaid={cashRecordedPaidRub}
          staff={staff}
          currentShift={currentShift}
          onRequestOpenShift={onRequestOpenShift}
        />
      )}
    </>
  );
}

/* ── Модалка выдачи и оплаты ремонта (`repair_issue`) ─────────────────────── */

interface CompleteRepairModalProps {
  opened: boolean;
  onClose: () => void;
  repair: RepairRecord;
  baseTotal: number;
  alreadyPaid: number;
  staff: StaffProfile;
  currentShift: ShiftRecord | null;
  onRequestOpenShift: () => void;
}

function CompleteRepairModal({
  opened,
  onClose,
  repair,
  baseTotal,
  alreadyPaid,
  staff,
  currentShift,
  onRequestOpenShift,
}: CompleteRepairModalProps) {
  const { isMobile } = useResponsive();
  const settingsQuery = useShopSettings();
  const requireShift = settingsQuery.data?.requireShift ?? true;
  const completeMutation = useCompleteRepair();

  const allowDiscount = isOwnerOrAdminUser(staff);
  const [issuedDone, setIssuedDone] = useState(false);
  const [issuedFinalPrice, setIssuedFinalPrice] = useState(baseTotal);
  const [printingWarranty, setPrintingWarranty] = useState(false);

  const schema = useMemo(
    () =>
      createCompleteRepairSchema({
        baseTotal,
        alreadyPaid,
        allowDiscount,
      }),
    [baseTotal, alreadyPaid, allowDiscount],
  );

  const {
    control,
    handleSubmit,
    watch,
    setValue,
    reset,
    formState: { errors },
  } = useForm<CompleteRepairFormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      discount: 0,
      paymentMode: 'cash',
      cashReceived: '',
      splitCash: 0,
      splitCard: 0,
      splitSbp: 0,
      warrantyDays: repair.warrantyDays || 90,
    },
  });

  useEffect(() => {
    if (opened) {
      setIssuedDone(false);
      reset({
        discount: 0,
        paymentMode: 'cash',
        cashReceived: '',
        splitCash: 0,
        splitCard: 0,
        splitSbp: 0,
        warrantyDays: repair.warrantyDays || 90,
      });
    }
  }, [opened, repair.id, repair.warrantyDays, reset]);

  const watchedDiscount = watch('discount');
  const watchedMode = watch('paymentMode');
  const watchedCashReceived = watch('cashReceived');
  const watchedSplitCash = watch('splitCash');
  const watchedSplitCard = watch('splitCard');
  const watchedSplitSbp = watch('splitSbp');
  const watchedWarranty = watch('warrantyDays');

  const finalKopeks = Math.max(0, toKopeks(baseTotal) - toKopeks(Number(watchedDiscount) || 0));
  const dueKopeks = Math.max(0, finalKopeks - toKopeks(alreadyPaid));
  const dueRub = fromKopeks(dueKopeks);

  const cashReceivedStr = String(watchedCashReceived ?? '').trim();
  const changeKopeks =
    watchedMode === 'cash' && cashReceivedStr !== ''
      ? Math.max(0, toKopeks(cashReceivedStr) - dueKopeks)
      : 0;

  const splitSumKopeks =
    toKopeks(watchedSplitCash) + toKopeks(watchedSplitCard) + toKopeks(watchedSplitSbp);
  const splitDiffKopeks = dueKopeks - splitSumKopeks;

  const shiftMissing =
    (requireShift || watchedMode === 'cash') && dueKopeks > 0 && !currentShift;

  const onValid = async (values: CompleteRepairFormValues) => {
    if (completeMutation.isPending) return;
    if (shiftMissing) {
      notifications.show({
        color: 'red',
        title: 'Кассовая смена закрыта',
        message: 'Откройте смену на точке перед приёмом оплаты за ремонт',
      });
      onRequestOpenShift();
      return;
    }

    const finalPriceRub = fromKopeks(
      Math.max(0, toKopeks(baseTotal) - toKopeks(values.discount)),
    );
    const dueToPayRub = fromKopeks(
      Math.max(0, toKopeks(finalPriceRub) - toKopeks(alreadyPaid)),
    );

    let payments: SalePaymentPayload[] = [];
    if (values.paymentMode === 'split') {
      payments = [
        { method: 'cash' as const, amount: fromKopeks(toKopeks(values.splitCash)) },
        { method: 'card' as const, amount: fromKopeks(toKopeks(values.splitCard)) },
        { method: 'sbp' as const, amount: fromKopeks(toKopeks(values.splitSbp)) },
      ].filter((p) => toKopeks(p.amount) > 0);
    } else if (toKopeks(dueToPayRub) > 0) {
      payments = [{ method: values.paymentMode, amount: dueToPayRub }];
    }

    try {
      await completeMutation.mutateAsync({
        repairId: repair.id,
        finalPrice: finalPriceRub,
        payments,
        warrantyDays: values.warrantyDays,
      });

      setIssuedFinalPrice(finalPriceRub);
      setIssuedDone(true);
      notifications.show({
        color: 'teal',
        title: `Ремонт №${repair.num} выдан`,
        message: `Оплачено: ${formatMoney(dueToPayRub)}. Заказ закрыт, касса смены обновлена.`,
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Ошибка выдачи ремонта',
        message: err instanceof Error ? err.message : 'Не удалось провести оплату ремонта',
      });
    }
  };

  const handlePrintWarranty = async () => {
    setPrintingWarranty(true);
    try {
      await printByTemplateType('document', [
        repairToWarrantyPrintData(repair, issuedFinalPrice, Number(watchedWarranty) || 90),
      ]);
    } catch {
      // уведомление показано printEngine
    } finally {
      setPrintingWarranty(false);
    }
  };

  return (
    <SafeModal
      closeOnClickOutside={false}
      opened={opened}
      onClose={onClose}
      fullScreen={isMobile}
      centered
      size="md"
      zIndex={340}
      title={
        <Group gap="xs">
          <CheckCircle2 size={18} color="#0D9488" />
          <Text fw={700} size="md">
            {issuedDone
              ? `Заказ №${repair.num} выдан клиенту`
              : `Выдача и оплата ремонта №${repair.num}`}
          </Text>
        </Group>
      }
    >
      {issuedDone ? (
        <Stack gap="md">
          <Paper p="md" style={{ backgroundColor: '#F0FDF4', borderColor: '#BBF7D0' }}>
            <Text fw={700} size="sm">
              {repair.device} успешно переведён в статус «Выдан»
            </Text>
            <Text size="xs" c="dimmed" mt={4}>
              Итоговая стоимость ремонта: <b>{formatMoney(issuedFinalPrice)}</b> · Гарантия:{' '}
              <b>{watchedWarranty} дн.</b>
            </Text>
          </Paper>

          <Stack gap="xs">
            <Button
              color="indigo"
              fullWidth
              leftSection={<Printer size={16} />}
              loading={printingWarranty}
              onClick={() => void handlePrintWarranty()}
              data-autofocus
            >
              Печать гарантийного талона (А4)
            </Button>
            <Button variant="default" fullWidth onClick={onClose}>
              Закрыть
            </Button>
          </Stack>
        </Stack>
      ) : (
        <form onSubmit={handleSubmit(onValid)} noValidate className="crm-modal-form">
          <Stack gap="md" className="crm-modal-body">
            {shiftMissing && (
              <Alert color="red" variant="light" py="xs" icon={<AlertCircle size={16} />}>
                <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                  <Text size="xs" fw={600}>
                    Откройте кассовую смену на точке для приёма оплаты
                  </Text>
                  <Button size="compact-xs" color="red" onClick={onRequestOpenShift}>
                    Открыть смену
                  </Button>
                </Group>
              </Alert>
            )}

            <SimpleGrid cols={2} spacing="xs">
              <Controller
                control={control}
                name="discount"
                render={({ field }) => (
                  <MoneyInput
                    size="xs"
                    label="Скидка (₽)"
                    placeholder="0"
                    disabled={!allowDiscount}
                    description={!allowDiscount ? 'Доступно управляющему' : undefined}
                    max={baseTotal}
                    value={field.value}
                    onChange={(safeVal) => field.onChange(safeVal)}
                    error={errors.discount?.message}
                  />
                )}
              />

              <Controller
                control={control}
                name="warrantyDays"
                render={({ field }) => (
                  <SafeNumberInput
                    size="xs"
                    label="Гарантия на ремонт (дней)"
                    allowDecimal={false}
                    min={0}
                    max={1095}
                    value={field.value}
                    onChange={(safeVal) => field.onChange(safeVal)}
                  />
                )}
              />
            </SimpleGrid>

            <Box>
              <Text size="xs" fw={700} c="dimmed" tt="uppercase" mb={4}>
                Способ оплаты
              </Text>
              <Controller
                control={control}
                name="paymentMode"
                render={({ field }) => (
                  <SegmentedControl
                    fullWidth
                    size="xs"
                    color="blue"
                    value={field.value}
                    onChange={(val) => {
                      const mode = val as RepairPaymentMode;
                      field.onChange(mode);
                      if (mode === 'split' && splitSumKopeks === 0 && dueRub > 0) {
                        setValue('splitCard', dueRub, { shouldValidate: true });
                      }
                    }}
                    data={[
                      { label: 'Наличные', value: 'cash' },
                      { label: 'Карта', value: 'card' },
                      { label: 'СБП', value: 'sbp' },
                      { label: 'Сплит', value: 'split' },
                    ]}
                  />
                )}
              />
            </Box>

            {watchedMode === 'cash' && dueKopeks > 0 && (
              <Group grow align="flex-start" gap="xs">
                <Controller
                  control={control}
                  name="cashReceived"
                  render={({ field }) => (
                    <SafeNumberInput
                      size="xs"
                      label="Получено наличными (₽)"
                      placeholder={String(dueRub)}
                      thousandSeparator=" "
                      min={0}
                      hideControls
                      value={field.value}
                      onChange={(safeVal) =>
                        field.onChange(safeVal === 0 ? '' : safeVal)
                      }
                      error={errors.cashReceived?.message}
                    />
                  )}
                />
                <Box pt={20}>
                  <Paper
                    p={7}
                    style={{
                      backgroundColor: changeKopeks > 0 ? '#ECFDF5' : '#F8FAFC',
                    }}
                  >
                    <Text size="10px" c="dimmed">
                      Сдача клиенту
                    </Text>
                    <Text
                      size="sm"
                      fw={700}
                      c={changeKopeks > 0 ? 'teal.7' : 'dark'}
                      className="tabular-nums"
                    >
                      {formatMoney(fromKopeks(changeKopeks))}
                    </Text>
                  </Paper>
                </Box>
              </Group>
            )}

            {watchedMode === 'split' && (
              <Paper p="xs" style={{ backgroundColor: '#F8FAFC' }}>
                <Stack gap={6}>
                  <SimpleGrid cols={{ base: 1, xs: 3 }} spacing={6}>
                    <Controller
                      control={control}
                      name="splitCash"
                      render={({ field }) => (
                        <MoneyInput
                          size="xs"
                          label="Наличные"
                          value={field.value}
                          onChange={(v) => field.onChange(v)}
                        />
                      )}
                    />
                    <Controller
                      control={control}
                      name="splitCard"
                      render={({ field }) => (
                        <MoneyInput
                          size="xs"
                          label="Карта"
                          value={field.value}
                          onChange={(v) => field.onChange(v)}
                        />
                      )}
                    />
                    <Controller
                      control={control}
                      name="splitSbp"
                      render={({ field }) => (
                        <MoneyInput
                          size="xs"
                          label="СБП"
                          value={field.value}
                          onChange={(v) => field.onChange(v)}
                        />
                      )}
                    />
                  </SimpleGrid>

                  <Group justify="space-between">
                    <Text size="11px" c="dimmed">
                      Распределено: {formatMoney(fromKopeks(splitSumKopeks))}
                    </Text>
                    {splitDiffKopeks === 0 ? (
                      <Badge size="xs" color="teal" variant="light">
                        Сумма совпадает
                      </Badge>
                    ) : (
                      <Text size="11px" fw={600} c="red" className="tabular-nums">
                        {splitDiffKopeks > 0
                          ? `Осталось: ${formatMoney(fromKopeks(splitDiffKopeks))}`
                          : `Переплата: ${formatMoney(fromKopeks(Math.abs(splitDiffKopeks)))}`}
                      </Text>
                    )}
                  </Group>
                </Stack>
              </Paper>
            )}
          </Stack>

          <Box className="crm-sticky-modal-footer">
            <Stack gap="xs">
              <Group justify="space-between" align="baseline">
                <Text size="sm" fw={700}>
                  К оплате при выдаче
                </Text>
                <Text size="xl" fw={800} c="teal.7" className="tabular-nums">
                  {formatMoney(dueRub)}
                </Text>
              </Group>

              <Group justify="flex-end" grow={isMobile} gap="xs">
                <Button variant="default" className="crm-touch-btn" onClick={onClose}>
                  Отмена
                </Button>
                <Button
                  type="submit"
                  color="teal"
                  className="crm-touch-btn"
                  loading={completeMutation.isPending}
                  disabled={watchedMode === 'split' && splitDiffKopeks !== 0}
                >
                  Подтвердить выдачу
                </Button>
              </Group>
            </Stack>
          </Box>
        </form>
      )}
    </SafeModal>
  );
}
