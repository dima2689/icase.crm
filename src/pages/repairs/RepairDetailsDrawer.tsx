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
  Divider,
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
  TextInput,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  AlertCircle,
  AlertTriangle,
  Ban,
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
  Save,
  ShieldCheck,
  Trash2,
  User,
  Wallet,
  Wrench,
  ZoomIn,
} from 'lucide-react';
import { Controller, useForm } from 'react-hook-form';
import { useShopSettings } from '../../api/pos';
import {
  useAddRepairPart,
  useAddRepairWork,
  useAvailableServiceParts,
  useCancelRepairOrder,
  useCompleteRepair,
  useDeleteRepairWork,
  useRecordRepairPrepayment,
  useRepairDetails,
  useRepairStaffOptions,
  useReturnRepairPart,
  useServicePriceCatalog,
  useUpdateRepairPricing,
  useUpdateRepairStatus,
  useUpdateRepairWork,
} from '../../api/repairs';
import {
  REPAIR_STATUS_META,
  type RepairRecord,
  type RepairServiceLine,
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
  const staffOptionsQuery = useRepairStaffOptions(Boolean(repairId));
  const { activeServices: localCatalogServices } = useServicesCatalog();

  const [quickCatalogPickId, setQuickCatalogPickId] = useState<string | null>(null);
  const [saveCustomWorkToCatalog, setSaveCustomWorkToCatalog] = useState<boolean>(true);

  // Состояние инлайн-редактирования строки работы (название + кол-во + цена)
  const [editingWorkId, setEditingWorkId] = useState<number | null>(null);
  const [editingWorkName, setEditingWorkName] = useState<string>('');
  const [editingWorkQty, setEditingWorkQty] = useState<number>(1);
  const [editingWorkPrice, setEditingWorkPrice] = useState<number>(0);

  // Состояние блока стоимости, внешних запчастей, гарантии и предоплаты
  const [estimateDraft, setEstimateDraft] = useState<number>(0);
  const [approvedChecked, setApprovedChecked] = useState<boolean>(false);
  const [externalPartsDraft, setExternalPartsDraft] = useState<number>(0);
  const [warrantyDaysDraft, setWarrantyDaysDraft] = useState<number>(90);
  const [closedFinalPriceDraft, setClosedFinalPriceDraft] = useState<number>(0);

  const [prepayBoxOpen, setPrepayBoxOpen] = useState<boolean>(false);
  const [prepayAmountDraft, setPrepayAmountDraft] = useState<number>(0);
  const [prepayMethodDraft, setPrepayMethodDraft] = useState<'cash' | 'card' | 'sbp'>('cash');

  const [cancelModalOpen, setCancelModalOpen] = useState<boolean>(false);

  const mergedRepairCatalog = useMemo(() => {
    const list: Array<{ id: string; name: string; price: number; dbId: string | null }> = [];
    const seen = new Set<string>();
    for (const dbSvc of serviceCatalogQuery.data ?? []) {
      const key = dbSvc.name.trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      list.push({ id: `db:${dbSvc.id}`, name: dbSvc.name.trim(), price: dbSvc.price, dbId: dbSvc.id });
    }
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
      list.push({ id: `local:${svc.id}`, name: svc.name.trim(), price: svc.price, dbId: null });
    }
    return list;
  }, [repairsCfg.dictionaries.services, localCatalogServices, serviceCatalogQuery.data]);

  const availablePartsQuery = useAvailableServiceParts(repairPoint);

  const updateStatusMutation = useUpdateRepairStatus();
  const updatePricingMutation = useUpdateRepairPricing();
  const addWorkMutation = useAddRepairWork();
  const updateWorkMutation = useUpdateRepairWork();
  const deleteWorkMutation = useDeleteRepairWork();
  const addPartMutation = useAddRepairPart();
  const returnPartMutation = useReturnRepairPart();
  const recordPrepayMutation = useRecordRepairPrepayment();

  const [diagnosisDraft, setDiagnosisDraft] = useState('');
  const [workName, setWorkName] = useState('');
  const [workQty, setWorkQty] = useState<number>(1);
  const [workPrice, setWorkPrice] = useState<number>(0);
  const [selectedPartProductId, setSelectedPartProductId] = useState<string | null>(null);
  const [partPriceMode, setPartPriceMode] = useState<'retail' | 'included'>('retail');
  const [previewPhotoUrl, setPreviewPhotoUrl] = useState<string | null>(null);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [editIntakeOpen, setEditIntakeOpen] = useState(false);
  const [passcodeRevealed, setPasscodeRevealed] = useState(false);
  const [printingAct, setPrintingAct] = useState(false);
  const [printingWarranty, setPrintingWarranty] = useState(false);

  const isClosed = repair?.status === 'done' || repair?.status === 'cancel';
  const isManagerOrOwner = isOwnerOrAdminUser(staff);
  const perms = usePermissions(staff);
  const canInstallParts = perms.canInstallRepairParts;
  const canEditOrder = !isClosed || isManagerOrOwner;

  const extraConditionChips = useMemo(
    () => getVisibleDictionaryLabels(repairsCfg.dictionaries.conditionChips),
    [repairsCfg.dictionaries.conditionChips],
  );

  const intakeSnapshot = useMemo(
    () =>
      repair
        ? parseRepairRecordToIntakeSnapshot(repair, {
            extraFaultChips: getVisibleDictionaryLabels(repairsCfg.dictionaries.faultChips),
            extraKitChips: getVisibleDictionaryLabels(repairsCfg.dictionaries.equipmentChips),
            extraConditionChips,
          })
        : null,
    [
      repair,
      repairsCfg.dictionaries.faultChips,
      repairsCfg.dictionaries.equipmentChips,
      extraConditionChips,
    ],
  );

  useEffect(() => {
    if (!repair) return;
    setDiagnosisDraft(repair.diagnosis ?? '');
    setPasscodeRevealed(false);
    setEditingWorkId(null);
    setPrepayBoxOpen(false);
    setPrepayAmountDraft(0);
    const activeEstimate =
      repair.approvedSum && repair.approvedSum > 0 ? repair.approvedSum : repair.estimate ?? 0;
    setEstimateDraft(activeEstimate);
    setApprovedChecked(Boolean(repair.approved));
    setExternalPartsDraft(intakeSnapshot?.partsCostRub ?? 0);
    setWarrantyDaysDraft(repair.warrantyDays ?? 90);
    setClosedFinalPriceDraft(repair.finalPrice > 0 ? repair.finalPrice : repair.computedTotal);
  }, [
    repair?.id,
    repair?.diagnosis,
    repair?.estimate,
    repair?.approvedSum,
    repair?.approved,
    repair?.warrantyDays,
    repair?.finalPrice,
    repair?.computedTotal,
    intakeSnapshot?.partsCostRub,
  ]);

  const services = repair?.services ?? [];
  const activeParts = (repair?.parts ?? []).filter((p) => !p.returned);

  const worksTotalK = services.reduce(
    (acc, s) => acc + toKopeks(s.price) * Math.max(1, Number(s.qty) || 1),
    0,
  );
  const partsTotalK = activeParts.reduce(
    (acc, p) => acc + toKopeks(p.price) * Math.max(1, Number(p.qty) || 1),
    0,
  );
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

  const cashRecordedPaidRub = repair?.paidAmount ?? 0;
  const displayedPrepayRub =
    cashRecordedPaidRub > 0 ? cashRecordedPaidRub : intakeSnapshot?.prepaymentRub ?? 0;
  const displayedDueRub = fromKopeks(
    Math.max(0, toKopeks(baseTotalRub) - toKopeks(displayedPrepayRub)),
  );
  const checkoutDueRub = fromKopeks(
    Math.max(0, toKopeks(baseTotalRub) - toKopeks(cashRecordedPaidRub)),
  );

  const masterSelectData = useMemo(() => {
    const list = staffOptionsQuery.data ?? [];
    const opts = [{ value: '__none__', label: 'Не назначен' }];
    const seen = new Set<string>();
    if (repair?.masterId && repair.masterName && repair.masterName !== 'Не назначен') {
      seen.add(repair.masterId);
      opts.push({ value: repair.masterId, label: repair.masterName });
    }
    for (const st of list) {
      if (seen.has(st.id)) continue;
      seen.add(st.id);
      opts.push({ value: st.id, label: st.fullName });
    }
    return opts;
  }, [staffOptionsQuery.data, repair?.masterId, repair?.masterName]);

  const quickServiceChips = useMemo(() => {
    const existingNamesLower = new Set(services.map((s) => s.name.trim().toLowerCase()));
    return mergedRepairCatalog
      .filter((item) => !existingNamesLower.has(item.name.trim().toLowerCase()))
      .slice(0, 6);
  }, [mergedRepairCatalog, services]);

  const handleQuickAddFromCatalog = async (catalogId: string | null) => {
    setQuickCatalogPickId(null);
    if (!repair || !catalogId) return;
    const found = mergedRepairCatalog.find((x) => x.id === catalogId);
    if (!found) return;
    try {
      await addWorkMutation.mutateAsync({
        repairId: repair.id,
        name: found.name,
        price: found.price,
        qty: 1,
        serviceId: found.dbId,
      });
      notifications.show({
        color: 'teal',
        title: 'Работа добавлена в заказ',
        message: `${found.name} (${formatMoney(found.price)})`,
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Не удалось добавить работу',
        message: err instanceof Error ? err.message : 'Проверьте права доступа',
      });
    }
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

  const handleMasterChange = async (nextVal: string | null) => {
    if (!repair || !nextVal) return;
    const nextMasterId = nextVal === '__none__' ? null : nextVal;
    if ((repair.masterId ?? null) === nextMasterId) return;
    try {
      await updateStatusMutation.mutateAsync({
        repairId: repair.id,
        masterId: nextMasterId,
      });
      const chosenLabel =
        masterSelectData.find((m) => m.value === nextVal)?.label || 'Не назначен';
      notifications.show({
        color: 'teal',
        title: 'Мастер обновлён',
        message: `Назначен: ${chosenLabel}`,
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Не удалось назначить мастера',
        message: err instanceof Error ? err.message : 'Проверьте права доступа',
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
        message: 'Введите название выполненной работы или выберите услугу из прайса',
      });
      return;
    }

    const cleanName = workName.trim();
    const cleanPrice = Math.max(0, Number(workPrice) || 0);
    const cleanQty = Math.max(1, Math.min(999, Math.round(Number(workQty) || 1)));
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
        qty: cleanQty,
        serviceId: matchedSvc?.id ?? null,
        persistToServicesCatalog: saveCustomWorkToCatalog,
      });
      setWorkName('');
      setWorkQty(1);
      setWorkPrice(0);
      notifications.show({
        color: 'teal',
        title: 'Работа добавлена',
        message: `${cleanName} · ${cleanQty > 1 ? `${cleanQty} × ` : ''}${formatMoney(cleanPrice)}`,
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Не удалось добавить работу',
        message: err instanceof Error ? err.message : 'Проверьте статус ремонта',
      });
    }
  };

  const startEditingWorkRow = (svc: RepairServiceLine) => {
    setEditingWorkId(svc.id);
    setEditingWorkName(svc.name);
    setEditingWorkQty(Math.max(1, Number(svc.qty) || 1));
    setEditingWorkPrice(Math.max(0, Number(svc.price) || 0));
  };

  const handleSaveEditedWorkRow = async (svc: RepairServiceLine) => {
    if (!repair) return;
    const cleanName = editingWorkName.trim();
    if (!cleanName) {
      notifications.show({
        color: 'orange',
        title: 'Введите название работы',
        message: 'Название работы не может быть пустым',
      });
      return;
    }
    try {
      await updateWorkMutation.mutateAsync({
        workLineId: svc.id,
        repairId: repair.id,
        name: cleanName,
        price: Math.max(0, Number(editingWorkPrice) || 0),
        qty: Math.max(1, Math.min(999, Math.round(Number(editingWorkQty) || 1))),
      });
      setEditingWorkId(null);
      notifications.show({
        color: 'teal',
        title: 'Работа обновлена',
        message: `${cleanName} — сохранено`,
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Не удалось обновить работу',
        message: err instanceof Error ? err.message : 'Проверьте соединение',
      });
    }
  };

  const handleDeleteWorkRow = async (svc: RepairServiceLine) => {
    if (!repair) return;
    try {
      await deleteWorkMutation.mutateAsync({
        workLineId: svc.id,
        repairId: repair.id,
      });
      if (editingWorkId === svc.id) {
        setEditingWorkId(null);
      }
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Не удалось удалить работу',
        message: err instanceof Error ? err.message : 'Проверьте права доступа',
      });
    }
  };

  const handleSaveExternalPartsCost = async () => {
    if (!repair) return;
    const safeParts = Math.max(0, Number(externalPartsDraft) || 0);
    const nextEst = fromKopeks(worksTotalK + toKopeks(safeParts));
    try {
      await updatePricingMutation.mutateAsync({
        repairId: repair.id,
        externalPartsCost: safeParts,
        currentAppearance: repair.appearance,
        extraConditionChips,
        estimate: worksTotalK > 0 || safeParts > 0 ? nextEst : repair.estimate,
      });
      notifications.show({
        color: 'teal',
        title: 'Стоимость запчастей обновлена',
        message: safeParts > 0 ? formatMoney(safeParts) : 'Оценка внешних запчастей сброшена',
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Не удалось обновить стоимость запчастей',
        message: err instanceof Error ? err.message : 'Проверьте права доступа',
      });
    }
  };

  const handleSavePricingCard = async () => {
    if (!repair) return;
    const hasDetailedLines = services.length > 0 || activeParts.length > 0;
    const safeEst = hasDetailedLines
      ? fromKopeks(linesSumK)
      : Math.max(0, Number(estimateDraft) || 0);
    const safeWarranty = Math.max(0, Math.min(1095, Math.round(Number(warrantyDaysDraft) || 0)));

    try {
      await updatePricingMutation.mutateAsync({
        repairId: repair.id,
        estimate: safeEst,
        approved: approvedChecked,
        approvedSum: approvedChecked ? safeEst : null,
        warrantyDays: safeWarranty,
        ...(isClosed && isManagerOrOwner
          ? {
              isClosedOrder: true,
              finalPrice: Math.max(0, Number(closedFinalPriceDraft) || 0),
            }
          : {}),
      });
      notifications.show({
        color: 'teal',
        title: 'Стоимость и параметры заказа сохранены',
        message: isClosed
          ? `Итоговая сумма: ${formatMoney(closedFinalPriceDraft)} · Гарантия: ${safeWarranty} дн.`
          : `Сумма: ${formatMoney(safeEst)}${approvedChecked ? ' (согласовано)' : ''} · Гарантия: ${safeWarranty} дн.`,
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Не удалось сохранить стоимость',
        message: err instanceof Error ? err.message : 'Проверьте права доступа',
      });
    }
  };

  const handleRecordPrepayment = async () => {
    if (!repair) return;
    const amount = Math.max(0, Number(prepayAmountDraft) || 0);
    if (amount <= 0) {
      notifications.show({
        color: 'orange',
        title: 'Укажите сумму предоплаты',
        message: 'Сумма аванса должна быть больше 0 ₽',
      });
      return;
    }
    const requireShift = shopSettingsQuery.data?.requireShift ?? true;
    if ((requireShift || prepayMethodDraft === 'cash') && !currentShift) {
      notifications.show({
        color: 'red',
        title: 'Кассовая смена закрыта',
        message: 'Откройте смену на точке перед приёмом предоплаты в кассу',
      });
      onRequestOpenShift();
      return;
    }
    try {
      await recordPrepayMutation.mutateAsync({
        repairId: repair.id,
        amount,
        method: prepayMethodDraft,
      });
      setPrepayAmountDraft(0);
      setPrepayBoxOpen(false);
      notifications.show({
        color: 'teal',
        title: 'Предоплата принята',
        message: `Внесено ${formatMoney(amount)} по заказу №${repair.num}`,
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Ошибка приёма предоплаты',
        message: err instanceof Error ? err.message : 'Проверьте остаток по заказу и кассовую смену',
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
    if (!repair) return;
    try {
      await returnPartMutation.mutateAsync({ partLineId, repairId: repair.id });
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
  const activeSavedEstimate =
    repair?.approvedSum && repair.approvedSum > 0 ? repair.approvedSum : repair?.estimate ?? 0;
  const pricingDirty = Boolean(
    repair &&
      ((services.length === 0 &&
        activeParts.length === 0 &&
        toKopeks(estimateDraft) !== toKopeks(activeSavedEstimate)) ||
        approvedChecked !== Boolean(repair.approved) ||
        Math.round(Number(warrantyDaysDraft) || 0) !== (repair.warrantyDays ?? 90) ||
        (isClosed &&
          isManagerOrOwner &&
          toKopeks(closedFinalPriceDraft) !==
            toKopeks(repair.finalPrice > 0 ? repair.finalPrice : repair.computedTotal))),
  );
  const externalPartsDirty = Boolean(
    intakeSnapshot && toKopeks(externalPartsDraft) !== toKopeks(intakeSnapshot.partsCostRub),
  );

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
                {/* 1. Блок «Устройство + IMEI», редактирование заказа, мастер и быстрые статусы */}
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
                              до{' '}
                              {new Date(`${repair.dueDate.slice(0, 10)}T00:00:00`).toLocaleDateString(
                                'ru-RU',
                              )}
                            </Badge>
                          ) : null}
                        </Group>

                        <Group gap={4} mt={3} align="center" wrap="wrap">
                          <Text size="xs" c="dimmed" className="mono-imei">
                            IMEI / S/N: <b>{repair.imei ? repair.imei : 'Без серийника'}</b>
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

                      <Group gap={6} wrap="wrap">
                        {canEditOrder && (
                          <Button
                            size="xs"
                            variant="light"
                            color="blue"
                            leftSection={<Pencil size={13} />}
                            onClick={() => setEditIntakeOpen(true)}
                            data-testid="repair-edit-intake-btn"
                          >
                            Редактировать заказ
                          </Button>
                        )}
                        {!isClosed && (
                          <Tooltip label="Отказ от ремонта / отмена заказа">
                            <Button
                              size="xs"
                              variant="subtle"
                              color="red"
                              leftSection={<Ban size={13} />}
                              onClick={() => setCancelModalOpen(true)}
                              data-testid="repair-cancel-order-btn"
                            >
                              Отменить
                            </Button>
                          </Tooltip>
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

                    {repair.status === 'cancel' && repair.cancelReason && (
                      <Alert color="red" variant="light" py={6} px="xs">
                        <Text size="xs">
                          <b>Причина отмены:</b> {repair.cancelReason}
                        </Text>
                      </Alert>
                    )}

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

                    <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs" style={{ alignItems: 'center' }}>
                      <Text size="11px" c="dimmed">
                        Принят: {formatDateTime(repair.createdAt)} · Точка: {repair.pointName}
                      </Text>

                      <SafeSelect
                        size="xs"
                        label="Ответственный мастер"
                        disabled={!canEditOrder || updateStatusMutation.isPending}
                        data={masterSelectData}
                        value={repair.masterId || '__none__'}
                        onChange={(val) => void handleMasterChange(val)}
                        allowDeselect={false}
                        data-testid="repair-master-select"
                      />
                    </SimpleGrid>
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
                        Приёмка, доступ и диагностика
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

                    {/* Код-пароль устройства */}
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

                    {/* Заявленная неисправность */}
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

                    {/* Внешний вид и комплектация */}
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
                          <Text
                            size="xs"
                            c={intakeSnapshot.cleanAppearanceSummary ? undefined : 'dimmed'}
                          >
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
                        disabled={!canEditOrder}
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

                {/* 4. Выполненные работы (добавление в 1 клик + полное редактирование названия, кол-ва и цены) */}
                <Paper
                  p="sm"
                  radius="md"
                  withBorder
                  style={{ borderColor: '#E2E8F0' }}
                  data-testid="repair-works-section"
                >
                  <Stack gap="xs">
                    <Group justify="space-between" align="center">
                      <Group gap={6}>
                        <Wrench size={15} color="#2563EB" />
                        <Text size="xs" fw={700} tt="uppercase">
                          Работы и услуги ({services.length})
                        </Text>
                      </Group>
                      <Text size="sm" fw={800} c="blue.7" className="tabular-nums">
                        {formatMoney(fromKopeks(worksTotalK))}
                      </Text>
                    </Group>

                    {services.length === 0 ? (
                      <Text size="xs" c="dimmed">
                        Работы пока не добавлены. Выберите услугу из прайса ниже или введите свою
                        работу со стоимостью (предварительная оценка: {formatMoney(repair.estimate)}).
                      </Text>
                    ) : (
                      <Stack gap={6}>
                        {services.map((svc) => {
                          const qty = Math.max(1, Number(svc.qty) || 1);
                          const lineTotal = fromKopeks(toKopeks(svc.price) * qty);
                          const isEditingThis = editingWorkId === svc.id && canEditOrder;

                          return (
                            <Paper
                              key={svc.id}
                              p="xs"
                              radius="sm"
                              withBorder
                              style={{
                                backgroundColor: isEditingThis ? '#EFF6FF' : '#F8FAFC',
                                borderColor: isEditingThis ? '#93C5FD' : '#E2E8F0',
                              }}
                              data-testid={`repair-work-row-${svc.id}`}
                            >
                              {isEditingThis ? (
                                <Stack gap={6} data-testid="repair-inline-work-editor">
                                  <TextInput
                                    size="xs"
                                    label="Название работы"
                                    value={editingWorkName}
                                    data-testid="repair-edit-work-name-input"
                                    onChange={(e) => setEditingWorkName(e.currentTarget.value)}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') {
                                        e.preventDefault();
                                        void handleSaveEditedWorkRow(svc);
                                      } else if (e.key === 'Escape') {
                                        setEditingWorkId(null);
                                      }
                                    }}
                                  />
                                  <Group gap={6} align="flex-end" wrap="wrap">
                                    <SafeNumberInput
                                      size="xs"
                                      w={78}
                                      label="Кол-во"
                                      min={1}
                                      max={999}
                                      allowDecimal={false}
                                      value={editingWorkQty}
                                      data-testid="repair-edit-work-qty-input"
                                      onChange={(val) =>
                                        setEditingWorkQty(Math.max(1, Math.round(Number(val) || 1)))
                                      }
                                    />
                                    <MoneyInput
                                      size="xs"
                                      style={{ flex: '1 1 120px' }}
                                      label="Цена за 1 шт. (₽)"
                                      value={editingWorkPrice}
                                      data-testid="repair-edit-work-price-input"
                                      onChange={(val) => setEditingWorkPrice(val)}
                                    />
                                    <Group gap={4} wrap="nowrap">
                                      <Button
                                        size="xs"
                                        color="teal"
                                        leftSection={<Check size={13} />}
                                        loading={updateWorkMutation.isPending}
                                        data-testid="repair-save-work-btn"
                                        onClick={() => void handleSaveEditedWorkRow(svc)}
                                      >
                                        Сохранить
                                      </Button>
                                      <Button
                                        size="xs"
                                        variant="default"
                                        onClick={() => setEditingWorkId(null)}
                                      >
                                        Отмена
                                      </Button>
                                    </Group>
                                  </Group>
                                </Stack>
                              ) : (
                                <Group justify="space-between" wrap="nowrap" gap="xs">
                                  <Box
                                    style={{
                                      flex: 1,
                                      minWidth: 0,
                                      cursor: canEditOrder ? 'pointer' : 'default',
                                    }}
                                    onClick={() => {
                                      if (canEditOrder) startEditingWorkRow(svc);
                                    }}
                                  >
                                    <Text size="xs" fw={600} lineClamp={2}>
                                      {svc.name}
                                    </Text>
                                    {qty > 1 && (
                                      <Text size="11px" c="dimmed" className="tabular-nums">
                                        {qty} шт. × {formatMoney(svc.price)}
                                      </Text>
                                    )}
                                  </Box>
                                  <Group gap={6} wrap="nowrap">
                                    <Text
                                      size="xs"
                                      fw={700}
                                      className="tabular-nums"
                                      style={{ cursor: canEditOrder ? 'pointer' : 'default' }}
                                      onClick={() => {
                                        if (canEditOrder) startEditingWorkRow(svc);
                                      }}
                                    >
                                      {formatMoney(lineTotal)}
                                    </Text>
                                    {canEditOrder && (
                                      <>
                                        <Tooltip label="Редактировать работу и стоимость">
                                          <ActionIcon
                                            size="sm"
                                            color="blue"
                                            variant="light"
                                            onClick={() => startEditingWorkRow(svc)}
                                            aria-label="Изменить работу"
                                            data-testid={`repair-edit-work-btn-${svc.id}`}
                                          >
                                            <Pencil size={12} />
                                          </ActionIcon>
                                        </Tooltip>
                                        <Tooltip label="Удалить работу">
                                          <ActionIcon
                                            size="sm"
                                            color="red"
                                            variant="subtle"
                                            loading={deleteWorkMutation.isPending}
                                            onClick={() => void handleDeleteWorkRow(svc)}
                                            aria-label="Удалить работу"
                                            data-testid={`repair-delete-work-btn-${svc.id}`}
                                          >
                                            <Trash2 size={13} />
                                          </ActionIcon>
                                        </Tooltip>
                                      </>
                                    )}
                                  </Group>
                                </Group>
                              )}
                            </Paper>
                          );
                        })}
                      </Stack>
                    )}

                    {canEditOrder && (
                      <Stack gap={8} pt={2}>
                        <SafeSelect
                          size="xs"
                          label="Добавить работу из справочника (в 1 клик)"
                          placeholder="Поиск услуги в прайсе — выберите для мгновенного добавления…"
                          searchable
                          clearable
                          value={quickCatalogPickId}
                          onChange={(val) => void handleQuickAddFromCatalog(val)}
                          data={mergedRepairCatalog.map((item) => ({
                            value: String(item.id),
                            label: `${item.name} — ${item.price === 0 ? '0 ₽' : formatMoney(item.price)}`,
                          }))}
                          data-testid="repair-quick-add-catalog-select"
                        />

                        {quickServiceChips.length > 0 && (
                          <Group gap={5} wrap="wrap">
                            {quickServiceChips.map((item) => (
                              <Button
                                key={item.id}
                                type="button"
                                size="compact-xs"
                                radius="xl"
                                variant="light"
                                color="gray"
                                leftSection={<Plus size={11} />}
                                disabled={addWorkMutation.isPending}
                                onClick={() => void handleQuickAddFromCatalog(item.id)}
                              >
                                {item.name} · {item.price === 0 ? '0 ₽' : formatMoney(item.price)}
                              </Button>
                            ))}
                          </Group>
                        )}

                        <Paper
                          p="xs"
                          radius="sm"
                          withBorder
                          style={{ borderColor: '#E2E8F0', backgroundColor: '#F8FAFC' }}
                        >
                          <Stack gap={6}>
                            <Text size="11px" fw={700} c="dimmed">
                              + Добавить произвольную работу / услугу
                            </Text>
                            <Group gap={6} align="flex-end" wrap="wrap">
                              <Autocomplete
                                size="xs"
                                style={{ flex: '1 1 180px', minWidth: 0 }}
                                placeholder="Название работы или услуги…"
                                data={mergedRepairCatalog.map((s) => s.name)}
                                value={workName}
                                data-testid="repair-drawer-custom-work-name"
                                onChange={(val) => {
                                  setWorkName(val);
                                  const found = mergedRepairCatalog.find(
                                    (s) => s.name.trim().toLowerCase() === val.trim().toLowerCase(),
                                  );
                                  if (found && found.price >= 0 && !workPrice) {
                                    setWorkPrice(found.price);
                                  }
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    void handleAddWork();
                                  }
                                }}
                              />
                              <SafeNumberInput
                                size="xs"
                                w={68}
                                placeholder="Шт."
                                aria-label="Количество работ"
                                min={1}
                                max={999}
                                allowDecimal={false}
                                hideControls
                                value={workQty}
                                data-testid="repair-drawer-custom-work-qty"
                                onChange={(safeNum) =>
                                  setWorkQty(Math.max(1, Math.round(Number(safeNum) || 1)))
                                }
                              />
                              <MoneyInput
                                size="xs"
                                w={112}
                                placeholder="Цена ₽"
                                aria-label="Цена произвольной работы"
                                value={workPrice}
                                data-testid="repair-drawer-custom-work-price"
                                onChange={(val) => setWorkPrice(val)}
                              />
                              <Button
                                size="xs"
                                color="blue"
                                leftSection={<Plus size={13} />}
                                loading={addWorkMutation.isPending}
                                data-testid="repair-drawer-custom-work-submit"
                                onClick={() => void handleAddWork()}
                              >
                                Добавить
                              </Button>
                            </Group>
                            <Checkbox
                              size="xs"
                              label="Сохранить в справочник услуг для следующих ремонтов"
                              checked={saveCustomWorkToCatalog}
                              onChange={(e) => setSaveCustomWorkToCatalog(e.currentTarget.checked)}
                            />
                          </Stack>
                        </Paper>
                      </Stack>
                    )}
                  </Stack>
                </Paper>

                {/* 5. Запчасти (списание со склада + редактирование стоимости внешних запчастей) */}
                <Paper
                  p="sm"
                  radius="md"
                  withBorder
                  style={{ borderColor: '#E2E8F0' }}
                  data-testid="repair-parts-section"
                >
                  <Stack gap="xs">
                    <Group justify="space-between" align="center">
                      <Group gap={6}>
                        <Cpu size={15} color="#0D9488" />
                        <Text size="xs" fw={700} tt="uppercase">
                          Запчасти ({activeParts.length})
                        </Text>
                      </Group>
                      <Text size="xs" fw={700} className="tabular-nums">
                        {formatMoney(fromKopeks(partsTotalK + intakePartsOnlyK))}
                      </Text>
                    </Group>

                    {activeParts.length > 0 && (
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

                    {/* Если со склада ничего не списано — разрешаем задать/изменить стоимость внешних запчастей напрямую */}
                    {activeParts.length === 0 && canEditOrder && (
                      <Paper
                        p="xs"
                        radius="sm"
                        style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}
                      >
                        <Group gap="xs" align="flex-end" wrap="wrap">
                          <MoneyInput
                            size="xs"
                            style={{ flex: '1 1 180px' }}
                            label="Стоимость запчастей без списания со склада (₽)"
                            placeholder="0"
                            value={externalPartsDraft}
                            data-testid="repair-external-parts-cost-input"
                            onChange={(val) => setExternalPartsDraft(val)}
                          />
                          {externalPartsDirty && (
                            <Button
                              size="xs"
                              color="teal"
                              variant="light"
                              loading={updatePricingMutation.isPending}
                              data-testid="repair-save-external-parts-btn"
                              onClick={() => void handleSaveExternalPartsCost()}
                            >
                              Сохранить запчасти
                            </Button>
                          )}
                        </Group>
                      </Paper>
                    )}

                    {!isClosed && repairPoint?.serviceWh && canInstallParts && (
                      <Stack gap={6}>
                        <SafeSelect
                          size="xs"
                          searchable
                          clearable
                          label="Списать запчасть со склада сервиса"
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
                  </Stack>
                </Paper>

                {/* 6. Управление стоимостью, согласованием, гарантией и предоплатой */}
                <Paper
                  p="sm"
                  radius="md"
                  withBorder
                  style={{ borderColor: '#CBD5E1', backgroundColor: '#FFFFFF' }}
                  data-testid="repair-pricing-section"
                >
                  <Stack gap="xs">
                    <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                      <Group gap={6}>
                        <Wallet size={15} color="#2563EB" />
                        <Text size="xs" fw={700} tt="uppercase">
                          Стоимость, согласование и расчёты
                        </Text>
                      </Group>
                      {repair.approved && (
                        <Badge size="xs" color="teal" variant="light">
                          Согласовано с клиентом
                        </Badge>
                      )}
                    </Group>

                    <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
                      {isClosed && isManagerOrOwner ? (
                        <MoneyInput
                          size="xs"
                          label="Итоговая сумма закрытого заказа (₽)"
                          value={closedFinalPriceDraft}
                          data-testid="repair-closed-final-price-input"
                          onChange={(val) => setClosedFinalPriceDraft(val)}
                        />
                      ) : services.length > 0 || activeParts.length > 0 ? (
                        <Box>
                          <Text size="xs" fw={600} mb={4}>
                            Сумма по работам и запчастям
                          </Text>
                          <Paper
                            px="xs"
                            py={6}
                            radius="sm"
                            style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}
                          >
                            <Text size="sm" fw={800} c="blue.7" className="tabular-nums">
                              {formatMoney(fromKopeks(linesSumK))}
                            </Text>
                            <Text size="10px" c="dimmed">
                              Складывается автоматически из строк работ и запчастей выше
                            </Text>
                          </Paper>
                        </Box>
                      ) : (
                        <MoneyInput
                          size="xs"
                          label="Стоимость ремонта / согласованная оценка (₽)"
                          placeholder="0"
                          disabled={!canEditOrder}
                          value={estimateDraft}
                          data-testid="repair-pricing-estimate-input"
                          onChange={(val) => setEstimateDraft(val)}
                        />
                      )}

                      <SafeNumberInput
                        size="xs"
                        label="Гарантия на ремонт (дней)"
                        min={0}
                        max={1095}
                        allowDecimal={false}
                        disabled={!canEditOrder}
                        value={warrantyDaysDraft}
                        data-testid="repair-pricing-warranty-input"
                        onChange={(val) =>
                          setWarrantyDaysDraft(Math.max(0, Math.round(Number(val) || 0)))
                        }
                      />
                    </SimpleGrid>

                    {canEditOrder && (
                      <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                        <Checkbox
                          size="xs"
                          label="Стоимость согласована с клиентом"
                          checked={approvedChecked}
                          data-testid="repair-pricing-approved-checkbox"
                          onChange={(e) => setApprovedChecked(e.currentTarget.checked)}
                        />

                        {pricingDirty && (
                          <Button
                            size="xs"
                            color="blue"
                            leftSection={<Save size={13} />}
                            loading={updatePricingMutation.isPending}
                            data-testid="repair-save-pricing-btn"
                            onClick={() => void handleSavePricingCard()}
                          >
                            Сохранить стоимость
                          </Button>
                        )}
                      </Group>
                    )}

                    <Divider color="#E2E8F0" />

                    {/* Предоплата по заказу */}
                    <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                      <Box>
                        <Text size="xs" c="dimmed">
                          Внесено предоплаты:{' '}
                          <b className="tabular-nums">{formatMoney(displayedPrepayRub)}</b>
                        </Text>
                      </Box>
                      {!isClosed && (
                        <Button
                          size="compact-xs"
                          variant={prepayBoxOpen ? 'filled' : 'light'}
                          color="teal"
                          leftSection={<Plus size={12} />}
                          data-testid="repair-open-prepay-btn"
                          onClick={() => setPrepayBoxOpen((o) => !o)}
                        >
                          Внести предоплату
                        </Button>
                      )}
                    </Group>

                    {!isClosed && prepayBoxOpen && (
                      <Paper
                        p="xs"
                        radius="sm"
                        style={{ backgroundColor: '#F0FDFA', border: '1px solid #99F6E4' }}
                      >
                        <Stack gap={6}>
                          <Group gap={6} align="flex-end" wrap="wrap">
                            <MoneyInput
                              size="xs"
                              style={{ flex: '1 1 130px' }}
                              label="Сумма аванса (₽)"
                              placeholder="1000"
                              value={prepayAmountDraft}
                              data-testid="repair-prepay-amount-input"
                              onChange={(val) => setPrepayAmountDraft(val)}
                            />
                            <SegmentedControl
                              size="xs"
                              value={prepayMethodDraft}
                              onChange={(v) => setPrepayMethodDraft(v as 'cash' | 'card' | 'sbp')}
                              data={[
                                { label: 'Нал', value: 'cash' },
                                { label: 'Карта', value: 'card' },
                                { label: 'СБП', value: 'sbp' },
                              ]}
                            />
                            <Button
                              size="xs"
                              color="teal"
                              loading={recordPrepayMutation.isPending}
                              data-testid="repair-submit-prepay-btn"
                              onClick={() => void handleRecordPrepayment()}
                            >
                              Принять
                            </Button>
                          </Group>
                        </Stack>
                      </Paper>
                    )}
                  </Stack>
                </Paper>
              </Stack>
            </ScrollArea>

            {/* 7. Закреплённый подвал карточки ремонта */}
            <Box pt="xs" style={{ borderTop: '1px solid #E2E8F0', flexShrink: 0 }}>
              <Stack gap="xs">
                <Group justify="space-between" align="baseline">
                  <Box>
                    <Text size="xs" c="dimmed">
                      {repair.status === 'done' ? 'Оплачено по заказу' : 'Итого к оплате'}
                    </Text>
                    {displayedPrepayRub > 0 && repair.status !== 'done' && (
                      <Text size="11px" c="teal" className="tabular-nums">
                        Общая сумма {formatMoney(baseTotalRub)} − аванс{' '}
                        {formatMoney(displayedPrepayRub)}
                      </Text>
                    )}
                  </Box>
                  <Text
                    size="xl"
                    fw={800}
                    c="blue.7"
                    className="tabular-nums"
                    data-testid="repair-drawer-total-due"
                  >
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
                      data-testid="repair-open-checkout-btn"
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

      {/* Модалка полного редактирования заказа */}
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

      {/* Модалка отмены / отказа от ремонта (repair_cancel) */}
      {repair && (
        <CancelRepairModal
          opened={cancelModalOpen}
          onClose={() => setCancelModalOpen(false)}
          repair={repair}
          alreadyPaid={cashRecordedPaidRub}
          currentShift={currentShift}
          onRequestOpenShift={onRequestOpenShift}
        />
      )}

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

/* ── Модалка отмены / отказа от ремонта (`repair_cancel`) ──────────────────── */

interface CancelRepairModalProps {
  opened: boolean;
  onClose: () => void;
  repair: RepairRecord;
  alreadyPaid: number;
  currentShift: ShiftRecord | null;
  onRequestOpenShift: () => void;
}

function CancelRepairModal({
  opened,
  onClose,
  repair,
  alreadyPaid,
  currentShift,
  onRequestOpenShift,
}: CancelRepairModalProps) {
  const { isMobile } = useResponsive();
  const settingsQuery = useShopSettings();
  const requireShift = settingsQuery.data?.requireShift ?? true;
  const cancelMutation = useCancelRepairOrder();

  const [reason, setReason] = useState('Отказ клиента от ремонта');
  const [diagFee, setDiagFee] = useState<number>(0);
  const [method, setMethod] = useState<'cash' | 'card' | 'sbp'>('cash');

  useEffect(() => {
    if (opened) {
      setReason('Отказ клиента от ремонта');
      setDiagFee(0);
      setMethod('cash');
    }
  }, [opened, repair.id]);

  const netCashDiffK = toKopeks(alreadyPaid) - toKopeks(diagFee);
  const hasCashMovement = netCashDiffK !== 0;
  const shiftMissing = (requireShift || method === 'cash') && hasCashMovement && !currentShift;

  const handleConfirmCancel = async () => {
    if (!reason.trim()) {
      notifications.show({
        color: 'orange',
        title: 'Укажите причину отмены',
        message: 'Введите причину отказа для истории заказа',
      });
      return;
    }
    if (shiftMissing) {
      notifications.show({
        color: 'red',
        title: 'Кассовая смена закрыта',
        message: 'Откройте смену на точке для проведения возврата аванса или оплаты диагностики',
      });
      onRequestOpenShift();
      return;
    }

    try {
      await cancelMutation.mutateAsync({
        repairId: repair.id,
        reason: reason.trim(),
        diagnosticFee: diagFee,
        method,
      });
      notifications.show({
        color: 'blue',
        title: `Заказ №${repair.num} отменён`,
        message: 'Статус переведён в «Отменён», установленные запчасти возвращены на склад.',
      });
      onClose();
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Не удалось отменить ремонт',
        message: err instanceof Error ? err.message : 'Проверьте кассовую смену и права доступа',
      });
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
      title={`Отмена заказа №${repair.num}`}
    >
      <Stack gap="md">
        {shiftMissing && (
          <Alert color="red" variant="light" py="xs" icon={<AlertCircle size={16} />}>
            <Group justify="space-between" align="center" wrap="wrap" gap="xs">
              <Text size="xs" fw={600}>
                Откройте кассовую смену для возврата предоплаты / приёма оплаты диагностики
              </Text>
              <Button size="compact-xs" color="red" onClick={onRequestOpenShift}>
                Открыть смену
              </Button>
            </Group>
          </Alert>
        )}

        <Textarea
          size="xs"
          label="Причина отмены / отказа"
          placeholder="Например: Клиент отказался после диагностики"
          minRows={2}
          withAsterisk
          value={reason}
          onChange={(e) => setReason(e.currentTarget.value)}
        />

        <MoneyInput
          size="xs"
          label="Плата за диагностику при отказе (₽, 0 — без оплаты)"
          placeholder="0"
          value={diagFee}
          onChange={(val) => setDiagFee(val)}
        />

        {hasCashMovement && (
          <Stack gap={4}>
            <Text size="xs" fw={600}>
              {netCashDiffK > 0
                ? `К возврату клиенту из предоплаты: ${formatMoney(fromKopeks(netCashDiffK))}`
                : `К доплате за диагностику: ${formatMoney(fromKopeks(Math.abs(netCashDiffK)))}`}
            </Text>
            <SegmentedControl
              fullWidth
              size="xs"
              value={method}
              onChange={(v) => setMethod(v as 'cash' | 'card' | 'sbp')}
              data={[
                { label: 'Наличные', value: 'cash' },
                { label: 'Карта', value: 'card' },
                { label: 'СБП', value: 'sbp' },
              ]}
            />
          </Stack>
        )}

        <Group justify="flex-end" gap="xs">
          <Button variant="default" onClick={onClose}>
            Назад
          </Button>
          <Button
            color="red"
            loading={cancelMutation.isPending}
            data-testid="confirm-cancel-repair-btn"
            onClick={() => void handleConfirmCancel()}
          >
            Подтвердить отмену заказа
          </Button>
        </Group>
      </Stack>
    </SafeModal>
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
      finalPrice: baseTotal,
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
        finalPrice: baseTotal,
        discount: 0,
        paymentMode: 'cash',
        cashReceived: '',
        splitCash: 0,
        splitCard: 0,
        splitSbp: 0,
        warrantyDays: repair.warrantyDays || 90,
      });
    }
  }, [opened, repair.id, repair.warrantyDays, baseTotal, reset]);

  const watchedFinalPrice = watch('finalPrice');
  const watchedMode = watch('paymentMode');
  const watchedCashReceived = watch('cashReceived');
  const watchedSplitCash = watch('splitCash');
  const watchedSplitCard = watch('splitCard');
  const watchedSplitSbp = watch('splitSbp');
  const watchedWarranty = watch('warrantyDays');

  const finalKopeks = Math.max(0, toKopeks(Number(watchedFinalPrice) || 0));
  const netDueKopeks = finalKopeks - toKopeks(alreadyPaid);
  const dueKopeks = Math.max(0, netDueKopeks);
  const refundKopeks = netDueKopeks < 0 ? Math.abs(netDueKopeks) : 0;
  const dueRub = fromKopeks(dueKopeks);
  const refundRub = fromKopeks(refundKopeks);

  const cashReceivedStr = String(watchedCashReceived ?? '').trim();
  const changeKopeks =
    watchedMode === 'cash' && cashReceivedStr !== '' && dueKopeks > 0
      ? Math.max(0, toKopeks(cashReceivedStr) - dueKopeks)
      : 0;

  const splitSumKopeks =
    toKopeks(watchedSplitCash) + toKopeks(watchedSplitCard) + toKopeks(watchedSplitSbp);
  const splitDiffKopeks = dueKopeks - splitSumKopeks;

  const shiftMissing =
    (requireShift || watchedMode === 'cash') && netDueKopeks !== 0 && !currentShift;

  const onValid = async (values: CompleteRepairFormValues) => {
    if (completeMutation.isPending) return;
    if (shiftMissing) {
      notifications.show({
        color: 'red',
        title: 'Кассовая смена закрыта',
        message: 'Откройте смену на точке перед проведением расчёта за ремонт',
      });
      onRequestOpenShift();
      return;
    }

    const finalPriceRub = fromKopeks(Math.max(0, toKopeks(values.finalPrice)));
    const netDiffK = toKopeks(finalPriceRub) - toKopeks(alreadyPaid);

    let payments: SalePaymentPayload[] = [];
    if (netDiffK < 0) {
      const refundMethod = values.paymentMode === 'split' ? 'cash' : values.paymentMode;
      payments = [{ method: refundMethod, amount: fromKopeks(netDiffK) }];
    } else if (values.paymentMode === 'split') {
      payments = [
        { method: 'cash' as const, amount: fromKopeks(toKopeks(values.splitCash)) },
        { method: 'card' as const, amount: fromKopeks(toKopeks(values.splitCard)) },
        { method: 'sbp' as const, amount: fromKopeks(toKopeks(values.splitSbp)) },
      ].filter((p) => toKopeks(p.amount) > 0);
    } else if (netDiffK > 0) {
      payments = [{ method: values.paymentMode, amount: fromKopeks(netDiffK) }];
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
        message:
          netDiffK < 0
            ? `Возвращено клиенту: ${formatMoney(Math.abs(fromKopeks(netDiffK)))}. Заказ закрыт.`
            : `Оплачено при выдаче: ${formatMoney(fromKopeks(Math.max(0, netDiffK)))}. Заказ закрыт.`,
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

            <Controller
              control={control}
              name="finalPrice"
              render={({ field }) => (
                <MoneyInput
                  size="sm"
                  label="Итоговая стоимость ремонта (₽)"
                  placeholder="0"
                  value={field.value}
                  data-testid="complete-repair-final-price"
                  onChange={(safeVal) => {
                    field.onChange(safeVal);
                    const computedDisc = fromKopeks(
                      Math.max(0, toKopeks(baseTotal) - toKopeks(safeVal)),
                    );
                    setValue('discount', computedDisc, { shouldValidate: false });
                  }}
                  error={errors.finalPrice?.message}
                />
              )}
            />

            <SimpleGrid cols={2} spacing="xs">
              <Controller
                control={control}
                name="discount"
                render={({ field }) => (
                  <MoneyInput
                    size="xs"
                    label="Скидка от сметы (₽)"
                    placeholder="0"
                    disabled={!allowDiscount || baseTotal <= 0}
                    description={!allowDiscount ? 'Доступно управляющему' : undefined}
                    max={baseTotal}
                    value={field.value}
                    onChange={(safeVal) => {
                      field.onChange(safeVal);
                      const nextFinal = fromKopeks(
                        Math.max(0, toKopeks(baseTotal) - toKopeks(safeVal)),
                      );
                      setValue('finalPrice', nextFinal, { shouldValidate: true });
                    }}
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
                {refundKopeks > 0 ? 'Способ возврата переплаты' : 'Способ оплаты'}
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
                    data={
                      refundKopeks > 0
                        ? [
                            { label: 'Наличные', value: 'cash' },
                            { label: 'Карта', value: 'card' },
                            { label: 'СБП', value: 'sbp' },
                          ]
                        : [
                            { label: 'Наличные', value: 'cash' },
                            { label: 'Карта', value: 'card' },
                            { label: 'СБП', value: 'sbp' },
                            { label: 'Сплит', value: 'split' },
                          ]
                    }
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
                      onChange={(safeVal) => field.onChange(safeVal === 0 ? '' : safeVal)}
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

            {watchedMode === 'split' && dueKopeks > 0 && (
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
                  {refundKopeks > 0 ? 'К возврату клиенту' : 'К оплате при выдаче'}
                </Text>
                <Text
                  size="xl"
                  fw={800}
                  c={refundKopeks > 0 ? 'orange.7' : 'teal.7'}
                  className="tabular-nums"
                >
                  {formatMoney(refundKopeks > 0 ? refundRub : dueRub)}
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
                  disabled={watchedMode === 'split' && dueKopeks > 0 && splitDiffKopeks !== 0}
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
