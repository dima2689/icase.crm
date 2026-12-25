import { useMemo } from 'react';
import { usePersistedState } from '../../hooks/usePersistedState';
import {
  ActionIcon,
  Badge,
  Box,
  Button,
  Checkbox,
  CopyButton,
  Group,
  Pagination,
  Paper,
  Skeleton,
  Stack,
  Text,
  Tooltip,
} from '@mantine/core';
import type { MRT_RowSelectionState } from 'mantine-react-table';
import {
  AlertTriangle,
  ArrowLeftRight,
  BatteryCharging,
  Bookmark,
  BookmarkX,
  Camera,
  Check,
  Clock,
  Copy,
  Pencil,
  Send,
  ShoppingCart,
  Tag,
  Trash2,
  Wrench,
} from 'lucide-react';
import { STOCK_STATUS_LABELS, type StockRow } from '../../api/types';
import { isStockRowPublishedToTelegram } from '../../features/marketing/marketingConfig';
import {
  getUsedItemPhotoSummarySync,
  type UsedPhotosMetaMap,
} from '../../features/stock/stockPhotoStorage';
import {
  findReservationForStockRow,
  formatReserveUntilBadge,
  type StockReservationsMap,
} from '../../features/stock/stockReservations';
import { formatMoney } from '../../utils/format';
import { formatDaysInStock, getDaysInStock, getStockAgeStatus } from '../../utils/stockAge';

export interface StockMobileCardListProps {
  rows: StockRow[];
  isLoading: boolean;
  showCost: boolean;
  allowPos: boolean;
  allowTransfer: boolean;
  allowWriteOff?: boolean;
  rowSelection: MRT_RowSelectionState;
  publishedTelegramMap?: Record<string, string>;
  reservationsMap?: StockReservationsMap;
  usedPhotosMetaMap?: UsedPhotosMetaMap;
  onToggleRow: (rowId: string, checked: boolean) => void;
  onTogglePageRows: (rowIds: string[], checked: boolean) => void;
  onSelectAllFiltered: () => void;
  onOpenHistory: (row: StockRow) => void;
  onPrintPriceTag: (row: StockRow) => void;
  onPublishTelegram: (row: StockRow) => void;
  onSendToPos: (row: StockRow) => void;
  onTransferRow: (row: StockRow) => void;
  onEditItem: (row: StockRow) => void;
  onWriteOff: (row: StockRow) => void;
  onReserveItem: (row: StockRow) => void;
  onReleaseReserve: (row: StockRow) => void;
  onSendToRepair: (row: StockRow) => void;
}

const MOBILE_PAGE_SIZE = 20;

export function StockMobileCardList({
  rows,
  isLoading,
  showCost,
  allowPos,
  allowTransfer,
  allowWriteOff = false,
  rowSelection,
  publishedTelegramMap = {},
  reservationsMap = {},
  usedPhotosMetaMap = {},
  onToggleRow,
  onTogglePageRows,
  onSelectAllFiltered,
  onOpenHistory,
  onPrintPriceTag,
  onPublishTelegram,
  onSendToPos,
  onTransferRow,
  onEditItem,
  onWriteOff,
  onReserveItem,
  onReleaseReserve,
  onSendToRepair,
}: StockMobileCardListProps) {
  const [page, setPage] = usePersistedState<number>('crm_page_stock_mobile_page', 1);

  const totalPages = Math.max(1, Math.ceil(rows.length / MOBILE_PAGE_SIZE));
  const safePage = Math.min(page, totalPages);

  const pageRows = useMemo(() => {
    const start = (safePage - 1) * MOBILE_PAGE_SIZE;
    return rows.slice(start, start + MOBILE_PAGE_SIZE);
  }, [rows, safePage]);

  const pageRowIds = useMemo(() => pageRows.map((r) => r.rowId), [pageRows]);
  const allPageChecked =
    pageRowIds.length > 0 && pageRowIds.every((id) => Boolean(rowSelection[id]));
  const somePageChecked =
    !allPageChecked && pageRowIds.some((id) => Boolean(rowSelection[id]));

  if (isLoading) {
    return (
      <Stack gap="xs">
        <Skeleton height={116} radius="md" />
        <Skeleton height={116} radius="md" />
        <Skeleton height={116} radius="md" />
      </Stack>
    );
  }

  if (rows.length === 0) {
    return (
      <Paper
        p="lg"
        radius="md"
        style={{ border: '1px solid #E2E8F0', backgroundColor: '#FFFFFF' }}
      >
        <Text size="sm" c="dimmed" ta="center">
          По выбранным фильтрам остатки не найдены
        </Text>
      </Paper>
    );
  }

  return (
    <Stack gap="xs">
      <Paper
        px="sm"
        py={8}
        radius="md"
        style={{ border: '1px solid #E2E8F0', backgroundColor: '#FFFFFF' }}
      >
        <Group justify="space-between" align="center" wrap="wrap" gap="xs">
          <Checkbox
            size="sm"
            color="teal"
            checked={allPageChecked}
            indeterminate={somePageChecked}
            onChange={(e) => onTogglePageRows(pageRowIds, e.currentTarget.checked)}
            label={
              <Text size="xs" fw={600} className="tabular-nums">
                Выбрать страницу ({pageRows.length})
              </Text>
            }
          />

          {rows.length > pageRows.length && (
            <Button
              size="compact-xs"
              variant="subtle"
              color="teal"
              onClick={onSelectAllFiltered}
              className="tabular-nums"
            >
              Выбрать все ({rows.length})
            </Button>
          )}
        </Group>
      </Paper>

      {pageRows.map((item) => {
        const isChecked = Boolean(rowSelection[item.rowId]);
        const inStock = item.status === 'in_stock' && item.qty > 0;
        const statusInfo = STOCK_STATUS_LABELS[item.status];
        const codeValue = item.imei || item.serialNo || item.sku;
        const days = item.status !== 'sold' && item.qty > 0 ? getDaysInStock(item.createdAt) : null;
        const ageStatus = getStockAgeStatus(days);
        const publishedInTg = isStockRowPublishedToTelegram(item, publishedTelegramMap);
        const reservation = findReservationForStockRow(item, reservationsMap);
        const isReserved = Boolean(reservation) || item.status === 'reserved';
        const usedPhotoSummary =
          item.conditionKind === 'used'
            ? getUsedItemPhotoSummarySync(item, usedPhotosMetaMap)
            : null;

        return (
          <Paper
            key={item.rowId}
            p="sm"
            radius="md"
            onClick={() => onOpenHistory(item)}
            style={{
              border: isChecked ? '1.5px solid #0D9488' : '1px solid #E2E8F0',
              backgroundColor: isChecked ? '#F0FDFA' : '#FFFFFF',
              cursor: 'pointer',
              transition: 'border-color 120ms ease, background-color 120ms ease',
            }}
          >
            <Stack gap={8}>
              <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs">
                <Group gap="xs" align="flex-start" wrap="nowrap" style={{ minWidth: 0, flex: 1 }}>
                  <Box
                    pt={2}
                    onClick={(e) => {
                      e.stopPropagation();
                    }}
                  >
                    <Checkbox
                      size="sm"
                      color="teal"
                      checked={isChecked}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => {
                        e.stopPropagation();
                        onToggleRow(item.rowId, e.currentTarget.checked);
                      }}
                      aria-label={`Выбрать ${item.model}`}
                    />
                  </Box>

                  {usedPhotoSummary && usedPhotoSummary.count > 0 && (
                    <Box
                      style={{
                        width: 34,
                        height: 34,
                        borderRadius: 8,
                        overflow: 'hidden',
                        border: usedPhotoSummary.allSynced
                          ? '1.5px solid #0D9488'
                          : '1px solid #CBD5E1',
                        backgroundColor: '#F1F5F9',
                        flexShrink: 0,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      {usedPhotoSummary.coverUrl ? (
                        <img
                          src={usedPhotoSummary.coverUrl}
                          alt={item.model}
                          style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                        />
                      ) : (
                        <Camera size={15} color="#0D9488" />
                      )}
                    </Box>
                  )}

                  <Box style={{ minWidth: 0, flex: 1 }}>
                    <Text fw={700} size="sm" lineClamp={2} lh={1.25}>
                      {item.model}
                    </Text>
                    <Text size="xs" c="dimmed" mt={2} lineClamp={1}>
                      {item.categoryName} · {item.pointName}
                    </Text>
                  </Box>
                </Group>

                <Box ta="right" style={{ flexShrink: 0 }}>
                  <Text fw={800} size="sm" className="tabular-nums">
                    {formatMoney(item.price)}
                  </Text>
                  {showCost && item.cost != null && (
                    <Text size="11px" c="dimmed" className="tabular-nums">
                      Себ: {formatMoney(item.cost)}
                    </Text>
                  )}
                </Box>
              </Group>

              <Group justify="space-between" align="center" wrap="wrap" gap={6}>
                <Group gap={6} wrap="wrap" align="center">
                  <Badge
                    size="xs"
                    variant="light"
                    color={item.conditionKind === 'used' ? 'orange' : 'teal'}
                  >
                    {item.conditionLabel}
                  </Badge>

                  {item.batteryHealth != null && item.batteryHealth > 0 && (
                    <Badge
                      size="xs"
                      variant="outline"
                      color={item.batteryHealth >= 85 ? 'teal' : 'orange'}
                      leftSection={<BatteryCharging size={10} />}
                      className="tabular-nums"
                    >
                      {item.batteryHealth}%
                    </Badge>
                  )}

                  <Badge size="xs" variant="light" color={statusInfo.color} className="tabular-nums">
                    {item.qty} шт. · {statusInfo.label}
                  </Badge>

                  {reservation && (
                    <Tooltip
                      label={`Клиент: ${reservation.customerName}${reservation.customerPhone ? ` (${reservation.customerPhone})` : ''}`}
                      withArrow
                    >
                      <Badge size="xs" variant="filled" color="yellow" c="dark">
                        {formatReserveUntilBadge(reservation.expiresAt)}
                      </Badge>
                    </Tooltip>
                  )}

                  {usedPhotoSummary &&
                    (usedPhotoSummary.count > 0 ? (
                      <Badge
                        size="xs"
                        variant="light"
                        color={usedPhotoSummary.allSynced ? 'teal' : 'blue'}
                        leftSection={<Camera size={10} />}
                        className="tabular-nums"
                      >
                        {usedPhotoSummary.count} фото{usedPhotoSummary.allSynced ? ' · сайт' : ''}
                      </Badge>
                    ) : (
                      <Badge
                        size="xs"
                        variant="outline"
                        color="gray"
                        leftSection={<Camera size={10} />}
                      >
                        Без фото
                      </Badge>
                    ))}

                  {publishedInTg && (
                    <Badge size="xs" variant="light" color="teal">
                      Опубликовано в TG
                    </Badge>
                  )}

                  {days != null && ageStatus !== 'fresh' && (
                    <Badge
                      size="xs"
                      variant="light"
                      color={ageStatus === 'dead' ? 'red' : 'orange'}
                      leftSection={
                        ageStatus === 'dead' ? <AlertTriangle size={10} /> : <Clock size={10} />
                      }
                      className="tabular-nums"
                    >
                      {formatDaysInStock(days)}
                    </Badge>
                  )}
                </Group>

                <Group
                  gap={4}
                  wrap="nowrap"
                  onClick={(e) => {
                    e.stopPropagation();
                  }}
                >
                  {codeValue && (
                    <CopyButton value={codeValue} timeout={1500}>
                      {({ copied, copy }) => (
                        <Tooltip label={copied ? 'Скопировано' : codeValue}>
                          <ActionIcon
                            size="md"
                            variant="subtle"
                            color={copied ? 'teal' : 'gray'}
                            onClick={(e) => {
                              e.stopPropagation();
                              copy();
                            }}
                            aria-label="Скопировать IMEI или код"
                          >
                            {copied ? <Check size={15} /> : <Copy size={15} />}
                          </ActionIcon>
                        </Tooltip>
                      )}
                    </CopyButton>
                  )}

                  <ActionIcon
                    size="md"
                    variant="default"
                    onClick={(e) => {
                      e.stopPropagation();
                      onEditItem(item);
                    }}
                    aria-label="Редактировать"
                  >
                    <Pencil size={14} />
                  </ActionIcon>

                  {isReserved ? (
                    <ActionIcon
                      size="md"
                      variant="light"
                      color="yellow"
                      onClick={(e) => {
                        e.stopPropagation();
                        onReleaseReserve(item);
                      }}
                      aria-label="Снять резерв"
                    >
                      <BookmarkX size={14} />
                    </ActionIcon>
                  ) : (
                    inStock && (
                      <ActionIcon
                        size="md"
                        variant="light"
                        color="yellow"
                        onClick={(e) => {
                          e.stopPropagation();
                          onReserveItem(item);
                        }}
                        aria-label="В резерв"
                      >
                        <Bookmark size={14} />
                      </ActionIcon>
                    )
                  )}

                  {inStock && (
                    <ActionIcon
                      size="md"
                      variant="light"
                      color="orange"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSendToRepair(item);
                      }}
                      aria-label="В ремонт"
                    >
                      <Wrench size={14} />
                    </ActionIcon>
                  )}

                  {allowWriteOff && inStock && (
                    <ActionIcon
                      size="md"
                      variant="light"
                      color="red"
                      onClick={(e) => {
                        e.stopPropagation();
                        onWriteOff(item);
                      }}
                      aria-label="Списать"
                    >
                      <Trash2 size={14} />
                    </ActionIcon>
                  )}

                  <ActionIcon
                    size="md"
                    variant="light"
                    color="cyan"
                    onClick={(e) => {
                      e.stopPropagation();
                      onPublishTelegram(item);
                    }}
                    aria-label="В Telegram"
                  >
                    <Send size={14} />
                  </ActionIcon>

                  <ActionIcon
                    size="md"
                    variant="light"
                    color="teal"
                    onClick={(e) => {
                      e.stopPropagation();
                      onPrintPriceTag(item);
                    }}
                    aria-label="Печать ценника"
                  >
                    <Tag size={15} />
                  </ActionIcon>

                  {allowTransfer && inStock && (
                    <ActionIcon
                      size="md"
                      variant="light"
                      color="indigo"
                      onClick={(e) => {
                        e.stopPropagation();
                        onTransferRow(item);
                      }}
                      aria-label="Переместить устройство"
                    >
                      <ArrowLeftRight size={15} />
                    </ActionIcon>
                  )}

                  {allowPos && inStock && (
                    <ActionIcon
                      size="md"
                      variant="light"
                      color="blue"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSendToPos(item);
                      }}
                      aria-label="Отправить в кассу"
                    >
                      <ShoppingCart size={15} />
                    </ActionIcon>
                  )}
                </Group>
              </Group>

              {codeValue && (
                <Text size="11px" c="dimmed" className="mono-imei">
                  {item.imei ? `IMEI: ${item.imei}` : item.serialNo ? `S/N: ${item.serialNo}` : item.sku ? `SKU: ${item.sku}` : 'Без артикула'}
                </Text>
              )}
            </Stack>
          </Paper>
        );
      })}

      {totalPages > 1 && (
        <Group justify="center" mt="xs">
          <Pagination
            size="sm"
            total={totalPages}
            value={safePage}
            onChange={setPage}
            color="teal"
          />
        </Group>
      )}
    </Stack>
  );
}
