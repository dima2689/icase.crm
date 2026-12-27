import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Collapse,
  CopyButton,
  Divider,
  Group,
  Kbd,
  Modal,
  NumberInput,
  Paper,
  SimpleGrid,
  Skeleton,
  Stack,
  Text,
  TextInput,
  ThemeIcon,
  Timeline,
  Title,
  Tooltip,
} from '@mantine/core';
import {
  AlertCircle,
  AlertTriangle,
  BatteryCharging,
  Camera,
  Check,
  Clock,
  Copy,
  HelpCircle,
  Package,
  Printer,
  Receipt,
  RotateCcw,
  Search,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  ShieldX,
  Store,
  User,
  Wrench,
  X,
} from 'lucide-react';
import {
  REPAIR_STATUS_META,
  STOCK_STATUS_LABELS,
  type StaffProfile,
  type StorePoint,
} from '../../api/types';
import { RequirePermission, usePermissions } from '../../auth/permissions';
import { MessengerActionMenu } from '../../components/MessengerActionMenu';
import { playScannerBeep, useBarcodeScanner } from '../../hooks/useBarcodeScanner';
import { useResponsive } from '../../hooks/useResponsive';
import { CameraScannerModal } from '../../components/scanner/CameraScannerModal';
import { notifications } from '@mantine/notifications';
import { isEsimEidBarcode } from '../../utils/barcodeClassifier';
import { formatDateShort, formatDateTime, formatMoney } from '../../utils/format';
import { printWarrantyCardA4 } from '../../services/printing/printEngine';
import {
  buildDuplicateWarrantyPrintData,
  loadWarrantyDefaults,
  normalizeWarrantyCode,
  saveWarrantyDefaults,
  useWarrantyLookup,
  type PendingWarrantyRepairDraft,
  type WarrantyDefaultsConfig,
  type WarrantyStatusKind,
} from '../../hooks/useWarrantyLookup';

export interface OpenWarrantyReceiptTarget {
  saleId: string;
  saleNum: string;
  pointId: string | null;
}

export interface WarrantyCheckerModalProps {
  opened: boolean;
  onClose: () => void;
  staff: StaffProfile;
  stores: StorePoint[];
  currentStore: StorePoint | null;
  canAccessRepairs: boolean;
  canAccessShifts: boolean;
  onStartWarrantyRepair: (draft: PendingWarrantyRepairDraft) => void;
  onOpenSaleReceipt: (target: OpenWarrantyReceiptTarget) => void;
  initialCode?: string | null;
  onConsumeInitialCode?: () => void;
}

interface BannerVisualStyle {
  bg: string;
  border: string;
  stripe: string;
  titleColor: string;
  badgeColor: string;
}

const STATUS_BANNER_STYLES: Record<WarrantyStatusKind, BannerVisualStyle> = {
  active: {
    bg: '#ECFDF5',
    border: '#A7F3D0',
    stripe: '#10B981',
    titleColor: '#065F46',
    badgeColor: 'teal',
  },
  expiring: {
    bg: '#FFF7ED',
    border: '#FED7AA',
    stripe: '#F97316',
    titleColor: '#9A3412',
    badgeColor: 'orange',
  },
  expired: {
    bg: '#FEF2F2',
    border: '#FECACA',
    stripe: '#EF4444',
    titleColor: '#991B1B',
    badgeColor: 'red',
  },
  refunded: {
    bg: '#FEF2F2',
    border: '#FECACA',
    stripe: '#DC2626',
    titleColor: '#991B1B',
    badgeColor: 'red',
  },
  in_stock: {
    bg: '#EFF6FF',
    border: '#BFDBFE',
    stripe: '#2563EB',
    titleColor: '#1E40AF',
    badgeColor: 'blue',
  },
  not_found: {
    bg: '#F8FAFC',
    border: '#E2E8F0',
    stripe: '#64748B',
    titleColor: '#334155',
    badgeColor: 'gray',
  },
};

function renderStatusIcon(status: WarrantyStatusKind) {
  switch (status) {
    case 'active':
      return <ShieldCheck size={24} color="#059669" />;
    case 'expiring':
      return <AlertTriangle size={24} color="#EA580C" />;
    case 'expired':
      return <ShieldX size={24} color="#DC2626" />;
    case 'refunded':
      return <RotateCcw size={24} color="#DC2626" />;
    case 'in_stock':
      return <Package size={24} color="#2563EB" />;
    default:
      return <HelpCircle size={24} color="#64748B" />;
  }
}

export function WarrantyCheckerModal({
  opened,
  onClose,
  staff,
  stores,
  currentStore,
  canAccessRepairs,
  canAccessShifts,
  onStartWarrantyRepair,
  onOpenSaleReceipt,
  initialCode,
  onConsumeInitialCode,
}: WarrantyCheckerModalProps) {
  const { isMobile } = useResponsive();
  const perms = usePermissions(staff);
  const showCost = perms.canViewCostPrice;

  const inputRef = useRef<HTMLInputElement | null>(null);
  const [inputCode, setInputCode] = useState('');
  const [submittedCode, setSubmittedCode] = useState('');
  const [cameraOpen, setCameraOpen] = useState(false);
  const [defaultsOpen, setDefaultsOpen] = useState(false);
  const [defaults, setDefaults] = useState<WarrantyDefaultsConfig>(() =>
    loadWarrantyDefaults(),
  );
  const [printingDuplicate, setPrintingDuplicate] = useState(false);

  // Автофокус поля ввода при открытии модалки
  useEffect(() => {
    if (!opened) {
      setCameraOpen(false);
      return;
    }
    setDefaults(loadWarrantyDefaults());
    if (initialCode && initialCode.trim()) {
      const clean = normalizeWarrantyCode(initialCode);
      setInputCode(clean || initialCode.trim());
      if (clean.length >= 4) {
        setSubmittedCode(clean);
      }
      onConsumeInitialCode?.();
    }
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 60);
    return () => window.clearTimeout(timer);
  }, [opened, initialCode, onConsumeInitialCode]);

  const executeLookup = (rawCode: string) => {
    if (isEsimEidBarcode(rawCode)) {
      playScannerBeep('error');
      notifications.show({
        color: 'orange',
        title: 'Отсканирован EID (eSIM, 32 цифры)',
        message: 'Для проверки гарантии отсканируйте штрихкод IMEI (15 цифр) или серийный номер S/N',
      });
      setInputCode('');
      return;
    }
    const clean = normalizeWarrantyCode(rawCode);
    setInputCode(clean || rawCode.trim());
    if (clean.length >= 4) {
      setSubmittedCode(clean);
    }
  };

  // Глобальный перехват USB / Bluetooth сканера при открытой модалке
  useBarcodeScanner({
    enabled: opened && !cameraOpen,
    minLength: 5,
    onScan: (scanned) => {
      playScannerBeep('success');
      executeLookup(scanned);
    },
  });

  const lookup = useWarrantyLookup(submittedCode, {
    staff,
    stores,
    defaults,
  });

  const { dossier, isLoading, isFetching, isError, error, refetch } = lookup;

  const handleSubmitForm = (event: FormEvent) => {
    event.preventDefault();
    executeLookup(inputCode);
  };

  const handleUpdateDefaults = (patch: Partial<WarrantyDefaultsConfig>) => {
    setDefaults((prev) => saveWarrantyDefaults({ ...prev, ...patch }));
  };

  const handlePrintDuplicateWarranty = async () => {
    if (!dossier || !dossier.sale) return;
    setPrintingDuplicate(true);
    try {
      const printData = buildDuplicateWarrantyPrintData(dossier, currentStore);
      await printWarrantyCardA4([printData]);
    } catch {
      // уведомление уже обработано printEngine
    } finally {
      setPrintingDuplicate(false);
    }
  };

  const handleAcceptWarrantyRepair = () => {
    if (!dossier) return;
    const sale = dossier.sale;
    const dev = dossier.device;
    const code = dev?.code || dossier.normalizedCode;
    const warrantyNote = sale
      ? `Гарантийный ремонт по чеку №${sale.saleNum} от ${formatDateShort(sale.soldAt)}`
      : `Гарантийная диагностика (IMEI/SN: ${code})`;

    onStartWarrantyRepair({
      customerName:
        sale?.customerName && sale.customerName !== 'Розничный покупатель'
          ? sale.customerName
          : '',
      customerPhone: sale?.customerPhone || '',
      device: dev?.model || '',
      imei: code,
      kit: dev?.kit || 'Только устройство',
      warrantyNote,
    });
    onClose();
  };

  const handleNavigateToReceipt = () => {
    if (!dossier?.sale) return;
    onOpenSaleReceipt({
      saleId: dossier.sale.saleId,
      saleNum: dossier.sale.saleNum,
      pointId: dossier.sale.pointId,
    });
    onClose();
  };

  const bannerStyle = dossier ? STATUS_BANNER_STYLES[dossier.status] : null;
  const canCreateWarrantyRepair =
    canAccessRepairs &&
    Boolean(dossier && (dossier.sale || dossier.stockMovement || dossier.normalizedCode.length >= 6));

  return (
    <>
      <Modal
      closeOnClickOutside={false}
        opened={opened}
        onClose={onClose}
        size="lg"
        fullScreen={isMobile}
        title={
          <Group gap="xs" wrap="nowrap">
            <ThemeIcon size={32} radius="md" variant="light" color="teal">
              <ShieldCheck size={18} />
            </ThemeIcon>
            <Box style={{ minWidth: 0 }}>
              <Group gap={6} align="center" wrap="nowrap">
                <Text fw={700} size="sm" lineClamp={1}>
                  Гарантийный чекер IMEI / S/N
                </Text>
                {!isMobile && <Kbd size="xs">F9</Kbd>}
              </Group>
              <Text size="11px" c="dimmed" lineClamp={1}>
                Мгновенное досье по чеку продажи, сроку гарантии, складу и истории сервиса
              </Text>
            </Box>
          </Group>
        }
      >
        <Stack gap="md" style={{ minWidth: 0, maxWidth: '100%' }}>
          {/* 1. Поле поиска / сканирования IMEI или серийного номера */}
          <form onSubmit={handleSubmitForm}>
            <Stack gap="xs">
              <Group gap="xs" wrap="wrap" align="stretch">
                <TextInput
                  ref={inputRef}
                  data-autofocus
                  data-scanner-input="true"
                  aria-label="Введите или отсканируйте IMEI / S/N"
                  placeholder="Отсканируйте штрихкод или введите IMEI / S/N…"
                  leftSection={<Search size={16} color="#0D9488" />}
                  value={inputCode}
                  onChange={(e) => setInputCode(e.currentTarget.value)}
                  className="mono-imei"
                  style={{ flex: '1 1 220px', minWidth: 0 }}
                  rightSection={
                    inputCode ? (
                      <ActionIcon
                        size="sm"
                        variant="subtle"
                        color="gray"
                        onClick={() => {
                          setInputCode('');
                          setSubmittedCode('');
                          inputRef.current?.focus();
                        }}
                        aria-label="Очистить IMEI"
                      >
                        <X size={14} />
                      </ActionIcon>
                    ) : null
                  }
                />

                <Group gap={6} wrap="nowrap" style={{ width: isMobile ? '100%' : 'auto' }}>
                  <Button
                    type="button"
                    variant="default"
                    className="crm-touch-btn"
                    style={{ flex: isMobile ? '1 1 45%' : undefined }}
                    leftSection={<Camera size={16} />}
                    onClick={() => setCameraOpen(true)}
                  >
                    Камера
                  </Button>

                  <Button
                    type="submit"
                    color="teal"
                    className="crm-touch-btn"
                    style={{ flex: isMobile ? '1 1 55%' : undefined }}
                    loading={isFetching}
                    disabled={normalizeWarrantyCode(inputCode).length < 4}
                  >
                    Проверить
                  </Button>
                </Group>
              </Group>

              <Group justify="space-between" align="center" wrap="wrap" gap={6}>
                <Text size="11px" c="dimmed">
                  Сроки по умолчанию: Новые — <b>{defaults.newDeviceDays} дн.</b> · Б/У —{' '}
                  <b>{defaults.usedDeviceDays} дн.</b>
                </Text>

                <Button
                  type="button"
                  size="compact-xs"
                  variant="subtle"
                  color="gray"
                  leftSection={<Settings2 size={12} />}
                  onClick={() => setDefaultsOpen((prev) => !prev)}
                >
                  {defaultsOpen ? 'Скрыть сроки' : 'Сроки гарантии'}
                </Button>
              </Group>

              <Collapse in={defaultsOpen}>
                <Paper
                  p="xs"
                  radius="md"
                  style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}
                >
                  <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs" style={{ alignItems: 'end' }}>
                    <NumberInput
                      size="xs"
                      label="Гарантия на Новую технику (дней)"
                      min={1}
                      max={3650}
                      value={defaults.newDeviceDays}
                      onChange={(val) =>
                        handleUpdateDefaults({
                          newDeviceDays: typeof val === 'number' ? val : Number(val) || 365,
                        })
                      }
                    />
                    <Stack gap={4}>
                      <NumberInput
                        size="xs"
                        label="Гарантия на Б/У технику (дней)"
                        min={0}
                        max={1825}
                        value={defaults.usedDeviceDays}
                        onChange={(val) =>
                          handleUpdateDefaults({
                            usedDeviceDays: typeof val === 'number' ? val : Number(val) || 30,
                          })
                        }
                      />
                      <Group gap={4}>
                        {[14, 30, 90, 180].map((d) => (
                          <Button
                            key={d}
                            type="button"
                            size="compact-xs"
                            variant={defaults.usedDeviceDays === d ? 'filled' : 'default'}
                            color="teal"
                            onClick={() => handleUpdateDefaults({ usedDeviceDays: d })}
                          >
                            {d} дн.
                          </Button>
                        ))}
                      </Group>
                    </Stack>
                  </SimpleGrid>
                </Paper>
              </Collapse>
            </Stack>
          </form>

          {isError && (
            <Alert
              color="red"
              variant="light"
              icon={<AlertCircle size={16} />}
              title="Ошибка проверки IMEI"
            >
              <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                <Text size="xs">
                  {error instanceof Error
                    ? error.message
                    : 'Не удалось выполнить запрос к базе продаж и ремонтов'}
                </Text>
                <Button size="compact-xs" color="red" variant="light" onClick={() => void refetch()}>
                  Повторить
                </Button>
              </Group>
            </Alert>
          )}

          {/* Состояние ожидания первого ввода */}
          {!submittedCode && !isLoading && (
            <Paper
              p="xl"
              radius="md"
              style={{
                backgroundColor: '#F8FAFC',
                border: '1px dashed #CBD5E1',
              }}
            >
              <Stack align="center" gap="xs" maw={400} mx="auto">
                <ThemeIcon size={46} radius="xl" variant="light" color="teal">
                  <ShieldAlert size={24} />
                </ThemeIcon>
                <Text fw={700} size="sm" ta="center">
                  Готов к сканированию IMEI или серийного номера
                </Text>
                <Text size="xs" c="dimmed" ta="center">
                  Наведите USB-сканер на штрихкод коробки / гарантийного талона, откройте камеру
                  смартфона или введите 15 цифр IMEI вручную.
                </Text>
              </Stack>
            </Paper>
          )}

          {/* Скелетон загрузки */}
          {isLoading && (
            <Stack gap="sm">
              <Skeleton height={86} radius="md" />
              <Skeleton height={132} radius="md" />
              <Skeleton height={96} radius="md" />
            </Stack>
          )}

          {/* Результаты проверки (Досье устройства) */}
          {!isLoading && dossier && bannerStyle && (
            <Stack gap="sm" style={{ minWidth: 0 }}>
              {/* 2. Главный баннер статуса гарантии (читается за 1 секунду) */}
              <Paper
                p="md"
                radius="md"
                style={{
                  backgroundColor: bannerStyle.bg,
                  border: `1px solid ${bannerStyle.border}`,
                  borderLeft: `5px solid ${bannerStyle.stripe}`,
                }}
              >
                <Group justify="space-between" align="flex-start" wrap="wrap" gap="xs">
                  <Group gap="sm" align="flex-start" wrap="nowrap" style={{ minWidth: 0, flex: 1 }}>
                    <Box pt={2} style={{ flexShrink: 0 }}>
                      {renderStatusIcon(dossier.status)}
                    </Box>
                    <Box style={{ minWidth: 0 }}>
                      <Title
                        order={4}
                        lh={1.25}
                        style={{ color: bannerStyle.titleColor }}
                        className="tabular-nums"
                      >
                        {dossier.statusTitle}
                      </Title>
                      <Text size="xs" c="dimmed" mt={4} className="tabular-nums">
                        {dossier.statusSubtitle}
                      </Text>
                    </Box>
                  </Group>

                  {dossier.soldAt && (
                    <Group gap={6} wrap="wrap">
                      <Badge
                        size="sm"
                        variant="white"
                        color={bannerStyle.badgeColor}
                        className="tabular-nums"
                      >
                        Продажа: {formatDateShort(dossier.soldAt)}
                      </Badge>
                      {dossier.expiresAt && (
                        <Badge
                          size="sm"
                          variant="filled"
                          color={bannerStyle.badgeColor}
                          className="tabular-nums"
                        >
                          До: {formatDateShort(dossier.expiresAt)}
                        </Badge>
                      )}
                    </Group>
                  )}
                </Group>
              </Paper>

              {/* 3. Карточка продажи (если чек найден) */}
              {dossier.sale && (
                <Paper
                  p="md"
                  radius="md"
                  style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}
                >
                  <Stack gap="sm">
                    <Group justify="space-between" align="flex-start" wrap="wrap" gap="xs">
                      <Box style={{ minWidth: 0, flex: '1 1 220px' }}>
                        <Group gap={6} wrap="wrap" align="center">
                          <Text fw={700} size="md" lh={1.25}>
                            {dossier.device?.model || 'Устройство'}
                          </Text>
                          <Badge
                            size="xs"
                            variant="light"
                            color={dossier.device?.conditionKind === 'used' ? 'orange' : 'blue'}
                          >
                            {dossier.device?.conditionLabel || 'Новый'}
                          </Badge>
                          {dossier.device?.batteryHealth != null && (
                            <Badge
                              size="xs"
                              variant="outline"
                              color={dossier.device.batteryHealth >= 85 ? 'teal' : 'orange'}
                              leftSection={<BatteryCharging size={10} />}
                              className="tabular-nums"
                            >
                              {dossier.device.batteryHealth}% АКБ
                            </Badge>
                          )}
                        </Group>

                        <Group gap={6} mt={4} align="center">
                          <Text size="xs" c="dimmed">
                            IMEI / S/N:
                          </Text>
                          <Text size="xs" fw={700} className="mono-imei">
                            {dossier.device?.code || dossier.normalizedCode}
                          </Text>
                          <CopyButton
                            value={dossier.device?.code || dossier.normalizedCode}
                            timeout={1500}
                          >
                            {({ copied, copy }) => (
                              <Tooltip label={copied ? 'Скопировано' : 'Скопировать IMEI / S/N'}>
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
                        </Group>
                      </Box>

                      <Box ta={isMobile ? 'left' : 'right'}>
                        <Text size="11px" c="dimmed" fw={600}>
                          Цена продажи по чеку
                        </Text>
                        <Text size="lg" fw={800} c="blue.8" className="tabular-nums">
                          {formatMoney(dossier.sale.itemPrice)}
                        </Text>
                        {/* RBAC: Закупочная цена и маржа СТРОГО скрыты при !canViewCostPrice */}
                        {showCost && dossier.sale.costPrice != null && (
                          <RequirePermission permission="canViewCostPrice">
                            <Text size="11px" c="dimmed" className="tabular-nums">
                              Закупка: {formatMoney(dossier.sale.costPrice)}
                              {dossier.sale.marginRub != null
                                ? ` · Маржа: ${formatMoney(dossier.sale.marginRub)}`
                                : ''}
                            </Text>
                          </RequirePermission>
                        )}
                      </Box>
                    </Group>

                    <Divider color="#E2E8F0" />

                    <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
                      <Paper
                        p="xs"
                        radius="sm"
                        style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}
                      >
                        <Group gap={6} mb={4}>
                          <Store size={14} color="#2563EB" />
                          <Text size="11px" fw={700} c="dimmed" tt="uppercase">
                            Чек и точка продажи
                          </Text>
                        </Group>
                        <Text size="xs" fw={700} className="tabular-nums">
                          Чек №{dossier.sale.saleNum} · {formatDateTime(dossier.sale.soldAt)}
                        </Text>
                        <Text size="xs" c="dimmed" mt={2}>
                          {dossier.sale.pointName} · Кассир: <b>{dossier.sale.cashierName}</b>
                        </Text>
                      </Paper>

                      <Paper
                        p="xs"
                        radius="sm"
                        style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}
                      >
                        <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs">
                          <Box style={{ minWidth: 0 }}>
                            <Group gap={6} mb={4}>
                              <User size={14} color="#0D9488" />
                              <Text size="11px" fw={700} c="dimmed" tt="uppercase">
                                Покупатель
                              </Text>
                            </Group>
                            <Text size="xs" fw={700} lineClamp={1}>
                              {dossier.sale.customerName}
                            </Text>
                            <Text size="xs" c="dimmed" mt={2} className="tabular-nums">
                              {dossier.sale.customerPhone || 'Телефон не указан'}
                            </Text>
                          </Box>

                          {dossier.sale.customerPhone && (
                            <MessengerActionMenu
                              phone={dossier.sale.customerPhone}
                              context="client"
                              variables={{
                                clientName: dossier.sale.customerName,
                                model: dossier.device?.model || 'устройство',
                                orderNumber: dossier.sale.saleNum,
                                sum: dossier.sale.itemPrice,
                                storeName: `iCase · ${dossier.sale.pointName}`,
                              }}
                            />
                          )}
                        </Group>
                      </Paper>
                    </SimpleGrid>
                  </Stack>
                </Paper>
              )}

              {/* Движение на складе (если экземпляр числится в units) */}
              {dossier.stockMovement && (
                <Paper
                  p="sm"
                  radius="md"
                  style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}
                >
                  <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                    <Box style={{ minWidth: 0 }}>
                      <Group gap={6} align="center" wrap="wrap">
                        <Clock size={14} color="#64748B" />
                        <Text size="xs" fw={700}>
                          Учёт на складе
                          {!dossier.sale && dossier.device ? `: ${dossier.device.model}` : ''}
                        </Text>
                        <Badge
                          size="xs"
                          variant="light"
                          color={
                            STOCK_STATUS_LABELS[dossier.stockMovement.currentStatus]?.color || 'gray'
                          }
                        >
                          {STOCK_STATUS_LABELS[dossier.stockMovement.currentStatus]?.label ||
                            dossier.stockMovement.currentStatus}
                        </Badge>
                        <Badge
                          size="xs"
                          variant="outline"
                          color={
                            dossier.stockMovement.conditionKind === 'used' ? 'orange' : 'blue'
                          }
                        >
                          {dossier.stockMovement.rawCondition}
                        </Badge>
                        {dossier.stockMovement.batteryHealth != null && (
                          <Badge size="xs" variant="light" color="teal" className="tabular-nums">
                            АКБ {dossier.stockMovement.batteryHealth}%
                          </Badge>
                        )}
                      </Group>
                      <Text size="11px" c="dimmed" mt={2} className="tabular-nums">
                        {dossier.stockMovement.receivedAt
                          ? `Приёмка: ${formatDateTime(dossier.stockMovement.receivedAt)}`
                          : 'Дата приёмки не указана'}
                        {dossier.stockMovement.originRef
                          ? ` (${dossier.stockMovement.originRef})`
                          : ''}
                        {` · ${dossier.stockMovement.pointName} (${dossier.stockMovement.warehouseName})`}
                        {dossier.stockMovement.kit ? ` · Комплект: ${dossier.stockMovement.kit}` : ''}
                      </Text>
                    </Box>

                    {!dossier.sale && dossier.stockMovement.retailPrice > 0 && (
                      <Box ta="right">
                        <Text size="xs" fw={800} c="blue.8" className="tabular-nums">
                          {formatMoney(dossier.stockMovement.retailPrice)}
                        </Text>
                        {showCost && dossier.stockMovement.costPrice != null && (
                          <RequirePermission permission="canViewCostPrice">
                            <Text size="10px" c="dimmed" className="tabular-nums">
                              Себ: {formatMoney(dossier.stockMovement.costPrice)}
                            </Text>
                          </RequirePermission>
                        )}
                      </Box>
                    )}
                  </Group>
                </Paper>
              )}

              {/* 4. Блок «История ремонтов устройства» */}
              <Paper
                p="md"
                radius="md"
                style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}
              >
                <Group justify="space-between" align="center" mb="xs" wrap="wrap" gap="xs">
                  <Group gap={6}>
                    <Wrench size={15} color="#2563EB" />
                    <Text size="xs" fw={700} tt="uppercase" c="dimmed">
                      История ремонтов устройства
                    </Text>
                  </Group>
                  <Badge
                    size="xs"
                    variant="light"
                    color={dossier.repairs.length > 0 ? 'blue' : 'gray'}
                    className="tabular-nums"
                  >
                    {dossier.repairs.length} обращ.
                  </Badge>
                </Group>

                {dossier.repairs.length === 0 ? (
                  <Text size="xs" c="dimmed">
                    Обращений в сервис по этому IMEI не было
                  </Text>
                ) : (
                  <Timeline active={0} bulletSize={24} lineWidth={2} mt="xs">
                    {dossier.repairs.map((rep) => {
                      const statusMeta = REPAIR_STATUS_META[rep.status];
                      return (
                        <Timeline.Item
                          key={rep.id}
                          bullet={<Wrench size={12} />}
                          color={statusMeta?.color || 'blue'}
                          title={
                            <Group justify="space-between" align="center" wrap="wrap" gap={6}>
                              <Group gap={6} wrap="wrap">
                                <Text size="xs" fw={700} className="tabular-nums">
                                  Заказ №{rep.num} · {formatDateShort(rep.createdAt)}
                                </Text>
                                <Badge
                                  size="xs"
                                  variant="light"
                                  color={statusMeta?.color || 'gray'}
                                >
                                  {statusMeta?.label || rep.status}
                                </Badge>
                                {rep.isWarrantyRepair && (
                                  <Badge size="xs" variant="filled" color="teal">
                                    Гарантийный
                                  </Badge>
                                )}
                              </Group>

                              <Text size="xs" fw={700} className="tabular-nums">
                                {rep.totalPrice > 0
                                  ? formatMoney(rep.totalPrice)
                                  : '0 ₽ (по гарантии)'}
                              </Text>
                            </Group>
                          }
                        >
                          <Text size="xs" c="dimmed" mt={2}>
                            {rep.problem || 'Диагностика'}
                            {rep.diagnosis ? ` · Диагноз: ${rep.diagnosis}` : ''}
                          </Text>
                        </Timeline.Item>
                      );
                    })}
                  </Timeline>
                )}
              </Paper>

              {/* 5. Быстрые действия в футере (в 1 клик) */}
              {(canCreateWarrantyRepair || dossier.sale) && (
                <Box className="crm-sticky-modal-footer">
                  <Group gap="xs" wrap="wrap">
                    {canCreateWarrantyRepair && (
                      <Button
                        size="xs"
                        color="teal"
                        className="crm-touch-btn"
                        style={{ flex: isMobile ? '1 1 100%' : '1 1 auto' }}
                        leftSection={<Wrench size={15} />}
                        onClick={handleAcceptWarrantyRepair}
                      >
                        Принять в гарантийный ремонт
                      </Button>
                    )}

                    {dossier.sale && (
                      <Button
                        size="xs"
                        variant="light"
                        color="blue"
                        className="crm-touch-btn"
                        style={{ flex: isMobile ? '1 1 48%' : undefined }}
                        leftSection={<Printer size={15} />}
                        loading={printingDuplicate}
                        onClick={() => void handlePrintDuplicateWarranty()}
                      >
                        Дубликат гарантийного талона
                      </Button>
                    )}

                    {dossier.sale && canAccessShifts && (
                      <Button
                        size="xs"
                        variant="default"
                        className="crm-touch-btn"
                        style={{ flex: isMobile ? '1 1 48%' : undefined }}
                        leftSection={<Receipt size={15} />}
                        onClick={handleNavigateToReceipt}
                      >
                        Открыть чек
                      </Button>
                    )}
                  </Group>
                </Box>
              )}
            </Stack>
          )}
        </Stack>
      </Modal>

      <CameraScannerModal
        opened={cameraOpen}
        onClose={() => setCameraOpen(false)}
        closeOnDetect={true}
        zIndex={520}
        onDetected={(rawCode) => {
          playScannerBeep('success');
          executeLookup(rawCode);
          return {
            code: normalizeWarrantyCode(rawCode) || rawCode,
            label: 'IMEI / S/N считан',
            color: 'teal',
          };
        }}
      />
    </>
  );
}

export default WarrantyCheckerModal;
