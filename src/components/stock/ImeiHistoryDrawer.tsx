import { lazyWithRetry } from '../../utils/lazyWithRetry';
import { notifications } from '@mantine/notifications';
import { Suspense, useMemo, useState } from 'react';
import { SafeDrawer, SafeModal } from '../../core/ui';
import {
  ActionIcon,
  Badge,
  Box,
  Button,
  CopyButton,
  Divider,
  Group,
  Image,
  Loader,
  Menu,
  Paper,
  SimpleGrid,
  Skeleton,
  Stack,
  Text,
  Timeline,
  Title,
  Tooltip,
  UnstyledButton,
} from '@mantine/core';
import {
  ArrowLeftRight,
  BatteryCharging,
  Bookmark,
  BookmarkX,
  Check,
  ChevronDown,
  Clock,
  Copy,
  PackagePlus,
  Globe,
  Pencil,
  Printer,
  Send,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  Sparkles,
  Tag,
  Trash2,
  Wrench,
  ZoomIn,
} from 'lucide-react';
import { stockRowToPrintData } from '../../services/printing/presets';
import {
  formatReserveUntilBadge,
  type StockReservationRecord,
} from '../../services/stock/stockReservations';
import { printByTemplateType } from '../../services/printing/printEngine';
import { CrmErrorBoundary } from '../CrmErrorBoundary';
import { useImeiHistory, useToggleSitePublication } from '../../api/stock';
import { RequirePermission, usePermissions } from '../../auth/permissions';
import { useModuleConfig } from '../../core/config';
import { useResponsive } from '../../hooks/useResponsive';
import {
  STOCK_STATUS_LABELS,
  type ImeiTimelineEvent,
  type StaffProfile,
  type StockRow,
  type StorePoint,
} from '../../api/types';
import { formatDateTime, formatMoney } from '../../utils/format';
import {
  formatDaysInStock,
  getDaysInStock,
  getStockAgeStatus,
} from '../../utils/stockAge';
import { StockDevicePhotosBlock } from '../../features/stock/StockDevicePhotosBlock';

const LazyPriceTagPrintModal = lazyWithRetry(() =>
  import('../../features/printing/PriceTagPrintModal').then((m) => ({
    default: m.PriceTagPrintModal,
  })),
);
const LazyAvitoCardGeneratorModal = lazyWithRetry(() =>
  import('../../features/stock/AvitoCardGeneratorModal').then((m) => ({
    default: m.AvitoCardGeneratorModal,
  })),
);

interface ImeiHistoryDrawerProps {
  row: StockRow | null;
  staff: StaffProfile;
  currentStore?: StorePoint | null;
  isPublishedToTelegram?: boolean;
  onClose: () => void;
  reservation?: StockReservationRecord | null;
  onSendToPos: (row: StockRow) => void;
  onOpenTransfer: (row: StockRow) => void;
  onQuickTransfer?: (row: StockRow) => void;
  onPublishTelegram?: (row: StockRow, injectedPhotoFile?: File | null) => void;
  onEditItem?: (row: StockRow) => void;
  onWriteOff?: (row: StockRow) => void;
  onReserveItem?: (row: StockRow) => void;
  onReleaseReserve?: (row: StockRow) => void;
  onSendToRepair?: (row: StockRow) => void;
}

function timelineIcon(kind: ImeiTimelineEvent['kind']) {
  if (kind === 'return') return <ArrowLeftRight size={14} />;
  if (kind === 'reserve') return <Bookmark size={14} />;
  if (kind === 'receive') return <PackagePlus size={14} />;
  if (kind === 'transfer') return <ArrowLeftRight size={14} />;
  if (kind === 'repair') return <Wrench size={14} />;
  return <ShoppingBag size={14} />;
}

function timelineColor(kind: ImeiTimelineEvent['kind']): string {
  if (kind === 'return') return 'red';
  if (kind === 'reserve') return 'blue';
  if (kind === 'receive') return 'teal';
  if (kind === 'transfer') return 'blue';
  if (kind === 'repair') return 'orange';
  return 'grape';
}

export function ImeiHistoryDrawer({
  row,
  staff,
  currentStore = null,
  isPublishedToTelegram = false,
  onClose,
  reservation = null,
  onSendToPos,
  onOpenTransfer,
  onQuickTransfer,
  onPublishTelegram,
  onEditItem,
  onWriteOff,
  onReserveItem,
  onReleaseReserve,
  onSendToRepair,
}: ImeiHistoryDrawerProps) {
  const { isMobile } = useResponsive();
  const [zoomedPhotoUrl, setZoomedPhotoUrl] = useState<string | null>(null);
  const [printingKind, setPrintingKind] = useState<'label' | 'price_tag' | null>(null);
  const [priceTagModalOpen, setPriceTagModalOpen] = useState<boolean>(false);
  const { sectionConfig: tradeInCfg } = useModuleConfig('tradeIn');
  const [avitoCardModalOpen, setAvitoCardModalOpen] = useState<boolean>(false);

  const handlePrint = async (kind: 'label' | 'price_tag') => {
    if (!row) return;
    if (kind === 'price_tag') {
      setPriceTagModalOpen(true);
      return;
    }
    setPrintingKind(kind);
    try {
      await printByTemplateType(kind, [
        stockRowToPrintData(row, {
          storeName: currentStore?.name
            ? currentStore.name.toLowerCase().includes('icase')
              ? currentStore.name
              : `iCase · ${currentStore.name}`
            : row.pointName || 'iCase',
          storeAddress: currentStore?.address || '',
          storePhone: currentStore?.phone || '',
        }),
      ]);
    } catch {
      // уведомление об ошибке уже показано
    } finally {
      setPrintingKind(null);
    }
  };
  const historyQuery = useImeiHistory(row);
  const sitePubMutation = useToggleSitePublication();

  const perms = usePermissions(staff);
  const showCost = perms.canViewCostPrice;
  const allowTransfer = (perms.canManageStock || perms.canManageSettings) && perms.canTransferStock;
  const allowWriteOff = perms.canWriteOffStock;
  const statusInfo = row ? STOCK_STATUS_LABELS[row.status] : null;
  const isAvailableForAction = row?.status === 'in_stock' && row.qty > 0;

  const arrivalInfo = useMemo(() => {
    if (!row) return null;
    const receiveEvent = historyQuery.data?.events.find((e) => e.kind === 'receive');
    const receivedAt = row.createdAt || receiveEvent?.timestamp || '';
    const days = getDaysInStock(receivedAt);
    const isActiveUnit = row.status !== 'sold' && row.qty > 0;
    const ageStatus = isActiveUnit ? getStockAgeStatus(days) : 'fresh';
    return {
      receivedAt,
      days,
      ageStatus,
      isActiveUnit,
    };
  }, [row, historyQuery.data?.events]);

  return (
    <>
      <SafeDrawer
        opened={Boolean(row)}
        onClose={onClose}
        position="right"
        size={isMobile ? '100%' : 'lg'}
        title={
          <Text fw={700} size="lg">
            Карточка и история устройства
          </Text>
        }
      >
        {row && (
          <Stack gap="md">
            {/* Шапка устройства */}
            <Paper p="md" style={{ backgroundColor: '#F8FAFC' }}>
              <Stack gap="xs">
                <Group justify="space-between" align="flex-start" wrap="wrap" gap="xs">
                  <Box style={{ flex: 1, minWidth: 200 }}>
                    <Title order={4} lh={1.25}>
                      {row.model}
                    </Title>
                    <Text size="xs" c="dimmed" mt={2}>
                      {row.categoryName} · {row.pointName}
                    </Text>
                  </Box>

                  <Group gap={6} wrap="wrap">
                    {perms.canManageStock && row.warehouseZone !== 'service' ? (
                      <Tooltip
                        label={
                          row.onSite
                            ? 'Опубликовано на витрине icase52.ru — нажмите, чтобы снять с сайта'
                            : 'Не размещено на сайте — нажмите, чтобы опубликовать на icase52.ru'
                        }
                        withArrow
                      >
                        <Button
                          size="compact-xs"
                          variant={row.onSite ? 'light' : 'default'}
                          color={row.onSite ? 'teal' : 'gray'}
                          leftSection={<Globe size={12} />}
                          loading={sitePubMutation.isPending}
                          onClick={() =>
                            void sitePubMutation
                              .mutateAsync({
                                productId: row.productId,
                                enabled: !row.onSite,
                              })
                              .then(() => {
                                notifications.show({
                                  color: !row.onSite ? 'teal' : 'gray',
                                  title: !row.onSite
                                    ? 'Товар опубликован на сайте'
                                    : 'Товар снят с витрины сайта',
                                  message: row.model,
                                });
                              })
                              .catch((err: unknown) => {
                                notifications.show({
                                  color: 'red',
                                  title: 'Не удалось изменить публикацию',
                                  message: err instanceof Error ? err.message : 'Ошибка витрины',
                                });
                              })
                          }
                        >
                          {row.onSite ? 'На сайте' : 'Скрыт с сайта'}
                        </Button>
                      </Tooltip>
                    ) : row.onSite ? (
                      <Badge color="teal" variant="light" size="md">
                        На сайте
                      </Badge>
                    ) : null}
                    {isPublishedToTelegram && (
                      <Badge color="teal" variant="light" size="md">
                        Опубликовано в TG
                      </Badge>
                    )}
                    {reservation && (
                      <Tooltip
                        label={`Клиент: ${reservation.customerName}${reservation.customerPhone ? ` (${reservation.customerPhone})` : ''}${reservation.comment ? ` · ${reservation.comment}` : ''}`}
                        withArrow
                      >
                        <Badge color="yellow" variant="filled" c="dark" size="md">
                          {formatReserveUntilBadge(reservation.expiresAt)}
                        </Badge>
                      </Tooltip>
                    )}
                    {statusInfo && (
                      <Badge color={statusInfo.color} variant="light" size="lg">
                        {statusInfo.label}
                      </Badge>
                    )}

                  </Group>
                </Group>

                <Group gap="xs" wrap="wrap">
                  <Paper px="xs" py={4}>
                    <Group gap={6} wrap="nowrap">
                      <Text size="xs" c="dimmed">
                        {row.imei ? 'IMEI:' : 'Код:'}
                      </Text>
                      <Text size="xs" fw={700} className="mono-imei">
                        {row.codeDisplay}
                      </Text>
                      {row.codeDisplay !== '—' && row.codeDisplay !== 'Без IMEI' && (
                        <CopyButton value={row.codeDisplay} timeout={1500}>
                          {({ copied, copy }) => (
                            <Tooltip label={copied ? 'Скопировано' : 'Копировать IMEI'}>
                              <ActionIcon
                                size="xs"
                                variant="subtle"
                                color={copied ? 'teal' : 'blue'}
                                onClick={copy}
                                aria-label="Копировать IMEI"
                              >
                                {copied ? <Check size={13} /> : <Copy size={13} />}
                              </ActionIcon>
                            </Tooltip>
                          )}
                        </CopyButton>
                      )}
                    </Group>
                  </Paper>

                  {row.imei2 && row.imei2 !== row.codeDisplay && row.imei2 !== row.imei && (
                    <Paper px="xs" py={4}>
                      <Group gap={6} wrap="nowrap">
                        <Text size="xs" c="dimmed">
                          IMEI 2:
                        </Text>
                        <Text size="xs" fw={700} className="mono-imei">
                          {row.imei2}
                        </Text>
                        <CopyButton value={row.imei2} timeout={1500}>
                          {({ copied, copy }) => (
                            <Tooltip label={copied ? 'Скопировано' : 'Копировать IMEI 2'}>
                              <ActionIcon
                                size="xs"
                                variant="subtle"
                                color={copied ? 'teal' : 'blue'}
                                onClick={copy}
                                aria-label="Копировать IMEI 2"
                              >
                                {copied ? <Check size={13} /> : <Copy size={13} />}
                              </ActionIcon>
                            </Tooltip>
                          )}
                        </CopyButton>
                      </Group>
                    </Paper>
                  )}

                  {row.serialNo &&
                    row.serialNo !== row.codeDisplay &&
                    row.serialNo !== row.imei &&
                    row.serialNo !== row.imei2 && (
                      <Paper px="xs" py={4}>
                        <Group gap={6} wrap="nowrap">
                          <Text size="xs" c="dimmed">
                            S/N:
                          </Text>
                          <Text size="xs" fw={700} className="mono-imei">
                            {row.serialNo}
                          </Text>
                          <CopyButton value={row.serialNo} timeout={1500}>
                            {({ copied, copy }) => (
                              <Tooltip label={copied ? 'Скопировано' : 'Копировать S/N'}>
                                <ActionIcon
                                  size="xs"
                                  variant="subtle"
                                  color={copied ? 'teal' : 'blue'}
                                  onClick={copy}
                                  aria-label="Копировать S/N"
                                >
                                  {copied ? <Check size={13} /> : <Copy size={13} />}
                                </ActionIcon>
                              </Tooltip>
                            )}
                          </CopyButton>
                        </Group>
                      </Paper>
                    )}

                  {row.barcode &&
                    row.barcode !== row.codeDisplay &&
                    row.barcode !== row.imei &&
                    row.barcode !== row.imei2 &&
                    row.barcode !== row.serialNo && (
                      <Paper px="xs" py={4}>
                        <Group gap={6} wrap="nowrap">
                          <Text size="xs" c="dimmed">
                            EAN:
                          </Text>
                          <Text size="xs" fw={700} className="mono-imei">
                            {row.barcode}
                          </Text>
                          <CopyButton value={row.barcode} timeout={1500}>
                            {({ copied, copy }) => (
                              <Tooltip label={copied ? 'Скопировано' : 'Копировать штрихкод'}>
                                <ActionIcon
                                  size="xs"
                                  variant="subtle"
                                  color={copied ? 'teal' : 'blue'}
                                  onClick={copy}
                                  aria-label="Копировать штрихкод"
                                >
                                  {copied ? <Check size={13} /> : <Copy size={13} />}
                                </ActionIcon>
                              </Tooltip>
                            )}
                          </CopyButton>
                        </Group>
                      </Paper>
                    )}

                  <Badge
                    color={row.conditionKind === 'used' ? 'orange' : 'blue'}
                    variant="light"
                  >
                    {row.rawCondition || row.conditionLabel}
                  </Badge>

                  {row.batteryHealth != null && (
                    <Badge
                      color={row.batteryHealth >= 85 ? 'teal' : 'yellow'}
                      variant="light"
                      leftSection={<BatteryCharging size={12} />}
                      className="tabular-nums"
                    >
                      {row.batteryHealth}% АКБ
                    </Badge>
                  )}
                </Group>

                {/* Блок даты поступления и дней на складе (Dead Stock контроль) */}
                {arrivalInfo && (arrivalInfo.receivedAt || arrivalInfo.days != null) && (
                  <Paper
                    p="xs"
                    style={{
                      backgroundColor:
                        arrivalInfo.ageStatus === 'dead'
                          ? '#FEF2F2'
                          : arrivalInfo.ageStatus === 'aging'
                            ? '#FFF7ED'
                            : '#FFFFFF',
                      border: `1px solid ${
                        arrivalInfo.ageStatus === 'dead'
                          ? '#FECACA'
                          : arrivalInfo.ageStatus === 'aging'
                            ? '#FED7AA'
                            : '#E2E8F0'
                      }`,
                    }}
                  >
                    <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                      <Group gap={6} wrap="nowrap">
                        <Clock
                          size={15}
                          color={
                            arrivalInfo.ageStatus === 'dead'
                              ? '#DC2626'
                              : arrivalInfo.ageStatus === 'aging'
                                ? '#EA580C'
                                : '#64748B'
                          }
                        />
                        <Box>
                          <Text size="11px" c="dimmed">
                            Дата поступления на склад
                          </Text>
                          <Text size="xs" fw={600} className="tabular-nums">
                            {arrivalInfo.receivedAt
                              ? formatDateTime(arrivalInfo.receivedAt)
                              : '—'}
                          </Text>
                        </Box>
                      </Group>

                      {arrivalInfo.isActiveUnit && arrivalInfo.days != null && (
                        <Badge
                          size="md"
                          variant={arrivalInfo.ageStatus === 'fresh' ? 'light' : 'filled'}
                          color={
                            arrivalInfo.ageStatus === 'dead'
                              ? 'red'
                              : arrivalInfo.ageStatus === 'aging'
                                ? 'orange'
                                : 'gray'
                          }
                          className="tabular-nums"
                        >
                          На складе: {formatDaysInStock(arrivalInfo.days)}
                          {arrivalInfo.ageStatus === 'dead'
                            ? ' · 60+ дн.'
                            : arrivalInfo.ageStatus === 'aging'
                              ? ' · 30+ дн.'
                              : ''}
                        </Badge>
                      )}
                    </Group>
                  </Paper>
                )}

                <SimpleGrid cols={showCost ? 2 : 1} spacing="xs" mt={4}>
                  <RequirePermission permission="canViewCostPrice">
                    <Paper p="xs">
                      <Text size="11px" c="dimmed">
                        Себестоимость (закупка)
                      </Text>
                      <Text fw={700} size="md" className="tabular-nums">
                        {row.cost != null ? formatMoney(row.cost) : '—'}
                      </Text>
                    </Paper>
                  </RequirePermission>
                  <Paper p="xs">
                    <Text size="11px" c="dimmed">
                      Розничная цена продажи
                    </Text>
                    <Text fw={700} size="md" c="blue.7" className="tabular-nums">
                      {formatMoney(row.price)}
                    </Text>
                  </Paper>
                </SimpleGrid>

                {(row.kit || row.diagnostics || row.note) && (
                  <Text size="xs" c="dimmed">
                    {[
                      row.kit && `Комплект: ${row.kit}`,
                      row.diagnostics && `Диагностика: ${row.diagnostics}`,
                      row.note && `Заметка: ${row.note}`,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                )}
              </Stack>
            </Paper>

            {/* Информация о гарантии, если устройство продано */}
            {historyQuery.data?.saleInfo && (
              <Paper p="sm" style={{ backgroundColor: '#ECFDF5', borderColor: '#A7F3D0' }}>
                <Group gap="xs">
                  <ShieldCheck size={18} color="#059669" />
                  <Box>
                    <Text size="xs" fw={700} c="teal.9">
                      Чек №{historyQuery.data.saleInfo.saleNum} от{' '}
                      {formatDateTime(historyQuery.data.saleInfo.soldAt)}
                    </Text>
                    <Text size="xs" c="teal.8">
                      {historyQuery.data.saleInfo.warrantyUntil
                        ? `Гарантия до ${formatDateTime(historyQuery.data.saleInfo.warrantyUntil)} (${historyQuery.data.saleInfo.warrantyMonths} мес.)`
                        : 'Продано через POS-кассу'}
                    </Text>
                  </Box>
                </Group>
              </Paper>
            )}

            {/* Блок «Фотографии для сайта (Б/У)» + генератор карточки для Авито — строго только для Б/У */}
            {row.conditionKind === 'used' && (
              <Stack gap="xs">
                <StockDevicePhotosBlock
                  row={row}
                  effectiveCondition="used"
                  showManualSyncButton
                  canEdit={perms.canManageStock || perms.canReceiveStock}
                />
              </Stack>
            )}

            {/* Галерея фото Б/У с увеличением по клику */}
            {historyQuery.data && historyQuery.data.photoUrls.length > 0 && (
              <Stack gap="xs">
                <Text size="xs" fw={700} c="dimmed" tt="uppercase">
                  Фотографии устройства ({historyQuery.data.photoUrls.length})
                </Text>
                <SimpleGrid cols={3} spacing="xs">
                  {historyQuery.data.photoUrls.map((url, idx) => (
                    <Paper
                      key={`${url}-${idx}`}
                      p={4}
                      pos="relative"
                      style={{ cursor: 'zoom-in' }}
                      onClick={() => setZoomedPhotoUrl(url)}
                    >
                      <Image
                        src={url}
                        alt={`${row.model} фото ${idx + 1}`}
                        h={88}
                        radius="sm"
                        fit="cover"
                      />
                      <ActionIcon
                        size="xs"
                        variant="light"
                        color="dark"
                        pos="absolute"
                        bottom={8}
                        right={8}
                        aria-label="Увеличить фото"
                      >
                        <ZoomIn size={12} />
                      </ActionIcon>
                    </Paper>
                  ))}
                </SimpleGrid>
              </Stack>
            )}

            <Divider color="#E2E8F0" />

            {/* Mantine Timeline истории жизненного цикла IMEI */}
            <Box>
              <Text size="xs" fw={700} c="dimmed" tt="uppercase" mb="sm">
                Жизненный цикл IMEI (Приёмка → Перемещения → Ремонты → Продажа)
              </Text>

              {(historyQuery.isError || historyQuery.data?.incomplete) && (
                <Text size="xs" c="orange.8">Часть истории недоступна. Сверьте документы перед выдачей.</Text>
              )}
              {historyQuery.isLoading ? (
                <Stack gap="sm">
                  <Skeleton height={48} radius="md" />
                  <Skeleton height={48} radius="md" />
                  <Skeleton height={48} radius="md" />
                </Stack>
              ) : (
                <Timeline
                  active={(historyQuery.data?.events.length ?? 1) - 1}
                  bulletSize={28}
                  lineWidth={2}
                >
                  {(historyQuery.data?.events ?? []).map((ev) => (
                    <Timeline.Item
                      key={ev.id}
                      bullet={timelineIcon(ev.kind)}
                      color={timelineColor(ev.kind)}
                      title={
                        <Group gap="xs">
                          <Text size="sm" fw={600}>
                            {ev.title}
                          </Text>
                          {ev.badge && (
                            <Badge size="xs" variant="light" color={timelineColor(ev.kind)}>
                              {ev.badge}
                            </Badge>
                          )}
                        </Group>
                      }
                    >
                      {ev.subtitle && (
                        <Text size="xs" c="dimmed" mt={2}>
                          {ev.subtitle}
                        </Text>
                      )}
                      <Text size="11px" c="dimmed" mt={4} className="tabular-nums">
                        {formatDateTime(ev.timestamp)}
                      </Text>
                    </Timeline.Item>
                  ))}
                </Timeline>
              )}
            </Box>

            <Divider color="#E2E8F0" mt="sm" />

            <Box className="crm-modal-sticky-footer">
              <Stack gap="xs">
                <SimpleGrid cols={4} spacing="xs">
                  {onEditItem && (
                    <UnstyledButton
                      type="button"
                      onClick={() => onEditItem(row)}
                      aria-label="Редактировать"
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 4,
                        padding: '8px 4px',
                        minHeight: 54,
                        minWidth: 0,
                        borderRadius: 8,
                        border: '1px solid #E2E8F0',
                        backgroundColor: '#FFFFFF',
                        color: '#0F172A',
                      }}
                    >
                      <Pencil size={17} color="#334155" />
                      <Text size="11px" fw={600} lh={1.15} ta="center" style={{ whiteSpace: 'nowrap' }}>
                        Редакт.
                      </Text>
                    </UnstyledButton>
                  )}

                  {reservation || row.status === 'reserved' ? (
                    onReleaseReserve && (
                      <UnstyledButton
                        type="button"
                        onClick={() => onReleaseReserve(row)}
                        aria-label="Снять резерв"
                        title="Снять резерв"
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: 4,
                          padding: '8px 4px',
                          minHeight: 54,
                          minWidth: 0,
                          borderRadius: 8,
                          border: '1px solid #FDE047',
                          backgroundColor: '#FEFCE8',
                          color: '#854D0E',
                        }}
                      >
                        <BookmarkX size={17} color="#CA8A04" />
                        <Text size="11px" fw={600} lh={1.15} ta="center" style={{ whiteSpace: 'nowrap' }}>
                          Резерв
                        </Text>
                      </UnstyledButton>
                    )
                  ) : (
                    onReserveItem &&
                    isAvailableForAction && (
                      <UnstyledButton
                        type="button"
                        onClick={() => onReserveItem(row)}
                        aria-label="Резерв"
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: 4,
                          padding: '8px 4px',
                          minHeight: 54,
                          minWidth: 0,
                          borderRadius: 8,
                          border: '1px solid #E2E8F0',
                          backgroundColor: '#FFFFFF',
                          color: '#0F172A',
                        }}
                      >
                        <Bookmark size={17} color="#CA8A04" />
                        <Text size="11px" fw={600} lh={1.15} ta="center" style={{ whiteSpace: 'nowrap' }}>
                          Резерв
                        </Text>
                      </UnstyledButton>
                    )
                  )}

                  {allowTransfer && (
                    <UnstyledButton
                      type="button"
                      disabled={!isAvailableForAction}
                      data-testid="drawer-quick-transfer-btn"
                      aria-label="Переместить"
                      onClick={() => {
                        if (!isAvailableForAction) return;
                        if (onQuickTransfer) {
                          onQuickTransfer(row);
                        } else {
                          onOpenTransfer(row);
                        }
                        onClose();
                      }}
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 4,
                        padding: '8px 2px',
                        minHeight: 54,
                        minWidth: 0,
                        borderRadius: 8,
                        border: '1px solid #E2E8F0',
                        backgroundColor: '#FFFFFF',
                        color: '#0F172A',
                        opacity: isAvailableForAction ? 1 : 0.45,
                        cursor: isAvailableForAction ? 'pointer' : 'not-allowed',
                      }}
                    >
                      <ArrowLeftRight size={17} color="#2563EB" />
                      <Text size="10.5px" fw={600} lh={1.15} ta="center" style={{ whiteSpace: 'nowrap' }}>
                        Переместить
                      </Text>
                    </UnstyledButton>
                  )}

                  <Menu withinPortal position="top" shadow="md" width={185}>
                    <Menu.Target>
                      <UnstyledButton
                        type="button"
                        aria-label="Печать"
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: 4,
                          padding: '8px 4px',
                          minHeight: 54,
                          minWidth: 0,
                          borderRadius: 8,
                          border: '1px solid #E2E8F0',
                          backgroundColor: '#FFFFFF',
                          color: '#0F172A',
                        }}
                      >
                        {printingKind ? (
                          <Loader size={16} color="teal" />
                        ) : (
                          <Printer size={17} color="#0D9488" />
                        )}
                        <Group gap={2} wrap="nowrap" justify="center">
                          <Text size="11px" fw={600} lh={1.15} style={{ whiteSpace: 'nowrap' }}>
                            Печать
                          </Text>
                          <ChevronDown size={11} color="#64748B" />
                        </Group>
                      </UnstyledButton>
                    </Menu.Target>
                    <Menu.Dropdown>
                      <Menu.Item
                        leftSection={<Printer size={15} color="#2563EB" />}
                        onClick={() => void handlePrint('label')}
                      >
                        Этикетка
                      </Menu.Item>
                      <Menu.Item
                        leftSection={<Tag size={15} color="#0D9488" />}
                        onClick={() => void handlePrint('price_tag')}
                      >
                        Ценник
                      </Menu.Item>
                    </Menu.Dropdown>
                  </Menu>

                  {onPublishTelegram && (
                    <UnstyledButton
                      type="button"
                      onClick={() => onPublishTelegram(row)}
                      aria-label="Telegram"
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 4,
                        padding: '8px 4px',
                        minHeight: 54,
                        minWidth: 0,
                        borderRadius: 8,
                        border: '1px solid #E2E8F0',
                        backgroundColor: '#FFFFFF',
                        color: '#0F172A',
                      }}
                    >
                      <Send size={17} color="#0891B2" />
                      <Text size="11px" fw={600} lh={1.15} ta="center" style={{ whiteSpace: 'nowrap' }}>
                        Telegram
                      </Text>
                    </UnstyledButton>
                  )}

                  {row.conditionKind === 'used' && tradeInCfg.toggles.showAvitoGenerator && (
                    <UnstyledButton
                      type="button"
                      data-testid="open-avito-card-generator-btn"
                      aria-label="Авито"
                      onClick={() => setAvitoCardModalOpen(true)}
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 4,
                        padding: '8px 4px',
                        minHeight: 54,
                        minWidth: 0,
                        borderRadius: 8,
                        border: '1px solid #BEF264',
                        backgroundColor: '#F7FEE7',
                        color: '#0F172A',
                      }}
                    >
                      <Sparkles size={17} color="#4D7C0F" />
                      <Text size="11px" fw={700} lh={1.15} ta="center" style={{ whiteSpace: 'nowrap' }}>
                        Авито
                      </Text>
                    </UnstyledButton>
                  )}

                  {onSendToRepair && isAvailableForAction && (
                    <UnstyledButton
                      type="button"
                      aria-label="В ремонт"
                      onClick={() => {
                        onSendToRepair(row);
                        onClose();
                      }}
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 4,
                        padding: '8px 4px',
                        minHeight: 54,
                        minWidth: 0,
                        borderRadius: 8,
                        border: '1px solid #E2E8F0',
                        backgroundColor: '#FFFFFF',
                        color: '#0F172A',
                      }}
                    >
                      <Wrench size={17} color="#EA580C" />
                      <Text size="11px" fw={600} lh={1.15} ta="center" style={{ whiteSpace: 'nowrap' }}>
                        В ремонт
                      </Text>
                    </UnstyledButton>
                  )}

                  {allowWriteOff && onWriteOff && isAvailableForAction && (
                    <UnstyledButton
                      type="button"
                      aria-label="Списать"
                      onClick={() => onWriteOff(row)}
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 4,
                        padding: '8px 4px',
                        minHeight: 54,
                        minWidth: 0,
                        borderRadius: 8,
                        border: '1px solid #FECACA',
                        backgroundColor: '#FEF2F2',
                        color: '#B91C1C',
                      }}
                    >
                      <Trash2 size={17} color="#DC2626" />
                      <Text size="11px" fw={600} lh={1.15} ta="center" style={{ whiteSpace: 'nowrap' }}>
                        Списать
                      </Text>
                    </UnstyledButton>
                  )}
                </SimpleGrid>

                <Button
                  fullWidth
                  size="sm"
                  color="blue"
                  className="crm-touch-btn"
                  leftSection={<ShoppingCart size={16} />}
                  disabled={!isAvailableForAction}
                  onClick={() => {
                    onSendToPos(row);
                    onClose();
                  }}
                >
                  В кассу
                </Button>
              </Stack>
            </Box>
          </Stack>
        )}
      </SafeDrawer>

      <SafeModal
        opened={Boolean(zoomedPhotoUrl)}
        onClose={() => setZoomedPhotoUrl(null)}
        title="Фотография устройства"
        fullScreen={isMobile}
        size="xl"
        centered
      >
        {zoomedPhotoUrl && (
          <Image
            src={zoomedPhotoUrl}
            alt="Увеличенное фото устройства"
            radius="md"
            fit="contain"
            mah="75vh"
          />
        )}
      </SafeModal>

      {priceTagModalOpen && Boolean(row) && (
        <CrmErrorBoundary compact sectionTitle="Печать ценника">
          <Suspense fallback={null}>
            <LazyPriceTagPrintModal
              opened={priceTagModalOpen && Boolean(row)}
              rows={row ? [row] : []}
              currentStore={currentStore}
              onClose={() => setPriceTagModalOpen(false)}
            />
          </Suspense>
        </CrmErrorBoundary>
      )}

      {avitoCardModalOpen && Boolean(row && row.conditionKind === 'used') && (
        <CrmErrorBoundary compact sectionTitle="Генератор карточки Авито (Canvas)">
          <Suspense fallback={null}>
            <LazyAvitoCardGeneratorModal
              row={row}
              opened={avitoCardModalOpen && Boolean(row && row.conditionKind === 'used')}
              extraPhotoUrls={historyQuery.data?.photoUrls ?? []}
              onClose={() => setAvitoCardModalOpen(false)}
              onSendToTelegram={
                onPublishTelegram
                  ? (targetRow, cardFile) => {
                      setAvitoCardModalOpen(false);
                      onPublishTelegram(targetRow, cardFile);
                    }
                  : undefined
              }
            />
          </Suspense>
        </CrmErrorBoundary>
      )}
    </>
  );
}
