import { createElement, useMemo, type ComponentType, type ReactNode } from 'react';
import { Badge, Group, Text, type BadgeProps, type TextProps } from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import type { SpotlightActionData, SpotlightActionGroupData } from '@mantine/spotlight';
import {
  AlertTriangle,
  BarChart3,
  CalendarCheck,
  LayoutDashboard,
  Package,
  PackagePlus,
  Printer,
  Receipt,
  Repeat,
  Send,
  Settings,
  ShieldCheck,
  ShoppingCart,
  TrendingUp,
  User,
  Wrench,
} from 'lucide-react';
import { useClientsList } from '../../api/clients';
import { useRepairsList } from '../../api/repairs';
import { useReceiptsList } from '../../api/shifts';
import { useStockList } from '../../api/stock';
import {
  REPAIR_STATUS_META,
  type AppSectionKey,
  type ClientRecord,
  type ReceiptRecord,
  type RepairRecord,
  type StaffProfile,
  type StockRow,
  type StorePoint,
} from '../../api/types';
import { usePermissions } from '../../auth/permissions';
import { useVisibleLocations } from '../../hooks/useVisibleLocations';
import { formatDateShort, formatMoney } from '../../utils/format';
import { buildLayoutVariants } from '../../utils/search';
import {
  areProductBarcodesEquivalent,
  areSerialOrImeiCodesEquivalent,
  classifyScannedCode,
  isEsimEidBarcode,
  isValidImeiLuhn,
} from '../../utils/barcodeClassifier';
import {
  formatSuggestedTacProductName,
  isAccessoryOrSparePartName,
  lookupTacModel,
} from '../../services/stock/tacDatabase';
import {
  cleanScannedSerialOrImei,
  normalizeSerialComparisonKey,
} from '../../services/posSerialPromptConfig';

const TypedBadge = Badge as unknown as ComponentType<BadgeProps & { children?: ReactNode }>;
const TypedText = Text as unknown as ComponentType<TextProps & { children?: ReactNode }>;

const MAX_RESULTS_PER_GROUP = 5;

export interface UseGlobalSpotlightActionsParams {
  query: string;
  staff: StaffProfile;
  stores: StorePoint[];
  currentStore: StorePoint | null;
  onNavigate: (section: AppSectionKey) => void;
  onOpenStockReceive: () => void;
  onOpenQuickPreorder: () => void;
  onOpenWarrantyChecker: (initialCode?: string) => void;
  onOpenCreateRepair: () => void;
  onOpenStockItem: (row: StockRow) => void;
  onOpenClient: (client: ClientRecord) => void;
  onOpenReceipt: (receipt: ReceiptRecord) => void;
  onOpenRepair: (repair: RepairRecord) => void;
}

function normalizeSearchText(value: string): string {
  return value
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractDigits(value: string): string {
  return value.replace(/\D/g, '');
}

function normalizePhoneTail(digits: string): string {
  if (digits.length === 11 && (digits.startsWith('7') || digits.startsWith('8'))) {
    return digits.slice(1);
  }
  return digits;
}

function buildNormalizedVariants(rawQuery: string): string[] {
  const trimmed = rawQuery.trim();
  if (!trimmed) return [];
  const rawVariants = buildLayoutVariants(trimmed);
  const set = new Set<string>();
  for (const v of rawVariants) {
    const norm = normalizeSearchText(v);
    if (norm) set.add(norm);
  }
  return Array.from(set);
}

function matchesAnyVariant(haystackRaw: string, variants: string[]): boolean {
  if (variants.length === 0) return true;
  const haystack = normalizeSearchText(haystackRaw);
  if (!haystack) return false;

  for (const variant of variants) {
    if (haystack.includes(variant)) return true;
    const tokens = variant.split(' ').filter(Boolean);
    if (tokens.length > 1 && tokens.every((t) => haystack.includes(t))) {
      return true;
    }
  }
  return false;
}

function matchesCodeOrDigits(
  haystackCode: string,
  queryCompact: string,
  queryDigits: string,
  querySerialNorm: string,
): boolean {
  if (!haystackCode) return false;
  const compact = haystackCode.toLowerCase().replace(/[\s\-–—]+/g, '');
  if (queryCompact.length >= 2 && compact.includes(queryCompact)) return true;
  if (querySerialNorm.length >= 4) {
    const haySerialNorm = normalizeSerialComparisonKey(haystackCode);
    if (haySerialNorm.includes(querySerialNorm)) return true;
  }
  if (queryDigits.length >= 3) {
    const hayDigits = extractDigits(haystackCode);
    if (hayDigits.includes(queryDigits)) return true;
    const qTail = normalizePhoneTail(queryDigits);
    const hTail = normalizePhoneTail(hayDigits);
    if (qTail.length >= 3 && hTail.includes(qTail)) return true;
  }
  return false;
}

export function useGlobalSpotlightActions({
  query,
  staff,
  stores,
  currentStore,
  onNavigate,
  onOpenStockReceive,
  onOpenQuickPreorder,
  onOpenWarrantyChecker,
  onOpenCreateRepair,
  onOpenStockItem,
  onOpenClient,
  onOpenReceipt,
  onOpenRepair,
}: UseGlobalSpotlightActionsParams): SpotlightActionGroupData[] {
  const [debouncedQuery] = useDebouncedValue(query, 150);
  const perms = usePermissions(staff);
  const { locations: visibleStores, archivedIdsSet } = useVisibleLocations(stores);
  const isArchivedPoint = (id: string | null | undefined) => Boolean(id && archivedIdsSet.has(id));

  const canStock = perms.canAccessSection('stock');
  const canClients = perms.canAccessSection('clients');
  const canRepairs = perms.canAccessSection('repairs');
  const canShifts = perms.canAccessSection('shifts');

  // Подключаемся к уже существующим TanStack Query кэшам CRM
  const stockQuery = useStockList(staff);
  const clientsQuery = useClientsList();
  const repairsQuery = useRepairsList(null, visibleStores);
  const receiptsQuery = useReceiptsList({
    pointId: canShifts ? (currentStore?.id ?? null) : null,
    cashWhId: currentStore?.cashWh,
    period: 'all',
    pointName: currentStore?.name,
    staff,
  });

  return useMemo<SpotlightActionGroupData[]>(() => {
    const trimmed = debouncedQuery.trim();
    const isScannedEid = isEsimEidBarcode(trimmed);
    const classifiedScan =
      !isScannedEid && trimmed.length >= 4 && !/\s/.test(trimmed)
        ? classifyScannedCode(trimmed)
        : null;
    const hasExplicitSerialLabel =
      /^(?:\(s\)\s*)?(?:s\/n|с\/н|imei|имей|sn|сн|mpn|ean|upc|ser(?:ial)?)(?![a-zа-яё0-9])/iu.test(trimmed);
    const cleanedSerialCandidate =
      (classifiedScan &&
      (classifiedScan.type === 'imei' ||
        classifiedScan.type === 'serial' ||
        classifiedScan.type === 'mpn' ||
        classifiedScan.type === 'ean')
        ? classifiedScan.value
        : cleanScannedSerialOrImei(trimmed)) || trimmed;
    const effectiveSearchQuery =
      (hasExplicitSerialLabel ||
        (classifiedScan &&
          (classifiedScan.type === 'mpn' || classifiedScan.type === 'serial'))) &&
      cleanedSerialCandidate
        ? cleanedSerialCandidate
        : trimmed;
    const variants = buildNormalizedVariants(effectiveSearchQuery);
    const queryCompact = effectiveSearchQuery.toLowerCase().replace(/[\s\-–—]+/g, '');
    const querySerialNorm = normalizeSerialComparisonKey(cleanedSerialCandidate);
    const queryDigits = extractDigits(effectiveSearchQuery);
    const isExact15DigitImei =
      !isScannedEid &&
      ((classifiedScan?.type === 'imei' && /^\d{15}$/.test(classifiedScan.value)) ||
        (/^\d{15}$/.test(queryDigits) &&
          effectiveSearchQuery.replace(/[\s\-–—/]/g, '') === queryDigits));
    const exact15ImeiValue =
      classifiedScan?.type === 'imei' ? classifiedScan.value : queryDigits;
    const isSearchActive = effectiveSearchQuery.length >= 2 || trimmed.length >= 2;

    const groups: SpotlightActionGroupData[] = [];

    // =========================================================================
    // ГРУППА 1: БЫСТРЫЕ ДЕЙСТВИЯ (+ защита от eSIM EID и распознавание TAC для 15-значного IMEI)
    // =========================================================================
    const quickActions: SpotlightActionData[] = [];

    if (isScannedEid) {
      quickActions.push({
        id: 'eid-warning-spotlight',
        label: 'Отсканирован 32-значный EID (eSIM), а не IMEI',
        description:
          'Наведите сканер на 15-значный штрихкод IMEI, серийный номер S/N или EAN/UPC коробки',
        leftSection: createElement(AlertTriangle, { size: 18, color: '#EA580C' }),
        rightSection: createElement(
          TypedBadge,
          { size: 'xs', color: 'orange', variant: 'light' },
          'eSIM EID',
        ),
        onClick: () => undefined,
      });
    }

    if (isExact15DigitImei) {
      const luhnOk = isValidImeiLuhn(exact15ImeiValue);
      const tacHit = lookupTacModel(exact15ImeiValue);
      const tacModelLabel =
        tacHit && !isAccessoryOrSparePartName(tacHit.model)
          ? formatSuggestedTacProductName(tacHit)
          : '';
      const tacDescription = tacModelLabel
        ? `Модель по TAC ${exact15ImeiValue.slice(0, 8)}: ${tacModelLabel} (${luhnOk ? '✓ Luhn OK' : 'ошибка Luhn'}) — открыть досье гарантии, чека и сервиса`
        : `Открыть гарантийный чекер (${luhnOk ? '✓ Luhn OK' : 'проверьте контрольную цифру Luhn'}) и найти историю продаж и ремонтов`;

      quickActions.push({
        id: `warranty-imei-${exact15ImeiValue}`,
        label: tacModelLabel
          ? `Проверить гарантию: ${tacModelLabel} (${exact15ImeiValue})`
          : `Проверить гарантию для IMEI ${exact15ImeiValue}`,
        description: tacDescription,
        leftSection: createElement(ShieldCheck, { size: 18, color: '#0D9488' }),
        rightSection: createElement(
          TypedBadge,
          { size: 'xs', color: luhnOk ? 'teal' : 'orange', variant: 'light' },
          luhnOk ? 'IMEI · F9' : 'Проверьте Luhn',
        ),
        onClick: () => onOpenWarrantyChecker(exact15ImeiValue),
      });
    }

    interface QuickActionCandidate {
      id: string;
      label: string;
      description: string;
      keywords: string;
      visible: boolean;
      icon: ReturnType<typeof createElement>;
      badge?: string;
      onClick: () => void;
    }

    const candidates: QuickActionCandidate[] = [
      {
        id: 'qa-pos',
        label: 'Открыть POS-кассу',
        description: 'Оформление продаж, чеков, скидок и Trade-In',
        keywords: 'касса pos продажа чек trade-in пробить товар',
        visible: perms.canAccessSection('pos'),
        icon: createElement(ShoppingCart, { size: 18, color: '#2563EB' }),
        onClick: () => onNavigate('pos'),
      },
      {
        id: 'qa-summary',
        label: 'Сводка дня',
        description: 'Выручка сегодня, наличные в кассе, горящие предзаказы, ремонты и резервы IMEI',
        keywords: 'сводка дня summary дашборд сегодня задачи смена наличные резервы',
        visible: perms.canAccessSection('summary'),
        icon: createElement(LayoutDashboard, { size: 18, color: '#2563EB' }),
        onClick: () => onNavigate('summary'),
      },
      {
        id: 'qa-stock-receive',
        label: 'Приёмка товара (2 касания)',
        description: 'Перейти на склад и открыть быструю приёмку по IMEI / штрихкоду',
        keywords: 'приемка приёмка оприходовать товар склад imei поставка',
        visible: canStock && perms.canManageStock,
        icon: createElement(PackagePlus, { size: 18, color: '#0D9488' }),
        onClick: onOpenStockReceive,
      },
      {
        id: 'qa-preorder',
        label: 'Оформить предзаказ',
        description: 'Создать новый предзаказ клиента с предоплатой и датой поступления',
        keywords: 'предзаказ бронь предоплата заказ клиента',
        visible: perms.canAccessSection('preorders'),
        icon: createElement(CalendarCheck, { size: 18, color: '#7C3AED' }),
        onClick: onOpenQuickPreorder,
      },
      {
        id: 'qa-warranty',
        label: 'Проверка гарантии (IMEI / S/N)',
        description: 'Проверить срок гарантии, чек продажи и историю обращений',
        keywords: 'гарантия чекер imei серийный номер проверка f9',
        visible: true,
        icon: createElement(ShieldCheck, { size: 18, color: '#0D9488' }),
        badge: 'F9',
        onClick: () => onOpenWarrantyChecker(querySerialNorm.length >= 4 ? cleanedSerialCandidate : undefined),
      },
      {
        id: 'qa-repair-create',
        label: 'Принять устройство в ремонт',
        description: 'Открыть раздел ремонтов и форму приёмки устройства в сервис',
        keywords: 'ремонт сервис принять устройство заявка диагностика мастер',
        visible: canRepairs,
        icon: createElement(Wrench, { size: 18, color: '#D97706' }),
        onClick: onOpenCreateRepair,
      },
      {
        id: 'qa-print',
        label: 'Редактор ценников и документов',
        description: 'Конструктор шаблонов pdfme, этикетки IMEI, ценники и А4',
        keywords: 'печать ценник этикетка pdfme шаблон документы принтер',
        visible: perms.canAccessSection('printing'),
        icon: createElement(Printer, { size: 18, color: '#475569' }),
        onClick: () => onNavigate('printing'),
      },
      {
        id: 'qa-batch-reprice',
        label: 'Массовая переоценка на складе',
        description: 'Перейти на склад для массового изменения цен и округления',
        keywords: 'переоценка массовая цена маржа наценка скидка склад',
        visible: canStock && perms.canViewCostPrice && perms.canManageStock && isSearchActive,
        icon: createElement(TrendingUp, { size: 18, color: '#2563EB' }),
        onClick: () => onNavigate('stock'),
      },
      {
        id: 'qa-price-monitor',
        label: 'Мониторинг цен поставщиков и конкурентов',
        description: 'Сравнение оптового закупа Горбушки, цен конкурентов и прайса CRM',
        keywords: 'мониторинг цен конкуренты поставщики горбушка iphoriya iphomania gstore закуп маржа',
        visible: perms.canViewCostPrice || perms.canViewAnalytics,
        icon: createElement(TrendingUp, { size: 18, color: '#2563EB' }),
        onClick: () => onNavigate('price-monitor'),
      },
      {
        id: 'qa-telegram-bot',
        label: 'Telegram-бот: прайс канала @iCase52 и заявки',
        description: 'Наценки @ipro_apple77 → @iCase52, умное ценообразование, заявки ЗС, аналитика и промокоды',
        keywords: 'телеграм бот telegram bot канал прайс icase52 ipro_apple77 заявки наценка промокоды',
        visible: perms.canAccessSection('telegram-bot'),
        icon: createElement(Send, { size: 18, color: '#2563EB' }),
        onClick: () => onNavigate('telegram-bot'),
      },
      {
        id: 'qa-tradein-bot',
        label: 'Trade-in · бот: матрица выкупа и 9 источников',
        description: 'Калькулятор выкупа Б/У техники в Telegram, формулы уценки АКБ и источники цен',
        keywords: 'трейд ин trade-in tradein бот выкуп оценка калькулятор айфомания бу техника',
        visible: perms.canAccessSection('tradein-bot'),
        icon: createElement(Repeat, { size: 18, color: '#0D9488' }),
        onClick: () => onNavigate('tradein-bot'),
      },
      {
        id: 'qa-analytics',
        label: 'Аналитика и зарплата',
        description: 'Выручка, прибыль, отчёты по точкам и расчёт зарплаты продавцов',
        keywords: 'аналитика зарплата kpi выручка прибыль отчёт отчет дашборд',
        visible: perms.canViewAnalytics,
        icon: createElement(BarChart3, { size: 18, color: '#2563EB' }),
        onClick: () => onNavigate('analytics'),
      },
      {
        id: 'qa-settings',
        label: 'Настройки CRM',
        description: 'Точки, склады, сотрудники, Telegram-уведомления и резервная копия',
        keywords: 'настройки точки склады сотрудники telegram бэкап конфигурация',
        visible: perms.canManageSettings,
        icon: createElement(Settings, { size: 18, color: '#64748B' }),
        onClick: () => onNavigate('settings'),
      },
    ];

    for (const item of candidates) {
      if (!item.visible) continue;
      if (
        trimmed.length === 0 ||
        matchesAnyVariant(`${item.label} ${item.description} ${item.keywords}`, variants)
      ) {
        quickActions.push({
          id: item.id,
          label: item.label,
          description: item.description,
          leftSection: item.icon,
          rightSection: item.badge
            ? createElement(TypedBadge, { size: 'xs', variant: 'light', color: 'gray' }, item.badge)
            : undefined,
          onClick: item.onClick,
        });
      }
    }

    if (quickActions.length > 0) {
      groups.push({
        group: 'Быстрые действия',
        actions: quickActions,
      });
    }

    if (!isSearchActive) {
      return groups;
    }

    // =========================================================================
    // ГРУППА 2: СКЛАД (ТОВАРЫ И IMEI) — только видимые (неархивные) точки, без закупочной цены
    // =========================================================================
    if (canStock && stockQuery.data?.rows?.length) {
      const matchedStock: StockRow[] = [];
      for (const row of stockQuery.data.rows) {
        if (row.status === 'sold') continue;
        if (isArchivedPoint(row.pointId) || isArchivedPoint(row.warehouseId)) continue;

        const textHaystack = [
          row.model,
          row.sku,
          row.categoryName,
          row.memory,
          row.color,
          row.conditionLabel,
          row.pointName,
        ]
          .filter(Boolean)
          .join(' ');

        const codeMatched =
          matchesCodeOrDigits(row.imei, queryCompact, queryDigits, querySerialNorm) ||
          matchesCodeOrDigits(row.imei2 ?? '', queryCompact, queryDigits, querySerialNorm) ||
          matchesCodeOrDigits(row.serialNo, queryCompact, queryDigits, querySerialNorm) ||
          matchesCodeOrDigits(row.sku, queryCompact, queryDigits, querySerialNorm) ||
          matchesCodeOrDigits(row.barcode, queryCompact, queryDigits, querySerialNorm) ||
          (!/\s/.test(trimmed) &&
            trimmed.length >= 4 &&
            (areSerialOrImeiCodesEquivalent(trimmed, row.imei) ||
              areSerialOrImeiCodesEquivalent(trimmed, row.imei2) ||
              areSerialOrImeiCodesEquivalent(trimmed, row.serialNo) ||
              areProductBarcodesEquivalent(trimmed, row.barcode) ||
              areProductBarcodesEquivalent(trimmed, row.sku)));

        if (codeMatched || matchesAnyVariant(textHaystack, variants)) {
          matchedStock.push(row);
          if (matchedStock.length >= MAX_RESULTS_PER_GROUP) break;
        }
      }

      if (matchedStock.length > 0) {
        groups.push({
          group: 'Склад (Товары и IMEI)',
          actions: matchedStock.map((row) => {
            const specParts = [row.memory, row.color].filter(Boolean).join(' · ');
            const title = specParts && !(row.memory ? row.model.toLowerCase().includes(row.memory.toLowerCase()) : false)
              ? `${row.model} (${specParts})`
              : row.model;
            const codeText = row.imei
              ? `IMEI: ${row.imei}`
              : row.serialNo
                ? `S/N: ${row.serialNo}`
                : row.sku
                  ? `SKU: ${row.sku}`
                  : `Остаток: ${row.qty} шт.`;
            const condColor = row.conditionLabel === 'Новый' ? 'teal' : 'orange';

            // RBAC: никогда не выводим закупочную цену и маржу — только розничную цену продажи
            return {
              id: `stock-${row.rowId}`,
              label: title,
              description: `${codeText} · ${row.pointName}`,
              leftSection: createElement(Package, { size: 18, color: '#2563EB' }),
              rightSection: createElement(
                Group,
                { gap: 6, wrap: 'nowrap' },
                createElement(
                  TypedBadge,
                  { size: 'xs', variant: 'light', color: condColor },
                  row.conditionLabel,
                ),
                createElement(
                  TypedText,
                  { size: 'sm', fw: 700, c: '#0F172A', className: 'tabular-nums' },
                  formatMoney(row.price),
                ),
              ),
              onClick: () => onOpenStockItem(row),
            };
          }),
        });
      }
    }

    // =========================================================================
    // ГРУППА 3: КЛИЕНТЫ (ФИО + телефон по цифрам независимо от +7 / 8 / скобок)
    // =========================================================================
    if (canClients && clientsQuery.data?.length) {
      const matchedClients: ClientRecord[] = [];
      for (const client of clientsQuery.data) {
        const nameMatch = matchesAnyVariant(`${client.name} ${client.email || ''}`, variants);
        const phoneMatch =
          matchesCodeOrDigits(client.phone, queryCompact, queryDigits, querySerialNorm) ||
          matchesCodeOrDigits(client.phone2, queryCompact, queryDigits, querySerialNorm);

        if (nameMatch || phoneMatch) {
          matchedClients.push(client);
          if (matchedClients.length >= MAX_RESULTS_PER_GROUP) break;
        }
      }

      if (matchedClients.length > 0) {
        groups.push({
          group: 'Клиенты',
          actions: matchedClients.map((client) => ({
            id: `client-${client.id}`,
            label: client.name || 'Без имени',
            description: `${client.phoneDisplay || client.phone || 'Телефон не указан'} · Покупок: ${client.purchasesCount}, Ремонтов: ${client.repairsCount}`,
            leftSection: createElement(User, { size: 18, color: '#0284C7' }),
            rightSection:
              client.discount > 0
                ? createElement(
                    TypedBadge,
                    { size: 'xs', variant: 'light', color: 'blue' },
                    `−${client.discount}%`,
                  )
                : undefined,
            onClick: () => onOpenClient(client),
          })),
        });
      }
    }

    // =========================================================================
    // ГРУППА 4: ЧЕКИ И РЕМОНТЫ (№ чека, № заявки, IMEI, клиент)
    // =========================================================================
    const receiptAndRepairActions: SpotlightActionData[] = [];

    if (canShifts && receiptsQuery.data?.length) {
      for (const receipt of receiptsQuery.data) {
        if (receiptAndRepairActions.length >= MAX_RESULTS_PER_GROUP) break;
        const textHaystack = [
          `чек ${receipt.num}`,
          receipt.customerName,
          receipt.itemsSummary,
          receipt.tradeInDevice,
        ]
          .filter(Boolean)
          .join(' ');

        const codeMatch =
          matchesCodeOrDigits(receipt.num, queryCompact, queryDigits, querySerialNorm) ||
          matchesCodeOrDigits(receipt.allImeisText, queryCompact, queryDigits, querySerialNorm) ||
          matchesCodeOrDigits(receipt.tradeInImei, queryCompact, queryDigits, querySerialNorm) ||
          matchesCodeOrDigits(receipt.customerPhone, queryCompact, queryDigits, querySerialNorm);

        if (codeMatch || matchesAnyVariant(textHaystack, variants)) {
          receiptAndRepairActions.push({
            id: `receipt-${receipt.id}`,
            label: `Чек №${receipt.num} · ${formatMoney(receipt.total)}`,
            description: `${formatDateShort(receipt.createdAt)} · ${receipt.itemsSummary || 'Продажа'}${receipt.customerName ? ` · ${receipt.customerName}` : ''}`,
            leftSection: createElement(Receipt, { size: 18, color: '#0D9488' }),
            rightSection: createElement(
              TypedBadge,
              {
                size: 'xs',
                variant: 'light',
                color: receipt.status === 'returned' ? 'red' : 'teal',
              },
              receipt.status === 'returned' ? 'Возврат' : 'Чек',
            ),
            onClick: () => onOpenReceipt(receipt),
          });
        }
      }
    }

    if (canRepairs && repairsQuery.data?.length) {
      for (const repair of repairsQuery.data) {
        if (receiptAndRepairActions.length >= MAX_RESULTS_PER_GROUP) break;
        if (isArchivedPoint(repair.pointId)) continue;

        const textHaystack = [
          `ремонт ${repair.num}`,
          repair.device,
          repair.customerName,
          repair.problem,
        ]
          .filter(Boolean)
          .join(' ');

        const codeMatch =
          matchesCodeOrDigits(repair.num, queryCompact, queryDigits, querySerialNorm) ||
          matchesCodeOrDigits(repair.imei, queryCompact, queryDigits, querySerialNorm) ||
          matchesCodeOrDigits(repair.customerPhone, queryCompact, queryDigits, querySerialNorm);

        if (codeMatch || matchesAnyVariant(textHaystack, variants)) {
          const statusMeta = REPAIR_STATUS_META[repair.status];
          receiptAndRepairActions.push({
            id: `repair-${repair.id}`,
            label: `Ремонт №${repair.num} · ${repair.device}`,
            description: `${repair.customerName || 'Клиент'}${repair.imei ? ` · IMEI: ${repair.imei}` : ''}`,
            leftSection: createElement(Wrench, { size: 18, color: '#D97706' }),
            rightSection: createElement(
              TypedBadge,
              { size: 'xs', variant: 'light', color: statusMeta?.color ?? 'gray' },
              statusMeta?.label ?? repair.status,
            ),
            onClick: () => onOpenRepair(repair),
          });
        }
      }
    }

    if (receiptAndRepairActions.length > 0) {
      groups.push({
        group: 'Чеки и Ремонты',
        actions: receiptAndRepairActions,
      });
    }

    return groups;
  }, [
    canClients,
    canRepairs,
    canShifts,
    canStock,
    clientsQuery.data,
    debouncedQuery,
    archivedIdsSet,
    onNavigate,
    onOpenClient,
    onOpenCreateRepair,
    onOpenQuickPreorder,
    onOpenReceipt,
    onOpenRepair,
    onOpenStockItem,
    onOpenStockReceive,
    onOpenWarrantyChecker,
    perms,
    receiptsQuery.data,
    repairsQuery.data,
    stockQuery.data,
  ]);
}
