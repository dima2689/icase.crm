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
  Coins,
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
  useRepairSuppliers,
  useReturnRepairPart,
  useServicePriceCatalog,
  useUpdateRepairPricing,
  useUpdateRepairStatus,
  useUpdateRepairWork,
} from '../../api/repairs';
import {
  REPAIR_STATUS_META,
  type RepairCustomPartLine,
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
import { pushSpaHistoryUrl } from '../../hooks/useUrlEntityId';
import {
  computeRepairOrderPayrollPreview,
  loadStoredPayrollState,
  PAYROLL_STORAGE_KEY,
  PAYROLL_UPDATED_EVENT,
  type StoredPayrollStateV1,
} from '../../services/analytics/payrollRules';
import {
  extractPhone10,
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
  const repair =
    detailsQuery.data && detailsQuery.data.id === repairId ? detailsQuery.data : fallbackRepair;

  const repairPoint = useMemo(
    () => points.find((p) => p.id === repair?.pointId) ?? points[0] ?? null,
    [points, repair?.pointId],
  );

  const { config: moduleConfig, addOption } = useModuleConfig();
  const repairsCfg = moduleConfig.repairs;

  const serviceCatalogQuery = useServicePriceCatalog();
  const staffOptionsQuery = useRepairStaffOptions(Boolean(repairId));
  const suppliersQuery = useRepairSuppliers(Boolean(repairId));
  const { repairServices: localCatalogServices } = useServicesCatalog();

  const [payrollState, setPayrollState] = useState<StoredPayrollStateV1>(() =>
    loadStoredPayrollState(),
  );
  useEffect(() => {
    const syncPayroll = () => setPayrollState(loadStoredPayrollState());
    const onStorage = (e: StorageEvent) => {
      if (e.key === PAYROLL_STORAGE_KEY) syncPayroll();
    };
    window.addEventListener('storage', onStorage);
    window.addEventListener(PAYROLL_UPDATED_EVENT, syncPayroll);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener(PAYROLL_UPDATED_EVENT, syncPayroll);
    };
  }, []);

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

  // Дополнительный контакт в карточке ремонта
  const [extraContactEditOpen, setExtraContactEditOpen] = useState<boolean>(false);
  const [extraContactDraft, setExtraContactDraft] = useState<string>('');

  // Произвольные запчасти с поставщиком и себестоимостью
  const [customPartName, setCustomPartName] = useState<string>('');
  const [customPartSupplier, setCustomPartSupplier] = useState<string>('');
  const [customPartCost, setCustomPartCost] = useState<number>(0);
  const [customPartClientPrice, setCustomPartClientPrice] = useState<number>(0);
  const [customPartQty, setCustomPartQty] = useState<number>(1);

  const [editingCustomPartId, setEditingCustomPartId] = useState<string | null>(null);
  const [editPartName, setEditPartName] = useState<string>('');
  const [editPartSupplier, setEditPartSupplier] = useState<string>('');
  const [editPartCost, setEditPartCost] = useState<number>(0);
  const [editPartClientPrice, setEditPartClientPrice] = useState<number>(0);
  const [editPartQty, setEditPartQty] = useState<number>(1);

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
  const canViewCost = perms.canViewCostPrice;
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

  // Сбрасываем открытые инлайн-панели ТОЛЬКО при переключении на другой заказ, чтобы вёрстка не прыгала при фоновом refetch!
  useEffect(() => {
    setPasscodeRevealed(false);
    setEditingWorkId(null);
    setEditingCustomPartId(null);
    setPrepayBoxOpen(false);
    setPrepayAmountDraft(0);
    setExtraContactEditOpen(false);
  }, [repair?.id]);

  useEffect(() => {
    if (!repair) return;
    setDiagnosisDraft(repair.diagnosis ?? '');
    const activeEstimate =
      repair.approvedSum && repair.approvedSum > 0 ? repair.approvedSum : repair.estimate ?? 0;
    setEstimateDraft(activeEstimate);
    setApprovedChecked(Boolean(repair.approved));
    setExternalPartsDraft(intakeSnapshot?.partsCostRub ?? 0);
    setExtraContactDraft(intakeSnapshot?.extraContact ?? '');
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
    intakeSnapshot?.extraContact,
  ]);

  const services = repair?.services ?? [];
  const activeParts = (repair?.parts ?? []).filter((p) => !p.returned);
  const customParts = intakeSnapshot?.customParts ?? [];

  const worksTotalK = services.reduce(
    (acc, s) => acc + toKopeks(s.price) * Math.max(1, Number(s.qty) || 1),
    0,
  );
  const partsTotalK = activeParts.reduce(
    (acc, p) => acc + toKopeks(p.price) * Math.max(1, Number(p.qty) || 1),
    0,
  );
  const customPartsClientK = customParts.reduce(
    (acc, cp) => acc + toKopeks(cp.clientPrice) * Math.max(1, Number(cp.qty) || 1),
    0,
  );
  const intakePartsOnlyK =
    partsTotalK === 0 && intakeSnapshot && intakeSnapshot.partsCostRub > 0
      ? toKopeks(intakeSnapshot.partsCostRub)
      : customPartsClientK;
  const linesSumK = worksTotalK + partsTotalK + intakePartsOnlyK;
  const totalPartsPurchaseCostRub = intakeSnapshot?.totalPartsPurchaseCostRub ?? 0;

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

  const sellerSelectData = useMemo(() => {
    const list = staffOptionsQuery.data ?? [];
    const opts = [{ value: '__none__', label: 'Не указан' }];
    const seen = new Set<string>();
    if (intakeSnapshot?.sellerId && intakeSnapshot.sellerName) {
      seen.add(intakeSnapshot.sellerId);
      opts.push({ value: intakeSnapshot.sellerId, label: intakeSnapshot.sellerName });
    }
    if (staff.id && !seen.has(staff.id)) {
      seen.add(staff.id);
      opts.push({ value: staff.id, label: staff.fullName });
    }
    for (const st of list) {
      if (seen.has(st.id)) continue;
      seen.add(st.id);
      opts.push({ value: st.id, label: st.fullName });
    }
    return opts;
  }, [staffOptionsQuery.data, intakeSnapshot?.sellerId, intakeSnapshot?.sellerName, staff.id, staff.fullName]);

  const effectiveGrossForPreviewRub =
    isClosed && (repair?.finalPrice ?? 0) > 0 ? repair!.finalPrice : baseTotalRub;

  const payrollPreview = useMemo(
    () =>
      computeRepairOrderPayrollPreview({
        rules: payrollState.rules,
        grossRepairRub: effectiveGrossForPreviewRub,
        partsPurchaseCostRub: totalPartsPurchaseCostRub,
        masterId: repair?.masterId,
        sellerId: intakeSnapshot?.sellerId,
      }),
    [
      payrollState.rules,
      effectiveGrossForPreviewRub,
      totalPartsPurchaseCostRub,
      repair?.masterId,
      intakeSnapshot?.sellerId,
    ],
  );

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

  const handleSellerChange = async (nextVal: string | null) => {
    if (!repair || !nextVal) return;
    const nextSellerId = nextVal === '__none__' ? null : nextVal;
    const currentSellerId = intakeSnapshot?.sellerId ?? null;
    if (currentSellerId === nextSellerId) return;
    const chosenLabel =
      nextSellerId ? sellerSelectData.find((s) => s.value === nextSellerId)?.label || '' : '';
    try {
      await updatePricingMutation.mutateAsync({
        repairId: repair.id,
        sellerId: nextSellerId,
        sellerName: chosenLabel,
        currentAppearance: repair.appearance,
        extraConditionChips,
      });
      notifications.show({
        color: 'teal',
        title: 'Продавец / приёмщик обновлён',
        message: nextSellerId ? `Назначен: ${chosenLabel}` : 'Приёмщик снят',
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Не удалось сохранить продавца',
        message: err instanceof Error ? err.message : 'Проверьте права доступа',
      });
    }
  };

  const handleSaveExtraContact = async () => {
    if (!repair) return;
    const cleanContact = extraContactDraft.trim();
    try {
      await updatePricingMutation.mutateAsync({
        repairId: repair.id,
        extraContact: cleanContact,
        currentAppearance: repair.appearance,
        extraConditionChips,
      });
      setExtraContactEditOpen(false);
      notifications.show({
        color: 'teal',
        title: cleanContact ? 'Дополнительный контакт сохранён' : 'Дополнительный контакт удалён',
        message: cleanContact || `Заказ №${repair.num}`,
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Ошибка сохранения контакта',
        message: err instanceof Error ? err.message : 'Проверьте права доступа',
      });
    }
  };

  const persistCustomPartsList = async (
    nextList: RepairCustomPartLine[],
    toastTitle: string,
    toastMessage: string,
  ) => {
    if (!repair) return;
    const nextClientPartsK = nextList.reduce(
      (acc, item) => acc + toKopeks(item.clientPrice) * Math.max(1, Number(item.qty) || 1),
      0,
    );
    const nextEst =
      worksTotalK > 0 || partsTotalK > 0 || nextClientPartsK > 0
        ? fromKopeks(worksTotalK + partsTotalK + nextClientPartsK)
        : undefined;
    await updatePricingMutation.mutateAsync({
      repairId: repair.id,
      customParts: nextList,
      ...(nextList.length > 0 && nextClientPartsK >= 0
        ? { externalPartsCost: fromKopeks(nextClientPartsK) }
        : {}),
      ...(nextEst !== undefined ? { estimate: nextEst } : {}),
      currentAppearance: repair.appearance,
      extraConditionChips,
    });
    notifications.show({
      color: 'teal',
      title: toastTitle,
      message: toastMessage,
    });
  };

  const handleAddCustomPart = async () => {
    if (!repair) return;
    const cleanName = customPartName.trim();
    if (!cleanName) {
      notifications.show({
        color: 'orange',
        title: 'Укажите название запчасти',
        message: 'Введите наименование детали (например: Дисплей Original)',
      });
      return;
    }
    const line: RepairCustomPartLine = {
      id: `cp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: cleanName,
      supplier: customPartSupplier.trim(),
      cost: Math.max(0, Number(customPartCost) || 0),
      clientPrice: Math.max(0, Number(customPartClientPrice) || 0),
      qty: Math.max(1, Math.min(999, Math.round(Number(customPartQty) || 1))),
    };
    try {
      await persistCustomPartsList(
        [...customParts, line],
        'Запчасть добавлена в заказ',
        `${line.name}${line.supplier ? ` (${line.supplier})` : ''} · себестоимость ${formatMoney(line.cost * line.qty)}`,
      );
      setCustomPartName('');
      setCustomPartCost(0);
      setCustomPartClientPrice(0);
      setCustomPartQty(1);
      void suppliersQuery.refetch();
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Не удалось добавить запчасть',
        message: err instanceof Error ? err.message : 'Проверьте права доступа',
      });
    }
  };

  const handleStartEditCustomPart = (cp: RepairCustomPartLine) => {
    setEditingCustomPartId(cp.id);
    setEditPartName(cp.name);
    setEditPartSupplier(cp.supplier);
    setEditPartCost(cp.cost);
    setEditPartClientPrice(cp.clientPrice);
    setEditPartQty(cp.qty);
  };

  const handleSaveEditedCustomPart = async (cpId: string) => {
    const cleanName = editPartName.trim();
    if (!cleanName) return;
    const nextList = customParts.map((item) =>
      item.id === cpId
        ? {
            ...item,
            name: cleanName,
            supplier: editPartSupplier.trim(),
            cost: Math.max(0, Number(editPartCost) || 0),
            clientPrice: Math.max(0, Number(editPartClientPrice) || 0),
            qty: Math.max(1, Math.min(999, Math.round(Number(editPartQty) || 1))),
          }
        : item,
    );
    try {
      await persistCustomPartsList(nextList, 'Запчасть обновлена', `${cleanName} — сохранено`);
      setEditingCustomPartId(null);
      void suppliersQuery.refetch();
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Не удалось обновить запчасть',
        message: err instanceof Error ? err.message : 'Проверьте права доступа',
      });
    }
  };

  const handleDeleteCustomPart = async (cp: RepairCustomPartLine) => {
    const nextList = customParts.filter((item) => item.id !== cp.id);
    try {
      await persistCustomPartsList(nextList, 'Запчасть удалена', cp.name);
      if (editingCustomPartId === cp.id) setEditingCustomPartId(null);
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Не удалось удалить запчасть',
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
    const requireShift = (shopSettingsQuery.data?.requireShift ?? true) && moduleConfig.shifts.logic.blockSalesWithoutOpenShift;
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
              <Box w={16} h={16} style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                {detailsQuery.isFetching && <Loader size={13} color="blue" />}
              </Box>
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

                    <Text size="11px" c="dimmed">
                      Принят: {formatDateTime(repair.createdAt)} · Точка: {repair.pointName}
                    </Text>

                    <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs" style={{ alignItems: 'end' }}>
                      <SafeSelect
                        size="xs"
                        label="Мастер (выполнил работу — в ЗП)"
                        disabled={!canEditOrder || updateStatusMutation.isPending}
                        data={masterSelectData}
                        value={repair.masterId || '__none__'}
                        onChange={(val) => void handleMasterChange(val)}
                        allowDeselect={false}
                        data-testid="repair-master-select"
                      />

                      <SafeSelect
                        size="xs"
                        label="Продавец / приёмщик (в ЗП)"
                        disabled={!canEditOrder || updatePricingMutation.isPending}
                        data={sellerSelectData}
                        value={intakeSnapshot.sellerId || '__none__'}
                        onChange={(val) => void handleSellerChange(val)}
                        allowDeselect={false}
                        data-testid="repair-seller-select"
                      />
                    </SimpleGrid>
                  </Stack>
                </Paper>

                {/* 2. Блок «Клиент, дополнительный контакт и связь (WhatsApp / Telegram)» */}
                <Paper p="sm" radius="md" withBorder style={{ borderColor: '#E2E8F0' }}>
                  <Stack gap={8}>
                    <Group justify="space-between" align="center" wrap="nowrap" gap="xs">
                      <Group gap={6} align="center" style={{ minWidth: 0 }}>
                        <User size={14} color="#2563EB" />
                        <Text size="xs" fw={700} c="dimmed" tt="uppercase">
                          Клиент и связь
                        </Text>
                      </Group>

                      <MessengerActionMenu
                        phone={repair.customerPhone}
                        context="repair"
                        defaultTemplateId={
                          repair.status === 'new'
                            ? 'repair_accepted'
                            : repair.status === 'diag' || repair.status === 'approve'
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

                    {/* Дополнительный контакт клиента */}
                    <Paper
                      px="xs"
                      py={6}
                      radius="sm"
                      style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}
                      data-testid="repair-extra-contact-card"
                    >
                      {extraContactEditOpen && canEditOrder ? (
                        <Group gap={6} align="flex-end" wrap="nowrap">
                          <TextInput
                            size="xs"
                            style={{ flex: 1, minWidth: 0 }}
                            label="Дополнительный контакт (телефон / чей номер / @telegram)"
                            placeholder="+7 (920) 036-67-73 (муж Андрей)"
                            value={extraContactDraft}
                            data-testid="repair-drawer-extra-contact-input"
                            onChange={(e) => setExtraContactDraft(e.currentTarget.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void handleSaveExtraContact();
                              } else if (e.key === 'Escape') {
                                setExtraContactEditOpen(false);
                                setExtraContactDraft(intakeSnapshot.extraContact);
                              }
                            }}
                          />
                          <Button
                            size="xs"
                            color="blue"
                            loading={updatePricingMutation.isPending}
                            data-testid="repair-drawer-save-extra-contact-btn"
                            onClick={() => void handleSaveExtraContact()}
                          >
                            Сохранить
                          </Button>
                        </Group>
                      ) : (
                        <Group justify="space-between" align="center" wrap="wrap" gap={6}>
                          <Box style={{ minWidth: 0, flex: 1 }}>
                            <Text size="10px" fw={700} c="dimmed" tt="uppercase">
                              Дополнительный контакт
                            </Text>
                            {intakeSnapshot.extraContact ? (
                              <Group gap={6} align="center" wrap="wrap" mt={1}>
                                {extractPhone10(intakeSnapshot.extraContact).length === 10 ? (
                                  <Anchor
                                    href={`tel:+7${extractPhone10(intakeSnapshot.extraContact)}`}
                                    size="xs"
                                    fw={600}
                                    className="tabular-nums"
                                  >
                                    {intakeSnapshot.extraContact}
                                  </Anchor>
                                ) : (
                                  <Text size="xs" fw={600}>
                                    {intakeSnapshot.extraContact}
                                  </Text>
                                )}
                                <CopyButton value={intakeSnapshot.extraContact} timeout={1500}>
                                  {({ copied, copy }) => (
                                    <ActionIcon
                                      size="xs"
                                      variant="subtle"
                                      color={copied ? 'teal' : 'gray'}
                                      onClick={copy}
                                      aria-label="Скопировать доп. контакт"
                                    >
                                      {copied ? <Check size={11} /> : <Copy size={11} />}
                                    </ActionIcon>
                                  )}
                                </CopyButton>
                              </Group>
                            ) : (
                              <Text size="xs" c="dimmed">
                                Не указан
                              </Text>
                            )}
                          </Box>

                          {canEditOrder && (
                            <Button
                              size="compact-xs"
                              variant="subtle"
                              color="blue"
                              leftSection={
                                intakeSnapshot.extraContact ? (
                                  <Pencil size={11} />
                                ) : (
                                  <Plus size={11} />
                                )
                              }
                              data-testid="repair-drawer-edit-extra-contact-btn"
                              onClick={() => {
                                setExtraContactDraft(intakeSnapshot.extraContact);
                                setExtraContactEditOpen(true);
                              }}
                            >
                              {intakeSnapshot.extraContact ? 'Изменить' : 'Указать доп. контакт'}
                            </Button>
                          )}
                        </Group>
                      )}
                    </Paper>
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

                    {/* Диагностика мастера (кнопка сохранения всегда на месте — без прыжка высоты при вводе) */}
                    <Stack gap={4}>
                      <Group justify="space-between" align="center" wrap="nowrap">
                        <Text size="xs" fw={600}>
                          Результат диагностики / заметки мастера
                        </Text>
                        {canEditOrder && (
                          <Button
                            size="compact-xs"
                            variant={
                              diagnosisDraft.trim() !== (repair.diagnosis ?? '').trim()
                                ? 'filled'
                                : 'subtle'
                            }
                            color="blue"
                            disabled={diagnosisDraft.trim() === (repair.diagnosis ?? '').trim()}
                            loading={updateStatusMutation.isPending}
                            onClick={() => void handleSaveDiagnosis()}
                          >
                            Сохранить
                          </Button>
                        )}
                      </Group>
                      <Textarea
                        size="xs"
                        aria-label="Результат диагностики / заметки мастера"
                        placeholder="Укажите выявленную причину поломки и рекомендации…"
                        minRows={2}
                        disabled={!canEditOrder}
                        value={diagnosisDraft}
                        onChange={(e) => setDiagnosisDraft(e.currentTarget.value)}
                      />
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
                            <Autocomplete
                              size="xs"
                              w="100%"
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
                            <Group gap={6} align="flex-end" wrap="wrap">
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
                                style={{ flex: '1 1 110px', minWidth: 0 }}
                                placeholder="Цена ₽"
                                aria-label="Цена произвольной работы"
                                hideControls
                                currencySymbol="₽"
                                rightSectionPointerEvents="none"
                                value={workPrice}
                                data-testid="repair-drawer-custom-work-price"
                                onChange={(val) => setWorkPrice(val)}
                              />
                              <Button
                                size="xs"
                                color="blue"
                                style={{ flexShrink: 0 }}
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

                {/* 5. Запчасти: произвольное добавление (поставщик + себестоимость) и списание со склада */}
                <Paper
                  p="sm"
                  radius="md"
                  withBorder
                  style={{ borderColor: '#E2E8F0' }}
                  data-testid="repair-parts-section"
                >
                  <Stack gap="xs">
                    <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                      <Group gap={6}>
                        <Cpu size={15} color="#0D9488" />
                        <Text size="xs" fw={700} tt="uppercase">
                          Запчасти ({activeParts.length + customParts.length})
                        </Text>
                      </Group>
                      <Group gap={8} align="center">
                        {canViewCost && totalPartsPurchaseCostRub > 0 && (
                          <Badge size="xs" color="teal" variant="light" className="tabular-nums">
                            Себестоимость: {formatMoney(totalPartsPurchaseCostRub)}
                          </Badge>
                        )}
                        <Text size="xs" fw={700} className="tabular-nums">
                          {formatMoney(fromKopeks(partsTotalK + intakePartsOnlyK))}
                        </Text>
                      </Group>
                    </Group>

                    {/* Списанные со склада запчасти */}
                    {activeParts.length > 0 && (
                      <Stack gap={6}>
                        {activeParts.map((pt) => (
                          <Paper key={pt.id} p="xs" withBorder style={{ backgroundColor: '#F8FAFC', borderColor: '#E2E8F0' }}>
                            <Group justify="space-between" wrap="nowrap" gap="xs">
                              <Box style={{ minWidth: 0, flex: 1 }}>
                                <Text size="xs" fw={600} lineClamp={1}>
                                  {pt.name}
                                </Text>
                                <Text size="10px" c="dimmed" className="tabular-nums">
                                  Со склада: {pt.qty} шт.
                                  {canViewCost && (pt.cost ?? 0) > 0
                                    ? ` · Себестоимость: ${formatMoney((pt.cost ?? 0) * pt.qty)}`
                                    : ''}
                                  {pt.price === 0 ? ' · Входит в стоимость ремонта' : ''}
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

                    {/* Произвольно добавленные запчасти с поставщиком и себестоимостью */}
                    {customParts.length > 0 && (
                      <Stack gap={6} data-testid="repair-custom-parts-list">
                        {customParts.map((cp) => {
                          const isEditingThisPart = editingCustomPartId === cp.id && canEditOrder;
                          return (
                            <Paper
                              key={cp.id}
                              p="xs"
                              radius="sm"
                              withBorder
                              style={{
                                backgroundColor: isEditingThisPart ? '#F0FDFA' : '#F8FAFC',
                                borderColor: isEditingThisPart ? '#5EEAD4' : '#E2E8F0',
                              }}
                              data-testid={`repair-custom-part-row-${cp.id}`}
                            >
                              {isEditingThisPart ? (
                                <Stack gap={6}>
                                  <SimpleGrid cols={{ base: 1, sm: 2 }} spacing={6} style={{ alignItems: 'end' }}>
                                    <TextInput
                                      size="xs"
                                      label="Название запчасти"
                                      value={editPartName}
                                      onChange={(e) => setEditPartName(e.currentTarget.value)}
                                    />
                                    <Autocomplete
                                      size="xs"
                                      label="Поставщик (от кого)"
                                      data={suppliersQuery.data ?? []}
                                      value={editPartSupplier}
                                      onChange={setEditPartSupplier}
                                    />
                                  </SimpleGrid>
                                  <Group gap={6} align="flex-end" wrap="wrap">
                                    {canViewCost && (
                                      <MoneyInput
                                        size="xs"
                                        style={{ flex: '1 1 115px' }}
                                        label="Себестоимость (₽)"
                                        value={editPartCost}
                                        onChange={setEditPartCost}
                                      />
                                    )}
                                    <MoneyInput
                                      size="xs"
                                      style={{ flex: '1 1 115px' }}
                                      label="Доп. клиенту (₽)"
                                      value={editPartClientPrice}
                                      onChange={setEditPartClientPrice}
                                    />
                                    <SafeNumberInput
                                      size="xs"
                                      w={64}
                                      label="Шт."
                                      min={1}
                                      max={999}
                                      allowDecimal={false}
                                      hideControls
                                      value={editPartQty}
                                      onChange={(v) =>
                                        setEditPartQty(Math.max(1, Math.round(Number(v) || 1)))
                                      }
                                    />
                                    <Group gap={4} wrap="nowrap">
                                      <Button
                                        size="xs"
                                        color="teal"
                                        loading={updatePricingMutation.isPending}
                                        onClick={() => void handleSaveEditedCustomPart(cp.id)}
                                      >
                                        Сохранить
                                      </Button>
                                      <Button
                                        size="xs"
                                        variant="default"
                                        onClick={() => setEditingCustomPartId(null)}
                                      >
                                        Отмена
                                      </Button>
                                    </Group>
                                  </Group>
                                </Stack>
                              ) : (
                                <Group justify="space-between" align="center" wrap="nowrap" gap="xs">
                                  <Box style={{ minWidth: 0, flex: 1 }}>
                                    <Group gap={6} align="center" wrap="wrap">
                                      <Text size="xs" fw={700} lineClamp={1}>
                                        {cp.name}
                                        {cp.qty > 1 ? ` × ${cp.qty}` : ''}
                                      </Text>
                                      {cp.supplier && (
                                        <Badge size="xs" variant="light" color="indigo">
                                          {cp.supplier}
                                        </Badge>
                                      )}
                                    </Group>
                                    <Text size="10px" c="dimmed" className="tabular-nums">
                                      {canViewCost
                                        ? `Себестоимость: ${formatMoney(cp.cost * cp.qty)} (вычитается из ремонта)`
                                        : 'Внешняя запчасть'}
                                      {cp.clientPrice > 0
                                        ? ` · Наценка клиенту: +${formatMoney(cp.clientPrice * cp.qty)}`
                                        : ' · Включена в стоимость ремонта'}
                                    </Text>
                                  </Box>
                                  {canEditOrder && (
                                    <Group gap={4} wrap="nowrap">
                                      <Tooltip label="Изменить запчасть / поставщика / себестоимость">
                                        <ActionIcon
                                          size="xs"
                                          variant="subtle"
                                          color="blue"
                                          onClick={() => handleStartEditCustomPart(cp)}
                                          aria-label={`Изменить запчасть ${cp.name}`}
                                        >
                                          <Pencil size={13} />
                                        </ActionIcon>
                                      </Tooltip>
                                      <Tooltip label="Удалить запчасть">
                                        <ActionIcon
                                          size="xs"
                                          variant="subtle"
                                          color="red"
                                          onClick={() => void handleDeleteCustomPart(cp)}
                                          aria-label={`Удалить запчасть ${cp.name}`}
                                        >
                                          <Trash2 size={13} />
                                        </ActionIcon>
                                      </Tooltip>
                                    </Group>
                                  )}
                                </Group>
                              )}
                            </Paper>
                          );
                        })}
                      </Stack>
                    )}

                    {/* Форма добавления произвольной запчасти с поставщиком и себестоимостью */}
                    {canEditOrder && (
                      <Paper
                        p="xs"
                        radius="sm"
                        withBorder
                        style={{ backgroundColor: '#F8FAFC', borderColor: '#E2E8F0' }}
                        data-testid="repair-add-custom-part-form"
                      >
                        <Stack gap={6}>
                          <Text size="11px" fw={700} c="dimmed">
                            + Добавить произвольную запчасть (поставщик и себестоимость)
                          </Text>
                          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing={6} style={{ alignItems: 'end' }}>
                            <TextInput
                              size="xs"
                              label="Название запчасти"
                              placeholder="Дисплей, АКБ, шлейф…"
                              value={customPartName}
                              data-testid="repair-custom-part-name"
                              onChange={(e) => setCustomPartName(e.currentTarget.value)}
                            />
                            <Autocomplete
                              size="xs"
                              label="Поставщик (от кого)"
                              placeholder="Выберите или введите поставщика…"
                              data={suppliersQuery.data ?? []}
                              value={customPartSupplier}
                              data-testid="repair-custom-part-supplier"
                              onChange={setCustomPartSupplier}
                            />
                          </SimpleGrid>

                          <Group gap={6} align="flex-end" wrap="wrap">
                            {canViewCost && (
                              <MoneyInput
                                size="xs"
                                style={{ flex: '1 1 125px' }}
                                label="Себестоимость (закуп ₽)"
                                placeholder="0"
                                value={customPartCost}
                                data-testid="repair-custom-part-cost"
                                onChange={setCustomPartCost}
                              />
                            )}
                            <MoneyInput
                              size="xs"
                              style={{ flex: '1 1 125px' }}
                              label="Доп. цена клиенту (₽)"
                              placeholder="0 (входит в ремонт)"
                              value={customPartClientPrice}
                              data-testid="repair-custom-part-client-price"
                              onChange={setCustomPartClientPrice}
                            />
                            <SafeNumberInput
                              size="xs"
                              w={58}
                              label="Шт."
                              min={1}
                              max={999}
                              allowDecimal={false}
                              hideControls
                              value={customPartQty}
                              data-testid="repair-custom-part-qty"
                              onChange={(v) =>
                                setCustomPartQty(Math.max(1, Math.round(Number(v) || 1)))
                              }
                            />
                            <Button
                              size="xs"
                              color="teal"
                              leftSection={<Plus size={13} />}
                              loading={updatePricingMutation.isPending}
                              data-testid="repair-custom-part-submit"
                              onClick={() => void handleAddCustomPart()}
                            >
                              Добавить
                            </Button>
                          </Group>
                        </Stack>
                      </Paper>
                    )}

                    {/* Быстрая сумма внешних запчастей в счёт клиента (кнопка всегда смонтирована — вёрстка не прыгает) */}
                    {activeParts.length === 0 && customParts.length === 0 && canEditOrder && (
                      <Paper
                        p="xs"
                        radius="sm"
                        style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}
                      >
                        <Group gap="xs" align="flex-end" wrap="nowrap">
                          <MoneyInput
                            size="xs"
                            style={{ flex: 1, minWidth: 0 }}
                            label="Сумма запчастей в счёте клиента (₽)"
                            placeholder="0"
                            value={externalPartsDraft}
                            data-testid="repair-external-parts-cost-input"
                            onChange={(val) => setExternalPartsDraft(val)}
                          />
                          <Button
                            size="xs"
                            color="teal"
                            variant={externalPartsDirty ? 'filled' : 'light'}
                            disabled={!externalPartsDirty}
                            loading={updatePricingMutation.isPending}
                            data-testid="repair-save-external-parts-btn"
                            onClick={() => void handleSaveExternalPartsCost()}
                          >
                            Сохранить
                          </Button>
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

                {/* 6. Управление стоимостью, вычет себестоимости запчастей, зарплата и предоплата */}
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
                      <Group gap={6}>
                        {repair.approved && (
                          <Badge size="xs" color="teal" variant="light">
                            Согласовано с клиентом
                          </Badge>
                        )}
                        {perms.canManageSettings && (
                          <Button
                            size="compact-xs"
                            variant="subtle"
                            color="blue"
                            leftSection={<Coins size={12} />}
                            data-testid="repair-open-payroll-constructor-btn"
                            onClick={() => {
                              try {
                                window.localStorage.setItem(
                                  'crm_page_settings_tab',
                                  JSON.stringify('payroll'),
                                );
                              } catch {
                                // ignore storage errors
                              }
                              onClose();
                              pushSpaHistoryUrl('/settings#settings');
                              window.dispatchEvent(new PopStateEvent('popstate'));
                            }}
                          >
                            Конструктор ЗП
                          </Button>
                        )}
                      </Group>
                    </Group>

                    {/* Ровная однострочная сетка без разновысотных подписей и без смены типа компонента */}
                    <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs" style={{ alignItems: 'end' }}>
                      {isClosed && isManagerOrOwner ? (
                        <MoneyInput
                          size="xs"
                          label="Итоговая сумма заказа (₽)"
                          value={closedFinalPriceDraft}
                          data-testid="repair-closed-final-price-input"
                          onChange={(val) => setClosedFinalPriceDraft(val)}
                        />
                      ) : linesSumK > 0 ? (
                        <MoneyInput
                          size="xs"
                          label="Стоимость ремонта клиенту (₽)"
                          value={fromKopeks(linesSumK)}
                          disabled
                          data-testid="repair-pricing-lines-sum-input"
                          onChange={() => {}}
                        />
                      ) : (
                        <MoneyInput
                          size="xs"
                          label="Стоимость ремонта (₽)"
                          placeholder="0"
                          disabled={!canEditOrder}
                          value={estimateDraft}
                          data-testid="repair-pricing-estimate-input"
                          onChange={(val) => setEstimateDraft(val)}
                        />
                      )}

                      <SafeNumberInput
                        size="xs"
                        label="Гарантия (дней)"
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

                    {/* Автоматический вычет себестоимости запчастей из стоимости ремонта + расчёт ЗП */}
                    {canViewCost && (effectiveGrossForPreviewRub > 0 || totalPartsPurchaseCostRub > 0) && (
                      <Paper
                        p="xs"
                        radius="sm"
                        style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}
                        data-testid="repair-net-margin-payroll-card"
                      >
                        <SimpleGrid cols={{ base: 2, sm: 3 }} spacing={6}>
                          <Box>
                            <Text size="10px" c="dimmed" tt="uppercase" fw={700}>
                              Закуп запчастей
                            </Text>
                            <Text size="xs" fw={700} c="red.7" className="tabular-nums">
                              − {formatMoney(payrollPreview.partsPurchaseCostRub)}
                            </Text>
                          </Box>

                          <Box>
                            <Text size="10px" c="dimmed" tt="uppercase" fw={700}>
                              Чистая база (минус запчасти)
                            </Text>
                            <Text
                              size="xs"
                              fw={800}
                              c={payrollPreview.netAfterPartsRub >= 0 ? 'teal.8' : 'red.7'}
                              className="tabular-nums"
                              data-testid="repair-net-after-parts-value"
                            >
                              {formatMoney(payrollPreview.netAfterPartsRub)}
                            </Text>
                          </Box>

                          <Box>
                            <Text size="10px" c="dimmed" tt="uppercase" fw={700}>
                              Начисление в ЗП
                            </Text>
                            <Text
                              size="xs"
                              fw={700}
                              c="blue.8"
                              className="tabular-nums"
                              data-testid="repair-payroll-preview-value"
                            >
                              Мастер: {formatMoney(payrollPreview.masterPayRub)}
                              {payrollPreview.sellerPayRub > 0
                                ? ` · Прод.: ${formatMoney(payrollPreview.sellerPayRub)}`
                                : ''}
                            </Text>
                          </Box>
                        </SimpleGrid>
                      </Paper>
                    )}

                    {canEditOrder && (
                      <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                        <Checkbox
                          size="xs"
                          label="Стоимость согласована с клиентом"
                          checked={approvedChecked}
                          data-testid="repair-pricing-approved-checkbox"
                          onChange={(e) => setApprovedChecked(e.currentTarget.checked)}
                        />

                        <Button
                          size="xs"
                          color="blue"
                          variant={pricingDirty ? 'filled' : 'light'}
                          disabled={!pricingDirty}
                          leftSection={<Save size={13} />}
                          loading={updatePricingMutation.isPending}
                          data-testid="repair-save-pricing-btn"
                          onClick={() => void handleSavePricingCard()}
                        >
                          Сохранить стоимость
                        </Button>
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
  const { config: modalModuleCfg } = useModuleConfig();
  const completePerms = usePermissions(staff);
  const requireShift =
    (settingsQuery.data?.requireShift ?? true) &&
    modalModuleCfg.shifts.logic.blockSalesWithoutOpenShift;
  const completeMutation = useCompleteRepair();

  const allowDiscount = completePerms.canViewCostPrice || completePerms.canManageSettings;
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
