import { useMemo, useState } from 'react';
import { useDebouncedValue } from '@mantine/hooks';
import { usePermissions } from '../../auth/permissions';
import {
  ActionIcon,
  Badge,
  Box,
  Button,
  Chip,
  Drawer,
  Group,
  Paper,
  ScrollArea,
  Skeleton,
  Stack,
  Table,
  Text,
  TextInput,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  ArrowLeftRight,
  ClipboardCheck,
  Eye,
  FileText,
  PackageMinus,
  PackagePlus,
  Printer,
  RefreshCw,
  Search,
  Tag,
  X,
} from 'lucide-react';
import { useStockDocuments } from '../../api/stock';
import {
  type StaffProfile,
  type StockDocTypeKey,
  type StockDocumentRecord,
  type StorePoint,
} from '../../api/types';
import { usePersistedState } from '../../hooks/usePersistedState';
import { useResponsive } from '../../hooks/useResponsive';
import { formatDateTime, formatMoney } from '../../utils/format';
import { receivedLineToPrintData } from '../../services/printing/presets';
import { printByTemplateType } from '../../services/printing/printEngine';

const DOC_TYPE_META: Record<
  StockDocTypeKey,
  { label: string; color: string; shortLabel: string }
> = {
  in: { label: 'Приходная накладная', shortLabel: 'Приход', color: 'teal' },
  writeoff: { label: 'Списание / Корректировка', shortLabel: 'Списание', color: 'red' },
  transfer: { label: 'Перемещение', shortLabel: 'Перемещение', color: 'blue' },
  inventory: { label: 'Инвентаризация', shortLabel: 'Инвентаризация', color: 'indigo' },
  supret: { label: 'Возврат поставщику', shortLabel: 'Возврат пост.', color: 'orange' },
};

const DOC_STATUS_META: Record<
  StockDocumentRecord['status'],
  { label: string; color: string }
> = {
  posted: { label: 'Проведён', color: 'teal' },
  draft: { label: 'Черновик', color: 'yellow' },
  cancelled: { label: 'Отменён', color: 'gray' },
};

export interface StockDocumentsPanelProps {
  staff: StaffProfile;
  currentStore: StorePoint | null;
}

export function StockDocumentsPanel({ staff, currentStore }: StockDocumentsPanelProps) {
  const { isMobile } = useResponsive();
  const { canViewCostPrice: showCost } = usePermissions(staff);
  const docsQuery = useStockDocuments(staff, true);

  const [search, setSearch] = usePersistedState<string>('crm_page_stock_docs_search', '');
  const [debouncedDocSearch] = useDebouncedValue(search, 180);
  const [instantDocSearch, setInstantDocSearch] = useState<string | null>(null);
  const effectiveDocSearch =
    search === ''
      ? ''
      : instantDocSearch !== null && instantDocSearch === search
        ? instantDocSearch
        : debouncedDocSearch;
  const [typeFilter, setTypeFilter] = usePersistedState<'all' | StockDocTypeKey>('crm_page_stock_docs_type', 'all');
  const [selectedDoc, setSelectedDoc] = useState<StockDocumentRecord | null>(null);
  const [printingDocId, setPrintingDocId] = useState<string | null>(null);

  const docs = docsQuery.data ?? [];

  const [visibleDocsCount, setVisibleDocsCount] = useState(60);
  const filteredDocs = useMemo(() => {
    const q = effectiveDocSearch.trim().toLowerCase();
    return docs.filter((doc) => {
      if (typeFilter !== 'all' && doc.type !== typeFilter) return false;
      if (!q) return true;
      const lineText = doc.lines
        .map((l) => `${l.productName} ${l.sku} ${l.barcode} ${l.codes.join(' ')}`)
        .join(' ')
        .toLowerCase();
      const hay = `${doc.num} ${doc.supplierName} ${doc.whToName} ${doc.whFromName} ${doc.note} ${doc.reason} ${doc.invoice} ${lineText}`.toLowerCase();
      return hay.includes(q);
    });
  }, [docs, effectiveDocSearch, typeFilter]);

  const handlePrintDocumentTags = async (
    doc: StockDocumentRecord,
    kind: 'price_tag' | 'label',
  ) => {
    if (doc.lines.length === 0) {
      notifications.show({
        color: 'orange',
        title: 'В документе нет строк',
        message: 'Не найдены позиции для печати ценников',
      });
      return;
    }

    setPrintingDocId(doc.id);
    try {
      const storeLabel = currentStore?.name ? `iCase · ${currentStore.name}` : 'iCase';
      const payloads = [];
      for (const line of doc.lines) {
        if (line.unitSnapshots && line.unitSnapshots.length > 0) {
          for (const snap of line.unitSnapshots) {
            payloads.push(
              receivedLineToPrintData(
                {
                  modelName: line.productName,
                  trackingType: snap.trackingType,
                  serialOrImei: snap.code,
                  quantity: 1,
                  condition: snap.condition,
                  batteryHealth: snap.batteryHealth,
                  storage: snap.storage || undefined,
                  color: snap.color || undefined,
                  purchasePrice: showCost ? (snap.cost ?? line.cost ?? 0) : 0,
                  retailPrice: snap.salePrice ?? line.salePrice ?? 0,
                },
                storeLabel,
                doc.num,
              ),
            );
          }
        } else if (line.codes.length > 0) {
          const lineLooksUsed = /(?:^|[\s(/\-.,])(?:б\/у|бу|used)/i.test(line.productName);
          for (const code of line.codes) {
            payloads.push(
              receivedLineToPrintData(
                {
                  modelName: line.productName,
                  trackingType: /^\d{15}$/.test(code) ? 'imei' : 'serial',
                  serialOrImei: code,
                  quantity: 1,
                  condition: lineLooksUsed ? 'used' : 'new',
                  purchasePrice: showCost ? (line.cost ?? 0) : 0,
                  retailPrice: line.salePrice ?? 0,
                },
                storeLabel,
                doc.num,
              ),
            );
          }
        } else {
          const count = Math.max(1, Math.min(30, Math.abs(line.qty) || 1));
          for (let i = 0; i < count; i += 1) {
            payloads.push(
              receivedLineToPrintData(
                {
                  modelName: line.productName,
                  trackingType: 'quantity',
                  serialOrImei: line.barcode || line.sku || '',
                  quantity: 1,
                  condition: 'new',
                  purchasePrice: showCost ? (line.cost ?? 0) : 0,
                  retailPrice: line.salePrice ?? 0,
                },
                storeLabel,
                doc.num,
              ),
            );
          }
        }
      }

      await printByTemplateType(kind, payloads);
    } catch {
      // ошибка уже обработана в printEngine
    } finally {
      setPrintingDocId(null);
    }
  };

  return (
    <Stack gap="md">
      <Paper p="md" withBorder radius="md" style={{ borderColor: '#E2E8F0', backgroundColor: '#FFFFFF' }}>
        <Stack gap="sm">
          <Group justify="space-between" align="center" wrap="wrap" gap="xs">
            <Group gap="xs" align="center">
              <FileText size={19} color="#2563EB" />
              <Text fw={700} size="md">
                Журнал складских накладных и проводок
              </Text>
              <Badge variant="light" color="blue" className="tabular-nums">
                {filteredDocs.length}
              </Badge>
            </Group>

            <Button
              size="xs"
              variant="light"
              color="gray"
              leftSection={<RefreshCw size={14} />}
              loading={docsQuery.isFetching}
              onClick={() => void docsQuery.refetch()}
            >
              Обновить
            </Button>
          </Group>

          <Group gap="sm" wrap="wrap" align="center">
            <TextInput
              size="sm"
              style={{ flex: '1 1 260px', minWidth: 0 }}
              placeholder="Поиск по № документа, поставщику, товару или IMEI…"
              leftSection={<Search size={15} />}
              value={search}
              onChange={(e) => setSearch(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  setInstantDocSearch(e.currentTarget.value);
                }
              }}
              rightSection={
                search ? (
                  <ActionIcon
                    size="sm"
                    variant="subtle"
                    color="gray"
                    aria-label="Очистить поиск документов"
                    onClick={() => setSearch('')}
                  >
                    <X size={14} />
                  </ActionIcon>
                ) : undefined
              }
            />

            <Group gap={6} wrap="wrap">
              <Chip
                size="xs"
                checked={typeFilter === 'all'}
                onChange={() => setTypeFilter('all')}
              >
                Все ({docs.length})
              </Chip>
              <Chip
                size="xs"
                color="teal"
                checked={typeFilter === 'in'}
                onChange={() => setTypeFilter('in')}
              >
                Приходы
              </Chip>
              <Chip
                size="xs"
                color="red"
                checked={typeFilter === 'writeoff'}
                onChange={() => setTypeFilter('writeoff')}
              >
                Списания
              </Chip>
              <Chip
                size="xs"
                color="blue"
                checked={typeFilter === 'transfer'}
                onChange={() => setTypeFilter('transfer')}
              >
                Перемещения
              </Chip>
              <Chip
                size="xs"
                color="indigo"
                checked={typeFilter === 'inventory'}
                onChange={() => setTypeFilter('inventory')}
              >
                Инвентаризации
              </Chip>
            </Group>
          </Group>
        </Stack>
      </Paper>

      {docsQuery.isLoading ? (
        <Paper p="md" withBorder radius="md">
          <Stack gap="xs">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} height={46} radius="sm" />
            ))}
          </Stack>
        </Paper>
      ) : filteredDocs.length === 0 ? (
        <Paper p="xl" withBorder radius="md" style={{ backgroundColor: '#FFFFFF', borderColor: '#E2E8F0' }}>
          <Stack align="center" gap="xs">
            <FileText size={28} color="#94A3B8" />
            <Text size="sm" fw={600}>
              Складские документы не найдены
            </Text>
            <Text size="xs" c="dimmed" ta="center">
              Каждая приёмка, корректировка количества, списание и перемещение автоматически сохраняется в этот журнал.
            </Text>
          </Stack>
        </Paper>
      ) : isMobile ? (
        <Stack gap="xs">
          {filteredDocs.slice(0, visibleDocsCount).map((doc) => {
            const typeMeta = DOC_TYPE_META[doc.type] ?? DOC_TYPE_META.in;
            const statusMeta = DOC_STATUS_META[doc.status] ?? DOC_STATUS_META.posted;
            const whSummary =
              doc.type === 'transfer'
                ? `${doc.whFromName || 'Склад'} → ${doc.whToName || 'Склад'}`
                : doc.whToName || doc.whFromName || 'Основной склад';
            return (
              <Paper
                key={doc.id}
                p="sm"
                withBorder
                radius="md"
                onClick={() => setSelectedDoc(doc)}
                style={{ cursor: 'pointer', backgroundColor: '#FFFFFF', borderColor: '#E2E8F0' }}
              >
                <Stack gap={6}>
                  <Group justify="space-between" align="center" wrap="nowrap">
                    <Group gap={6} wrap="wrap">
                      <Badge size="xs" color={typeMeta.color} variant="light">
                        {typeMeta.shortLabel}
                      </Badge>
                      <Text size="sm" fw={700} className="mono-imei">
                        {doc.num}
                      </Text>
                    </Group>
                    <Badge size="xs" color={statusMeta.color} variant="outline">
                      {statusMeta.label}
                    </Badge>
                  </Group>

                  <Text size="xs" c="dimmed">
                    {formatDateTime(doc.postedAt || doc.createdAt)} · {whSummary}
                  </Text>

                  {(doc.supplierName || doc.note || doc.reason) && (
                    <Text size="xs" lineClamp={2}>
                      {[doc.supplierName, doc.reason, doc.note].filter(Boolean).join(' · ')}
                    </Text>
                  )}

                  <Group justify="space-between" align="center" wrap="wrap" gap="xs" mt={2}>
                    <Group gap="xs">
                      <Badge size="xs" color="gray" variant="light" className="tabular-nums">
                        {doc.linesCount} поз. · {doc.totalQty} шт.
                      </Badge>
                      {showCost && doc.totalCost != null && doc.totalCost > 0 && (
                        <Text size="xs" fw={700} className="tabular-nums">
                          {formatMoney(doc.totalCost)}
                        </Text>
                      )}
                    </Group>

                    {doc.type === 'in' && doc.lines.length > 0 && (
                      <Button
                        size="compact-xs"
                        variant="light"
                        color="teal"
                        leftSection={<Printer size={12} />}
                        loading={printingDocId === doc.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handlePrintDocumentTags(doc, 'price_tag');
                        }}
                      >
                        Ценники
                      </Button>
                    )}
                  </Group>
                </Stack>
              </Paper>
            );
          })}
          {filteredDocs.length > visibleDocsCount && (
            <Button
              variant="light"
              color="gray"
              size="xs"
              fullWidth
              onClick={() => setVisibleDocsCount((prev) => prev + 60)}
            >
              Показать ещё ({Math.min(60, filteredDocs.length - visibleDocsCount)} из{' '}
              {filteredDocs.length - visibleDocsCount})
            </Button>
          )}
        </Stack>
      ) : (
        <Paper withBorder radius="md" style={{ backgroundColor: '#FFFFFF', borderColor: '#E2E8F0', overflow: 'hidden' }}>
          <ScrollArea>
            <Table highlightOnHover verticalSpacing="xs" horizontalSpacing="md">
              <Table.Thead style={{ backgroundColor: '#F8FAFC' }}>
                <Table.Tr>
                  <Table.Th>Документ</Table.Th>
                  <Table.Th>Тип и статус</Table.Th>
                  <Table.Th>Склад / Маршрут</Table.Th>
                  <Table.Th>Поставщик / Основание</Table.Th>
                  <Table.Th ta="right">Объём</Table.Th>
                  {showCost && <Table.Th ta="right">Сумма закупа</Table.Th>}
                  <Table.Th ta="right">Действия</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {filteredDocs.slice(0, visibleDocsCount).map((doc) => {
                  const typeMeta = DOC_TYPE_META[doc.type] ?? DOC_TYPE_META.in;
                  const statusMeta = DOC_STATUS_META[doc.status] ?? DOC_STATUS_META.posted;
                  const whSummary =
                    doc.type === 'transfer'
                      ? `${doc.whFromName || '—'} → ${doc.whToName || '—'}`
                      : doc.whToName || doc.whFromName || '—';
                  const firstModels = doc.lines
                    .slice(0, 2)
                    .map((l) => l.productName)
                    .join(', ');
                  return (
                    <Table.Tr
                      key={doc.id}
                      style={{ cursor: 'pointer' }}
                      onClick={() => setSelectedDoc(doc)}
                    >
                      <Table.Td>
                        <Text size="sm" fw={700} className="mono-imei">
                          {doc.num}
                        </Text>
                        <Text size="11px" c="dimmed" className="tabular-nums">
                          {formatDateTime(doc.postedAt || doc.createdAt)}
                        </Text>
                      </Table.Td>

                      <Table.Td>
                        <Group gap={6} wrap="wrap">
                          <Badge
                            size="sm"
                            color={typeMeta.color}
                            variant="light"
                            leftSection={
                              doc.type === 'in' ? (
                                <PackagePlus size={11} />
                              ) : doc.type === 'writeoff' ? (
                                <PackageMinus size={11} />
                              ) : doc.type === 'transfer' ? (
                                <ArrowLeftRight size={11} />
                              ) : (
                                <ClipboardCheck size={11} />
                              )
                            }
                          >
                            {typeMeta.shortLabel}
                          </Badge>
                          <Badge size="xs" color={statusMeta.color} variant="outline">
                            {statusMeta.label}
                          </Badge>
                        </Group>
                      </Table.Td>

                      <Table.Td>
                        <Text size="xs" fw={600}>
                          {whSummary}
                        </Text>
                        <Text size="11px" c="dimmed">
                          {doc.createdByName}
                        </Text>
                      </Table.Td>

                      <Table.Td style={{ maxWidth: 280 }}>
                        <Text size="xs" fw={600} lineClamp={1}>
                          {[doc.supplierName, doc.reason, doc.note].filter(Boolean).join(' · ') || '—'}
                        </Text>
                        {firstModels && (
                          <Text size="11px" c="dimmed" lineClamp={1}>
                            {firstModels}
                            {doc.lines.length > 2 ? ` + ещё ${doc.lines.length - 2}` : ''}
                          </Text>
                        )}
                      </Table.Td>

                      <Table.Td ta="right" className="tabular-nums">
                        <Text size="xs" fw={700}>
                          {doc.totalQty} шт.
                        </Text>
                        <Text size="11px" c="dimmed">
                          {doc.linesCount} поз.
                        </Text>
                      </Table.Td>

                      {showCost && (
                        <Table.Td ta="right" className="tabular-nums">
                          <Text size="sm" fw={700}>
                            {doc.totalCost != null && doc.totalCost > 0
                              ? formatMoney(doc.totalCost)
                              : '—'}
                          </Text>
                        </Table.Td>
                      )}

                      <Table.Td
                        ta="right"
                        onClick={(e) => {
                          e.stopPropagation();
                        }}
                      >
                        <Group gap={6} justify="flex-end" wrap="nowrap">
                          {doc.type === 'in' && doc.lines.length > 0 && (
                            <>
                              <Tooltip label="Напечатать ценники по позициям этой накладной" withArrow>
                                <Button
                                  size="compact-xs"
                                  variant="light"
                                  color="teal"
                                  leftSection={<Printer size={12} />}
                                  loading={printingDocId === doc.id}
                                  data-testid={`doc-print-pricetags-${doc.num}`}
                                  onClick={() => void handlePrintDocumentTags(doc, 'price_tag')}
                                >
                                  Ценники
                                </Button>
                              </Tooltip>
                              <Tooltip label="Напечатать штрих-этикетки по позициям этой накладной" withArrow>
                                <Button
                                  size="compact-xs"
                                  variant="subtle"
                                  color="blue"
                                  leftSection={<Tag size={12} />}
                                  loading={printingDocId === doc.id}
                                  data-testid={`doc-print-labels-${doc.num}`}
                                  onClick={() => void handlePrintDocumentTags(doc, 'label')}
                                >
                                  Этикетки
                                </Button>
                              </Tooltip>
                            </>
                          )}
                          <Tooltip label="Открыть состав документа" withArrow>
                            <ActionIcon
                              variant="subtle"
                              color="blue"
                              size="sm"
                              aria-label="Просмотр накладной"
                              onClick={() => setSelectedDoc(doc)}
                            >
                              <Eye size={15} />
                            </ActionIcon>
                          </Tooltip>
                        </Group>
                      </Table.Td>
                    </Table.Tr>
                  );
                })}
              </Table.Tbody>
            </Table>
          </ScrollArea>
          {filteredDocs.length > visibleDocsCount && (
            <Group justify="center" p="sm" style={{ borderTop: '1px solid #E2E8F0' }}>
              <Button
                variant="light"
                color="blue"
                size="xs"
                onClick={() => setVisibleDocsCount((prev) => prev + 60)}
              >
                Показать ещё ({Math.min(60, filteredDocs.length - visibleDocsCount)} из{' '}
                {filteredDocs.length - visibleDocsCount})
              </Button>
            </Group>
          )}
        </Paper>
      )}

      <Drawer
        opened={Boolean(selectedDoc)}
        onClose={() => setSelectedDoc(null)}
        position="right"
        size={isMobile ? '100%' : 'lg'}
        title={
          <Group gap="xs" align="center">
            <FileText size={18} color="#2563EB" />
            <Text fw={700} size="lg">
              Документ {selectedDoc?.num ?? ''}
            </Text>
          </Group>
        }
      >
        {selectedDoc && (
          <Stack gap="md">
            <Paper p="sm" radius="md" style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}>
              <Stack gap={6}>
                <Group justify="space-between" wrap="wrap" gap="xs">
                  <Badge
                    color={(DOC_TYPE_META[selectedDoc.type] ?? DOC_TYPE_META.in).color}
                    variant="light"
                  >
                    {(DOC_TYPE_META[selectedDoc.type] ?? DOC_TYPE_META.in).label}
                  </Badge>
                  <Badge
                    color={(DOC_STATUS_META[selectedDoc.status] ?? DOC_STATUS_META.posted).color}
                    variant="outline"
                  >
                    {(DOC_STATUS_META[selectedDoc.status] ?? DOC_STATUS_META.posted).label}
                  </Badge>
                </Group>

                <Text size="xs" c="dimmed">
                  Дата: <b>{formatDateTime(selectedDoc.postedAt || selectedDoc.createdAt)}</b> · Автор:{' '}
                  <b>{selectedDoc.createdByName}</b>
                </Text>

                <Text size="xs">
                  Склад:{' '}
                  <b>
                    {selectedDoc.type === 'transfer'
                      ? `${selectedDoc.whFromName || '—'} → ${selectedDoc.whToName || '—'}`
                      : selectedDoc.whToName || selectedDoc.whFromName || '—'}
                  </b>
                </Text>

                {selectedDoc.supplierName && (
                  <Text size="xs">
                    Поставщик: <b>{selectedDoc.supplierName}</b>
                  </Text>
                )}

                {(selectedDoc.reason || selectedDoc.note) && (
                  <Text size="xs">
                    Основание / комментарий:{' '}
                    <b>{[selectedDoc.reason, selectedDoc.note].filter(Boolean).join(' · ')}</b>
                  </Text>
                )}

                {selectedDoc.type === 'in' && selectedDoc.lines.length > 0 && (
                  <Group gap="xs" mt={4} wrap="wrap">
                    <Button
                      size="xs"
                      color="teal"
                      leftSection={<Printer size={14} />}
                      loading={printingDocId === selectedDoc.id}
                      onClick={() => void handlePrintDocumentTags(selectedDoc, 'price_tag')}
                    >
                      Печать ценников по поставке
                    </Button>
                    <Button
                      size="xs"
                      variant="light"
                      color="blue"
                      leftSection={<Tag size={14} />}
                      loading={printingDocId === selectedDoc.id}
                      onClick={() => void handlePrintDocumentTags(selectedDoc, 'label')}
                    >
                      Печать штрих-этикеток
                    </Button>
                  </Group>
                )}
              </Stack>
            </Paper>

            <Text size="sm" fw={700}>
              Позиции документа ({selectedDoc.lines.length})
            </Text>

            <Stack gap="xs">
              {selectedDoc.lines.map((line) => (
                <Paper
                  key={line.id}
                  p="sm"
                  withBorder
                  radius="md"
                  style={{ borderColor: '#E2E8F0', backgroundColor: '#FFFFFF' }}
                >
                  <Stack gap={4}>
                    <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs">
                      <Box style={{ minWidth: 0, flex: 1 }}>
                        <Text size="sm" fw={600}>
                          {line.productName}
                        </Text>
                        {(line.sku || line.barcode) && (
                          <Text size="11px" c="dimmed" className="mono-imei">
                            {[line.sku, line.barcode].filter(Boolean).join(' · ')}
                          </Text>
                        )}
                      </Box>
                      <Badge variant="light" color="blue" className="tabular-nums">
                        {Math.abs(line.qty)} шт.
                      </Badge>
                    </Group>

                    <Group gap="md" wrap="wrap">
                      {showCost && line.cost != null && (
                        <Text size="xs" c="dimmed" className="tabular-nums">
                          Закуп: <b>{formatMoney(line.cost)}</b>
                        </Text>
                      )}
                      {line.salePrice != null && line.salePrice > 0 && (
                        <Text size="xs" c="dimmed" className="tabular-nums">
                          Розница: <b>{formatMoney(line.salePrice)}</b>
                        </Text>
                      )}
                    </Group>

                    {line.codes.length > 0 && (
                      <Group gap={4} wrap="wrap" mt={2}>
                        {line.codes.map((code) => (
                          <Badge
                            key={code}
                            size="xs"
                            variant="outline"
                            color="gray"
                            className="mono-imei"
                          >
                            {code}
                          </Badge>
                        ))}
                      </Group>
                    )}
                  </Stack>
                </Paper>
              ))}
            </Stack>
          </Stack>
        )}
      </Drawer>
    </Stack>
  );
}
