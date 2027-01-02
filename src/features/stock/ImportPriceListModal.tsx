import { useEffect, useMemo, useRef, useState } from 'react';
import {
  createOperationId,
  executeIdempotentOperation,
  isDuplicateOperationError,
} from '../../core/api/idempotencyGuard';
import { useModuleConfig } from '../../core/config';
import { dedupeSelectOptions } from '../../core/format';
import { SafeModal, SafeNumberInput, SafeSelect } from '../../core/ui';
import {
  Alert,
  Badge,
  Box,
  Button,
  Checkbox,
  Chip,
  FileInput,
  Group,
  Paper,
  Progress,
  ScrollArea,
  SegmentedControl,
  SimpleGrid,
  Stack,
  Stepper,
  Table,
  Tabs,
  Text,
} from '@mantine/core';
import { Dropzone } from '@mantine/dropzone';
import { notifications } from '@mantine/notifications';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FileSpreadsheet,
  Upload,
} from 'lucide-react';
import { useImportPriceListUpdates } from '../../api/stock';
import type { StaffProfile, StockRow } from '../../api/types';
import { usePermissions } from '../../auth/permissions';
import { useResponsive } from '../../hooks/useResponsive';
import { formatMoney } from '../../utils/format';
import {
  autoDetectColumns,
  parsePriceFile,
  type DetectedPriceColumns,
  type ParsedPriceFileResult,
  type PriceFileEncoding,
} from './priceImportParser';
import {
  matchAndCalculatePriceImport,
  type MarkupType,
  type MatchedPriceImportRow,
  type PriceImportMode,
  type SmartRoundingMode,
} from './priceImportMatcher';

export interface ImportPriceListModalProps {
  opened: boolean;
  onClose: () => void;
  staff: StaffProfile;
  stockRows: StockRow[];
}

const EMPTY_MAPPING: DetectedPriceColumns = {
  sku: null,
  model: null,
  purchasePrice: null,
  retailPrice: null,
  discountPrice: null,
};

export function ImportPriceListModal({
  opened,
  onClose,
  staff,
  stockRows,
}: ImportPriceListModalProps) {
  const { isMobile } = useResponsive();
  const perms = usePermissions(staff);
  const importMutation = useImportPriceListUpdates(staff);

  const [activeStep, setActiveStep] = useState(0);
  const [file, setFile] = useState<File | null>(null);
  const [encoding, setEncoding] = useState<PriceFileEncoding>('UTF-8');
  const [parsing, setParsing] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [parsed, setParsed] = useState<ParsedPriceFileResult | null>(null);

  const [mapping, setMapping] = useState<DetectedPriceColumns>(EMPTY_MAPPING);
  const [mode, setMode] = useState<PriceImportMode>('retail_from_file');
  const [preferDiscountPrice, setPreferDiscountPrice] = useState(true);
  const [markupType, setMarkupType] = useState<MarkupType>('percent');
  const [markupValue, setMarkupValue] = useState<number>(15);
  const [rounding, setRounding] = useState<SmartRoundingMode>('round_90');

  const [previewTab, setPreviewTab] = useState<'changed' | 'all' | 'unmatched'>('changed');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [confirmDangerousPriceDrop, setConfirmDangerousPriceDrop] = useState<boolean>(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const importOperationIdRef = useRef<string>(createOperationId());

  // Сброс состояния при закрытии модалки
  useEffect(() => {
    if (!opened) {
      setActiveStep(0);
      setFile(null);
      setEncoding('UTF-8');
      setParsing(false);
      setParseError(null);
      setParsed(null);
      setMapping(EMPTY_MAPPING);
      setPreviewTab('changed');
      setSelectedIds(new Set());
      setConfirmDangerousPriceDrop(false);
      setProgress(null);
      importOperationIdRef.current = createOperationId();
    }
  }, [opened]);

  // Мгновенный перепарсинг файла при смене file или encoding (UTF-8 <-> Windows-1251)
  useEffect(() => {
    if (!file) {
      setParsed(null);
      setParseError(null);
      return;
    }

    let cancelled = false;
    setParsing(true);
    setParseError(null);

    parsePriceFile(file, encoding)
      .then((res) => {
        if (cancelled) return;
        setParsed(res);
        if (res.detectedEncoding && res.detectedEncoding !== encoding) {
          setEncoding(res.detectedEncoding);
        }
        if (res.headers.length === 0 || res.rows.length === 0) {
          setParseError('Файл не содержит распознанных заголовков или строк с данными.');
        } else {
          setMapping(autoDetectColumns(res.headers));
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setParsed(null);
        setParseError(err instanceof Error ? err.message : 'Ошибка чтения файла прайса');
      })
      .finally(() => {
        if (!cancelled) setParsing(false);
      });

    return () => {
      cancelled = true;
    };
  }, [file, encoding]);

  const headerOptions = useMemo(
    () =>
      dedupeSelectOptions(
        (parsed?.headers ?? []).map((h) => ({
          value: String(h ?? '').trim(),
          label: String(h ?? '').trim(),
        })),
      ),
    [parsed?.headers],
  );

  const { sectionConfig: stockCfg } = useModuleConfig('stock');

  // Расчёт сопоставления и диффа цен
  const matchResult = useMemo(() => {
    if (!parsed || parsed.rows.length === 0) {
      return { matched: [], unmatched: [], changedCount: 0, dangerousCount: 0 };
    }
    return matchAndCalculatePriceImport(parsed.rows, mapping, stockRows, {
      mode,
      preferDiscountPrice,
      markupType,
      markupValue,
      rounding,
      maxPriceDropPercent: stockCfg.logic.maxPriceDropPercent,
    });
  }, [
    parsed,
    mapping,
    stockRows,
    mode,
    preferDiscountPrice,
    markupType,
    markupValue,
    rounding,
    stockCfg.logic.maxPriceDropPercent,
  ]);

  // По умолчанию выбираем ТОЛЬКО безопасные изменённые строки (без падения > 40% и без цены 0 ₽)
  useEffect(() => {
    const next = new Set<string>();
    for (const row of matchResult.matched) {
      if (row.selected) {
        next.add(row.product.productId);
      }
    }
    setSelectedIds(next);
    setConfirmDangerousPriceDrop(false);
  }, [matchResult.matched]);

  const visibleMatchedRows = useMemo(() => {
    if (previewTab === 'changed') {
      return matchResult.matched.filter((m) => m.hasChanged);
    }
    return matchResult.matched;
  }, [matchResult.matched, previewTab]);

  const selectedEntries = useMemo(
    () => matchResult.matched.filter((m) => selectedIds.has(m.product.productId)),
    [matchResult.matched, selectedIds],
  );

  const selectedDangerousEntries = useMemo(
    () => selectedEntries.filter((m) => m.isDangerousPriceDrop),
    [selectedEntries],
  );

  const isBlockedByDangerousDrop =
    selectedDangerousEntries.length > 0 && !confirmDangerousPriceDrop;

  const toggleRowSelection = (productId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(productId)) {
        next.delete(productId);
      } else {
        next.add(productId);
      }
      return next;
    });
  };

  const toggleAllVisible = () => {
    const selectableRows = confirmDangerousPriceDrop
      ? visibleMatchedRows
      : visibleMatchedRows.filter((r) => !r.isDangerousPriceDrop);
    const allSelected =
      selectableRows.length > 0 &&
      selectableRows.every((r) => selectedIds.has(r.product.productId));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allSelected) {
        for (const r of visibleMatchedRows) next.delete(r.product.productId);
      } else {
        for (const r of selectableRows) next.add(r.product.productId);
      }
      return next;
    });
  };

  const canProceedToStep2 = Boolean(
    file && parsed && parsed.headers.length > 0 && parsed.rows.length > 0 && !parsing,
  );
  const canProceedToStep3 = Boolean(
    canProceedToStep2 &&
      (mapping.sku || mapping.model) &&
      (mode === 'cost_only'
        ? Boolean(mapping.purchasePrice)
        : mode === 'cost_plus_markup'
          ? Boolean(mapping.purchasePrice)
          : Boolean(mapping.retailPrice || mapping.discountPrice)),
  );

  const handleApply = async () => {
    if (selectedEntries.length === 0 || isBlockedByDangerousDrop) return;
    setProgress({ done: 0, total: selectedEntries.length });

    try {
      const updates = selectedEntries.map((entry: MatchedPriceImportRow) => ({
        productId: entry.product.productId,
        unitIds: entry.product.unitIds,
        newRetailPrice: mode === 'cost_only' ? undefined : entry.newRetailPrice,
        newPurchasePrice:
          entry.newPurchasePrice != null && entry.newPurchasePrice !== entry.oldPurchasePrice
            ? entry.newPurchasePrice
            : undefined,
      }));

      const res = await executeIdempotentOperation(
        importOperationIdRef.current,
        () =>
          importMutation.mutateAsync({
            entries: updates,
            onProgress: (done, total) => setProgress({ done, total }),
          }),
        { kind: 'price_list_import' },
      );
      importOperationIdRef.current = createOperationId();

      notifications.show({
        color: 'teal',
        title: 'Прайс-лист применён',
        message: `Обновлено позиций: ${res.updatedProductsCount}. Синхронизация цен с сайтом запущена в фоне.`,
      });
      onClose();
    } catch (err) {
      if (isDuplicateOperationError(err)) {
        onClose();
        return;
      }
      notifications.show({
        color: 'red',
        title: 'Ошибка обновления цен',
        message: err instanceof Error ? err.message : 'Не удалось применить прайс-лист',
      });
    } finally {
      setProgress(null);
    }
  };

  const isCsvOrTxt = Boolean(file && !file.name.toLowerCase().endsWith('.xlsx'));
  const previewRows = (parsed?.rows ?? []).slice(0, 3);
  const previewHeaders = (parsed?.headers ?? []).slice(0, 6);

  if (!perms.canViewCostPrice) {
    return null;
  }

  return (
    <SafeModal
      closeOnClickOutside={false}
      opened={opened}
      onClose={importMutation.isPending ? () => {} : onClose}
      size="xl"
      fullScreen={isMobile}
      radius="md"
      title={
        <Group gap="xs">
          <FileSpreadsheet size={20} color="#0D9488" />
          <Text fw={700} size="md">
            Импорт прайса поставщика
          </Text>
        </Group>
      }
      styles={{
        body: { paddingBottom: 0 },
      }}
    >
      <Stack gap="md">
        <Stepper
          active={activeStep}
          onStepClick={(step) => {
            if (step === 0) setActiveStep(0);
            if (step === 1 && canProceedToStep2) setActiveStep(1);
            if (step === 2 && canProceedToStep3) setActiveStep(2);
          }}
          size={isMobile ? 'xs' : 'sm'}
          color="teal"
        >
          <Stepper.Step label="Файл" description={isMobile ? undefined : 'Загрузка и кодировка'} />
          <Stepper.Step label="Колонки" description={isMobile ? undefined : 'Маппинг и наценка'} />
          <Stepper.Step label="Превью" description={isMobile ? undefined : 'Было → Стало'} />
        </Stepper>

        {/* ================================================================= */}
        {/* ШАГ 1: ЗАГРУЗКА ФАЙЛА И КОДИРОВКА                                 */}
        {/* ================================================================= */}
        {activeStep === 0 && (
          <Stack gap="md">
            <Dropzone
              onDrop={(files) => {
                if (files[0]) setFile(files[0]);
              }}
              maxFiles={1}
              multiple={false}
              accept={{
                'text/csv': ['.csv'],
                'text/plain': ['.txt', '.csv'],
                'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'],
              }}
              styles={{
                root: {
                  backgroundColor: '#F8FAFC',
                  borderColor: '#CBD5E1',
                  borderRadius: 10,
                },
              }}
            >
              <Group justify="center" gap="md" mih={96} style={{ pointerEvents: 'none' }}>
                <Upload size={28} color="#0D9488" />
                <Box>
                  <Text size="sm" fw={600}>
                    Перетащите прайс-лист (.csv, .txt, .xlsx) или нажмите для выбора
                  </Text>
                  <Text size="xs" c="dimmed" mt={2}>
                    Импорт только обновляет цены у уже существующих товаров в CRM и не создаёт дубликатов
                  </Text>
                </Box>
              </Group>
            </Dropzone>

            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm" style={{ alignItems: 'end' }}>
              <FileInput
                label="Выбранный файл прайса"
                placeholder="Выберите .csv, .txt или .xlsx"
                accept=".csv,.txt,.xlsx"
                value={file}
                onChange={setFile}
                clearable
                size={isMobile ? 'md' : 'sm'}
                leftSection={<FileSpreadsheet size={16} />}
              />

              <Box>
                <Text size="xs" fw={600} mb={4}>
                  Кодировка файла {file && !isCsvOrTxt ? '(для XLSX определяется автоматически)' : ''}
                </Text>
                <SegmentedControl
                  fullWidth
                  size={isMobile ? 'md' : 'sm'}
                  disabled={Boolean(file && !isCsvOrTxt)}
                  value={encoding}
                  onChange={(v) => setEncoding(v as PriceFileEncoding)}
                  data={[
                    { value: 'UTF-8', label: 'UTF-8' },
                    { value: 'windows-1251', label: 'Windows-1251 (1С / Excel)' },
                  ]}
                />
              </Box>
            </SimpleGrid>

            {parseError && (
              <Alert color="red" variant="light" icon={<AlertCircle size={16} />}>
                {parseError}
              </Alert>
            )}

            {parsed && parsed.rows.length > 0 && (
              <Paper withBorder radius="md" p="sm" style={{ borderColor: '#E2E8F0', backgroundColor: '#FFFFFF' }}>
                <Group justify="space-between" mb="xs" wrap="wrap" gap="xs">
                  <Text size="xs" fw={700} c="dimmed">
                    ПРЕВЬЮ ПЕРВЫХ 3 СТРОК (ВСЕГО СТРОК: {parsed.rows.length}, КОЛОНОК: {parsed.headers.length})
                  </Text>
                  <Badge size="xs" variant="light" color="teal">
                    {parsed.fileType.toUpperCase()}
                    {parsed.detectedEncoding ? ` · ${parsed.detectedEncoding}` : ''}
                    {parsed.detectedDelimiter
                      ? ` · разделитель «${parsed.detectedDelimiter === '\t' ? 'TAB' : parsed.detectedDelimiter}»`
                      : ''}
                  </Badge>
                </Group>
                <ScrollArea type="auto">
                  <Table striped highlightOnHover withTableBorder withColumnBorders fz="xs">
                    <Table.Thead>
                      <Table.Tr>
                        {previewHeaders.map((h) => (
                          <Table.Th key={h} style={{ whiteSpace: 'nowrap' }}>
                            {h}
                          </Table.Th>
                        ))}
                      </Table.Tr>
                    </Table.Thead>
                    <Table.Tbody>
                      {previewRows.map((row, idx) => (
                        <Table.Tr key={idx}>
                          {previewHeaders.map((h) => (
                            <Table.Td
                              key={h}
                              style={{
                                maxWidth: 220,
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {row[h] || '—'}
                            </Table.Td>
                          ))}
                        </Table.Tr>
                      ))}
                    </Table.Tbody>
                  </Table>
                </ScrollArea>
                {isCsvOrTxt && (
                  <Text size="xs" c="dimmed" mt="xs">
                    Кодировка UTF-8 и Windows-1251 (1С / Excel) распознаётся автоматически; при необходимости можно переключить вручную выше.
                  </Text>
                )}
              </Paper>
            )}
          </Stack>
        )}

        {/* ================================================================= */}
        {/* ШАГ 2: СОПОСТАВЛЕНИЕ КОЛОНОК И РЕЖИМ РАСЧЁТА ЦЕН                  */}
        {/* ================================================================= */}
        {activeStep === 1 && (
          <Stack gap="md">
            <Paper withBorder radius="md" p="md" style={{ borderColor: '#E2E8F0', backgroundColor: '#FFFFFF' }}>
              <Text size="sm" fw={700} mb="xs">
                1. Колонки из прайс-листа
              </Text>
              <SimpleGrid cols={{ base: 1, sm: 2, md: 3 }} spacing="sm">
                <SafeSelect
                  label="SKU / Артикул (точный поиск)"
                  placeholder="Не выбрано"
                  clearable
                  searchable
                  size={isMobile ? 'md' : 'sm'}
                  data={headerOptions}
                  value={mapping.sku}
                  onChange={(v) => setMapping((prev) => ({ ...prev, sku: v }))}
                />
                <SafeSelect
                  label="Модель / Наименование (нечёткий поиск)"
                  placeholder="Не выбрано"
                  clearable
                  searchable
                  size={isMobile ? 'md' : 'sm'}
                  data={headerOptions}
                  value={mapping.model}
                  onChange={(v) => setMapping((prev) => ({ ...prev, model: v }))}
                />
                <SafeSelect
                  label="Цена закупки / Опт"
                  placeholder="Не выбрано"
                  clearable
                  searchable
                  size={isMobile ? 'md' : 'sm'}
                  data={headerOptions}
                  value={mapping.purchasePrice}
                  onChange={(v) => setMapping((prev) => ({ ...prev, purchasePrice: v }))}
                />
                <SafeSelect
                  label="Розничная цена / РРЦ"
                  placeholder="Не выбрано"
                  clearable
                  searchable
                  size={isMobile ? 'md' : 'sm'}
                  data={headerOptions}
                  value={mapping.retailPrice}
                  onChange={(v) => setMapping((prev) => ({ ...prev, retailPrice: v }))}
                />
                <SafeSelect
                  label="Цена со скидкой / Акция"
                  placeholder="Не выбрано"
                  clearable
                  searchable
                  size={isMobile ? 'md' : 'sm'}
                  data={headerOptions}
                  value={mapping.discountPrice}
                  onChange={(v) => setMapping((prev) => ({ ...prev, discountPrice: v }))}
                />
              </SimpleGrid>
            </Paper>

            <Paper withBorder radius="md" p="md" style={{ borderColor: '#E2E8F0', backgroundColor: '#FFFFFF' }}>
              <Text size="sm" fw={700} mb="xs">
                2. Режим обновления цен
              </Text>
              <Stack gap="sm">
                <SegmentedControl
                  fullWidth
                  orientation={isMobile ? 'vertical' : 'horizontal'}
                  size={isMobile ? 'md' : 'sm'}
                  value={mode}
                  onChange={(v) => setMode(v as PriceImportMode)}
                  data={[
                    { value: 'retail_from_file', label: 'Обновить розничную цену из файла' },
                    { value: 'cost_plus_markup', label: 'Закупка + розница по наценке' },
                    { value: 'cost_only', label: 'Только цену закупки' },
                  ]}
                />

                {mode === 'retail_from_file' && (
                  <Checkbox
                    checked={preferDiscountPrice}
                    onChange={(e) => setPreferDiscountPrice(e.currentTarget.checked)}
                    label="Брать цену со скидкой, если заполнена"
                  />
                )}

                {mode === 'cost_plus_markup' && (
                  <Stack gap="sm">
                    <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm" style={{ alignItems: 'end' }}>
                      <Box>
                        <Text size="xs" fw={600} mb={4}>
                          Тип наценки к закупке
                        </Text>
                        <SegmentedControl
                          fullWidth
                          size={isMobile ? 'md' : 'sm'}
                          value={markupType}
                          onChange={(v) => setMarkupType(v as MarkupType)}
                          data={[
                            { value: 'percent', label: 'Наценка в %' },
                            { value: 'fixed', label: 'Фикс. сумма (+₽)' },
                          ]}
                        />
                      </Box>
                      <SafeNumberInput
                        label={markupType === 'percent' ? 'Наценка (%)' : 'Наценка (₽)'}
                        size={isMobile ? 'md' : 'sm'}
                        min={0}
                        step={markupType === 'percent' ? 1 : 500}
                        suffix={markupType === 'percent' ? ' %' : ' ₽'}
                        value={markupValue}
                        onChange={(num) => setMarkupValue(num)}
                      />
                    </SimpleGrid>

                    <Box>
                      <Text size="xs" fw={600} mb={6}>
                        Умное округление розничной цены
                      </Text>
                      <Chip.Group
                        value={rounding}
                        onChange={(v) => setRounding((Array.isArray(v) ? v[0] : v) as SmartRoundingMode)}
                      >
                        <Group gap="xs" wrap="wrap">
                          <Chip value="none" size="xs" variant="light">
                            Без округления
                          </Chip>
                          <Chip value="round_100" size="xs" variant="light">
                            До 100 ₽
                          </Chip>
                          <Chip value="round_90" size="xs" variant="light">
                            До 90 ₽ (напр. 84 990)
                          </Chip>
                          <Chip value="round_990" size="xs" variant="light">
                            До 990 ₽
                          </Chip>
                        </Group>
                      </Chip.Group>
                    </Box>
                  </Stack>
                )}
              </Stack>
            </Paper>

            {!canProceedToStep3 && (
              <Alert color="yellow" variant="light" icon={<AlertCircle size={16} />}>
                Выберите хотя бы колонку «SKU» или «Модель», а также соответствующую колонку с ценой для выбранного режима.
              </Alert>
            )}
          </Stack>
        )}

        {/* ================================================================= */}
        {/* ШАГ 3: ПРЕДПРОСМОТР «БЫЛО → СТАЛО» И ПАКЕТНОЕ ПРИМЕНЕНИЕ          */}
        {/* ================================================================= */}
        {activeStep === 2 && (
          <Stack gap="sm">
            {matchResult.dangerousCount > 0 && (
              <Alert
                color="orange"
                variant="light"
                icon={<AlertTriangle size={16} />}
                title={`Защита от опечатки в прайсе: обнаружено подозрительных цен (${matchResult.dangerousCount} поз.)`}
                data-testid="dangerous-price-drop-alert"
              >
                <Stack gap={6}>
                  <Text size="xs">
                    У {matchResult.dangerousCount} поз. новая розничная цена упала более чем на 40%
                    или равна 0 ₽. Чтобы исключить случайную продажу в убыток, галочки с этих строк
                    сняты автоматически.
                  </Text>
                  <Checkbox
                    size="xs"
                    checked={confirmDangerousPriceDrop}
                    onChange={(e) => setConfirmDangerousPriceDrop(e.currentTarget.checked)}
                    data-testid="confirm-dangerous-price-drop-checkbox"
                    label="Подтверждаю перезапись выбранных позиций со снижением цены > 40% или ценой 0 ₽"
                  />
                </Stack>
              </Alert>
            )}

            <Tabs
              value={previewTab}
              onChange={(v) => setPreviewTab((v as 'changed' | 'all' | 'unmatched') || 'changed')}
              variant="outline"
            >
              <Tabs.List>
                <Tabs.Tab value="changed">
                  Изменилась цена ({matchResult.changedCount})
                </Tabs.Tab>
                <Tabs.Tab value="all">
                  Все найденные ({matchResult.matched.length})
                </Tabs.Tab>
                <Tabs.Tab value="unmatched">
                  Не найдено в CRM ({matchResult.unmatched.length})
                </Tabs.Tab>
              </Tabs.List>
            </Tabs>

            {previewTab !== 'unmatched' ? (
              <Paper withBorder radius="md" style={{ borderColor: '#E2E8F0', overflow: 'hidden' }}>
                <ScrollArea h={isMobile ? 360 : 380} type="auto">
                  <Table striped highlightOnHover fz="xs" verticalSpacing="xs">
                    <Table.Thead style={{ position: 'sticky', top: 0, backgroundColor: '#F8FAFC', zIndex: 1 }}>
                      <Table.Tr>
                        <Table.Th w={36}>
                          <Checkbox
                            aria-label="Выбрать все видимые"
                            checked={
                              visibleMatchedRows.length > 0 &&
                              visibleMatchedRows.every((r) => selectedIds.has(r.product.productId))
                            }
                            indeterminate={
                              visibleMatchedRows.some((r) => selectedIds.has(r.product.productId)) &&
                              !visibleMatchedRows.every((r) => selectedIds.has(r.product.productId))
                            }
                            onChange={toggleAllVisible}
                          />
                        </Table.Th>
                        <Table.Th>Товар в CRM</Table.Th>
                        <Table.Th>Строка из прайса</Table.Th>
                        <Table.Th>Закупка (Было → Стало)</Table.Th>
                        <Table.Th>Розница (Было → Стало)</Table.Th>
                        <Table.Th>Разница</Table.Th>
                      </Table.Tr>
                    </Table.Thead>
                    <Table.Tbody>
                      {visibleMatchedRows.length === 0 ? (
                        <Table.Tr>
                          <Table.Td colSpan={6}>
                            <Text ta="center" c="dimmed" py="lg" size="sm">
                              {previewTab === 'changed'
                                ? 'Нет позиций с изменившейся ценой по выбранным правилам.'
                                : 'Совпадений с товарами в CRM не найдено.'}
                            </Text>
                          </Table.Td>
                        </Table.Tr>
                      ) : (
                        visibleMatchedRows.map((row) => {
                          const isChecked = selectedIds.has(row.product.productId);
                          const deltaToShow =
                            mode === 'cost_only' ? (row.purchaseDelta ?? 0) : row.retailDelta;
                          const deltaColor = row.isDangerousPriceDrop
                            ? 'orange'
                            : deltaToShow > 0
                              ? 'red'
                              : deltaToShow < 0
                                ? 'teal'
                                : 'gray';
                          const deltaSign = deltaToShow > 0 ? '+' : '';

                          return (
                            <Table.Tr
                              key={row.product.productId}
                              style={
                                row.isDangerousPriceDrop
                                  ? { backgroundColor: '#FFFBEB' }
                                  : undefined
                              }
                            >
                              <Table.Td>
                                <Checkbox
                                  checked={isChecked}
                                  onChange={() => toggleRowSelection(row.product.productId)}
                                />
                              </Table.Td>
                              <Table.Td>
                                <Text size="xs" fw={600} lineClamp={2}>
                                  {row.product.model}
                                </Text>
                                <Group gap={4} mt={2}>
                                  {row.product.sku && (
                                    <Badge size="xs" variant="light" color="gray">
                                      {row.product.sku}
                                    </Badge>
                                  )}
                                  <Badge
                                    size="xs"
                                    variant="light"
                                    color={row.matchType === 'sku' ? 'teal' : 'blue'}
                                  >
                                    {row.matchType === 'sku' ? 'SKU' : 'Модель'}
                                  </Badge>
                                </Group>
                              </Table.Td>
                              <Table.Td>
                                <Text size="xs" c="dimmed" lineClamp={2}>
                                  {row.sourceModel || row.sourceSku || '—'}
                                </Text>
                              </Table.Td>
                              <Table.Td style={{ whiteSpace: 'nowrap' }} className="tabular-nums">
                                <Group gap={4} wrap="nowrap">
                                  <Text size="xs" c="dimmed">
                                    {row.oldPurchasePrice != null
                                      ? formatMoney(row.oldPurchasePrice)
                                      : '—'}
                                  </Text>
                                  <ArrowRight size={12} color="#94A3B8" />
                                  <Text size="xs" fw={600}>
                                    {row.newPurchasePrice != null
                                      ? formatMoney(row.newPurchasePrice)
                                      : '—'}
                                  </Text>
                                </Group>
                              </Table.Td>
                              <Table.Td style={{ whiteSpace: 'nowrap' }} className="tabular-nums">
                                <Group gap={4} wrap="nowrap">
                                  <Text size="xs" c="dimmed">
                                    {formatMoney(row.oldRetailPrice)}
                                  </Text>
                                  <ArrowRight size={12} color="#94A3B8" />
                                  <Text
                                    size="xs"
                                    fw={700}
                                    c={row.isDangerousPriceDrop ? 'red.7' : undefined}
                                  >
                                    {formatMoney(row.newRetailPrice)}
                                  </Text>
                                </Group>
                                <Group gap={4} mt={2} wrap="wrap">
                                  {row.usedDiscountPrice && (
                                    <Badge size="xs" variant="light" color="violet">
                                      Акция
                                    </Badge>
                                  )}
                                  {row.isDangerousPriceDrop && (
                                    <Badge
                                      size="xs"
                                      variant="filled"
                                      color="orange"
                                      data-testid="dangerous-drop-row-badge"
                                    >
                                      {row.dangerousDropReason === 'zero_price'
                                        ? 'Цена 0 ₽ — проверьте'
                                        : `Падение −${Math.round(row.dangerousDropPercent)}% (>40%)`}
                                    </Badge>
                                  )}
                                </Group>
                              </Table.Td>
                              <Table.Td style={{ whiteSpace: 'nowrap' }}>
                                <Badge
                                  size="sm"
                                  variant="light"
                                  color={deltaColor}
                                  className="tabular-nums"
                                >
                                  {Math.abs(deltaToShow) < 0.01 && !row.isDangerousPriceDrop
                                    ? 'Без изм.'
                                    : `${deltaSign}${formatMoney(deltaToShow)}`}
                                </Badge>
                              </Table.Td>
                            </Table.Tr>
                          );
                        })
                      )}
                    </Table.Tbody>
                  </Table>
                </ScrollArea>
              </Paper>
            ) : (
              <Paper withBorder radius="md" style={{ borderColor: '#E2E8F0', overflow: 'hidden' }}>
                <ScrollArea h={isMobile ? 360 : 380} type="auto">
                  <Table striped fz="xs" verticalSpacing="xs">
                    <Table.Thead style={{ position: 'sticky', top: 0, backgroundColor: '#F8FAFC', zIndex: 1 }}>
                      <Table.Tr>
                        <Table.Th w={50}>#</Table.Th>
                        <Table.Th>SKU в прайсе</Table.Th>
                        <Table.Th>Модель в прайсе</Table.Th>
                        <Table.Th>Закупка</Table.Th>
                        <Table.Th>Розница</Table.Th>
                      </Table.Tr>
                    </Table.Thead>
                    <Table.Tbody>
                      {matchResult.unmatched.length === 0 ? (
                        <Table.Tr>
                          <Table.Td colSpan={5}>
                            <Text ta="center" c="dimmed" py="lg" size="sm">
                              Все строки прайса успешно сопоставлены с товарами в CRM.
                            </Text>
                          </Table.Td>
                        </Table.Tr>
                      ) : (
                        matchResult.unmatched.map((u) => (
                          <Table.Tr key={`${u.rowIndex}-${u.sourceSku}-${u.sourceModel}`}>
                            <Table.Td>{u.rowIndex}</Table.Td>
                            <Table.Td>{u.sourceSku || '—'}</Table.Td>
                            <Table.Td>{u.sourceModel || '—'}</Table.Td>
                            <Table.Td className="tabular-nums">
                              {u.parsedPurchasePrice != null
                                ? formatMoney(u.parsedPurchasePrice)
                                : '—'}
                            </Table.Td>
                            <Table.Td className="tabular-nums">
                              {u.parsedRetailPrice != null
                                ? formatMoney(u.parsedRetailPrice)
                                : '—'}
                            </Table.Td>
                          </Table.Tr>
                        ))
                      )}
                    </Table.Tbody>
                  </Table>
                </ScrollArea>
              </Paper>
            )}

            {progress && (
              <Box>
                <Group justify="space-between" mb={4}>
                  <Text size="xs" fw={600}>
                    Обновляем цены в CRM…
                  </Text>
                  <Text size="xs" c="dimmed" className="tabular-nums">
                    {progress.done} / {progress.total}
                  </Text>
                </Group>
                <Progress
                  value={progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0}
                  color="teal"
                  animated
                />
              </Box>
            )}
          </Stack>
        )}

        {/* Липкий футер модалки */}
        <Box className="crm-modal-sticky-footer">
          <Group justify="space-between" wrap="wrap" gap="xs">
            <Button
              variant="default"
              size={isMobile ? 'md' : 'sm'}
              disabled={importMutation.isPending}
              onClick={() => {
                if (activeStep === 0) onClose();
                else setActiveStep((s) => Math.max(0, s - 1));
              }}
            >
              {activeStep === 0 ? 'Отмена' : 'Назад'}
            </Button>

            {activeStep < 2 ? (
              <Button
                color="teal"
                size={isMobile ? 'md' : 'sm'}
                disabled={activeStep === 0 ? !canProceedToStep2 : !canProceedToStep3}
                onClick={() => setActiveStep((s) => s + 1)}
              >
                Далее
              </Button>
            ) : (
              <Button
                color="teal"
                size={isMobile ? 'md' : 'sm'}
                leftSection={<CheckCircle2 size={16} />}
                loading={importMutation.isPending}
                disabled={selectedEntries.length === 0 || isBlockedByDangerousDrop}
                onClick={() => void handleApply()}
              >
                Обновить цены ({selectedEntries.length})
              </Button>
            )}
          </Group>
        </Box>
      </Stack>
    </SafeModal>
  );
}
