import { useEffect, useMemo, useState } from 'react';
import {
  Badge,
  Box,
  Button,
  Group,
  Modal,
  NumberInput,
  Paper,
  SegmentedControl,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  UnstyledButton,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  Barcode,
  BatteryCharging,
  Check,
  Eye,
  LayoutGrid,
  Printer,
  Sparkles,
  Tag,
} from 'lucide-react';
import { usePrintTemplates } from '../../api/printTemplates';
import { buildDefaultPrintTemplates } from '../../services/printing/presets';
import type { StockRow, StorePoint } from '../../api/types';
import { useResponsive } from '../../hooks/useResponsive';
import {
  isMobilePrintEnvironment,
  openQuickPdfPreviewInPlace,
  printPdfBlobInPlace,
} from '../../utils/directPdfPrint';
import { formatMoney } from '../../utils/format';
import {
  computeA4GridLayout,
  formatPriceTagInputs,
  generatePdfBlob,
  isShowcasePriceTagTemplate,
  openPdfPreview,
  printDocuments,
  resolveAutoPriceTagTemplate,
  type PriceTagStoreConfig,
} from '../../services/printing/printEngine';
import {
  connectQz,
  loadQzSettings,
  resolvePreferredPriceTagFormat,
} from '../../services/printing/qzService';
import {
  PRINT_TEMPLATE_PURPOSE_LABELS,
  type PrintTemplateRecord,
} from '../../services/printing/types';
import { mergeThermalLabelBuffers } from './a4GridImposition';

export type PrintTargetKind = 'price_tag' | 'label' | 'both';

export interface PriceTagPrintModalProps {
  opened: boolean;
  rows: StockRow[];
  currentStore?: StorePoint | null;
  initialPrintKind?: PrintTargetKind;
  zIndex?: number;
  onClose: () => void;
}

const AUTO_SPLIT_TEMPLATE_ID = '__auto_split_by_condition__';

export function PriceTagPrintModal({
  opened,
  rows,
  currentStore = null,
  initialPrintKind = 'price_tag',
  zIndex,
  onClose,
}: PriceTagPrintModalProps) {
  const { isMobile } = useResponsive();
  const templatesQuery = usePrintTemplates();
  const fallbackDefaults = useMemo(() => buildDefaultPrintTemplates(), []);
  const allTemplates = templatesQuery.data && templatesQuery.data.length > 0 ? templatesQuery.data : fallbackDefaults;

  const [printKind, setPrintKind] = useState<PrintTargetKind>(initialPrintKind);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>('');
  const [selectedLabelTemplateId, setSelectedLabelTemplateId] = useState<string>('');
  const [useA4Grid, setUseA4Grid] = useState<boolean>(true);
  const [fillA4Sheet, setFillA4Sheet] = useState<boolean>(false);
  const [promoOldPrice, setPromoOldPrice] = useState<number | string>('');
  const [busyMode, setBusyMode] = useState<'print' | 'preview' | null>(null);

  const qzSettings = useMemo(() => loadQzSettings(), [opened]);
  const preferredFormat = useMemo(
    () => resolvePreferredPriceTagFormat(qzSettings),
    [qzSettings],
  );

  const priceTagTemplates = useMemo(
    () =>
      allTemplates.filter(
        (t) =>
          t.type === 'price_tag' ||
          t.purpose === 'price_new' ||
          t.purpose === 'price_used',
      ),
    [allTemplates],
  );

  const labelTemplates = useMemo(() => {
    const found = allTemplates.filter(
      (t) =>
        (t.type === 'label' || t.purpose === 'imei_label') &&
        t.purpose !== 'price_new' &&
        t.purpose !== 'price_used',
    );
    if (found.length > 0) return found;
    return fallbackDefaults.filter(
      (t) =>
        (t.type === 'label' || t.purpose === 'imei_label') &&
        t.purpose !== 'price_new' &&
        t.purpose !== 'price_used',
    );
  }, [allTemplates, fallbackDefaults]);

  const counts = useMemo(() => {
    let newCount = 0;
    let usedCount = 0;
    for (const r of rows) {
      if (r.conditionKind === 'used') usedCount += 1;
      else newCount += 1;
    }
    return {
      newCount,
      usedCount,
      isMixed: newCount > 0 && usedCount > 0,
      dominantCondition: (usedCount > 0 && newCount === 0 ? 'used' : 'new') as 'new' | 'used',
    };
  }, [rows]);

  const autoNewTemplate = useMemo(
    () =>
      allTemplates.length > 0
        ? resolveAutoPriceTagTemplate('new', allTemplates, qzSettings)
        : null,
    [allTemplates, qzSettings],
  );

  const autoUsedTemplate = useMemo(
    () =>
      allTemplates.length > 0
        ? resolveAutoPriceTagTemplate('used', allTemplates, qzSettings)
        : null,
    [allTemplates, qzSettings],
  );

  useEffect(() => {
    if (!opened) return;
    setPrintKind(initialPrintKind);
  }, [opened, initialPrintKind]);

  // При открытии модалки автоматически выбираем подходящий шаблон ценника и этикетки
  useEffect(() => {
    if (!opened || rows.length === 0 || allTemplates.length === 0) return;
    setPromoOldPrice('');
    setFillA4Sheet(false);

    const defLabel = labelTemplates.find((t) => t.isDefault) ?? labelTemplates[0] ?? null;
    if (defLabel) {
      setSelectedLabelTemplateId(defLabel.id);
    }

    if (counts.isMixed) {
      setSelectedTemplateId(AUTO_SPLIT_TEMPLATE_ID);
      const sampleAuto = autoNewTemplate ?? autoUsedTemplate;
      setUseA4Grid(Boolean(sampleAuto && isShowcasePriceTagTemplate(sampleAuto)));
      return;
    }

    const chosen = resolveAutoPriceTagTemplate(
      counts.dominantCondition,
      allTemplates,
      qzSettings,
    );
    setSelectedTemplateId(chosen.id);
    setUseA4Grid(Boolean(chosen.a4Grid?.enabled && chosen.widthMm < 200 && chosen.heightMm < 280));
  }, [
    opened,
    rows,
    allTemplates,
    labelTemplates,
    counts.isMixed,
    counts.dominantCondition,
    qzSettings,
    autoNewTemplate,
    autoUsedTemplate,
  ]);

  const activeTemplate: PrintTemplateRecord | null = useMemo(() => {
    if (selectedTemplateId === AUTO_SPLIT_TEMPLATE_ID) return null;
    return (
      priceTagTemplates.find((t) => t.id === selectedTemplateId) ??
      priceTagTemplates[0] ??
      null
    );
  }, [selectedTemplateId, priceTagTemplates]);

  const activeLabelTemplate: PrintTemplateRecord | null = useMemo(
    () =>
      labelTemplates.find((t) => t.id === selectedLabelTemplateId) ??
      labelTemplates.find((t) => t.isDefault) ??
      labelTemplates[0] ??
      null,
    [selectedLabelTemplateId, labelTemplates],
  );

  const handlePickTemplate = (tpl: PrintTemplateRecord) => {
    setSelectedTemplateId(tpl.id);
    setUseA4Grid(Boolean(tpl.a4Grid?.enabled && tpl.widthMm < 200 && tpl.heightMm < 280));
  };

  const storeConfig: PriceTagStoreConfig = useMemo(
    () => ({
      storeName: currentStore?.name
        ? currentStore.name.toLowerCase().includes('icase')
          ? currentStore.name
          : `iCase · ${currentStore.name}`
        : 'iCase',
      storeAddress: currentStore?.address || '',
      storePhone: currentStore?.phone || '',
      siteUrl: qzSettings.siteUrl || '',
    }),
    [currentStore, qzSettings.siteUrl],
  );

  const singleRow = rows.length === 1 ? rows[0] : null;
  const parsedPromoOld =
    typeof promoOldPrice === 'number'
      ? promoOldPrice
      : Number(String(promoOldPrice).replace(/\s+/g, '')) || 0;

  const buildInputsForRows = (targetRows: StockRow[]) =>
    targetRows.map((row) =>
      formatPriceTagInputs(
        {
          ...row,
          ...(targetRows.length === 1 && singleRow && parsedPromoOld > singleRow.price
            ? { oldPrice: parsedPromoOld }
            : {}),
        },
        storeConfig,
      ),
    );

  const canToggleA4Grid = activeTemplate
    ? activeTemplate.widthMm < 200 && activeTemplate.heightMm < 280
    : true;

  const gridMetrics = useMemo(() => {
    const refTpl = activeTemplate ?? autoNewTemplate ?? autoUsedTemplate;
    if (!refTpl) return null;
    return computeA4GridLayout(refTpl.widthMm, refTpl.heightMm, refTpl.a4Grid);
  }, [activeTemplate, autoNewTemplate, autoUsedTemplate]);

  const buildPriceTagPdfBuffers = async (): Promise<Uint8Array[]> => {
    const buffers: Uint8Array[] = [];
    if (selectedTemplateId === AUTO_SPLIT_TEMPLATE_ID && counts.isMixed) {
      const newRows = rows.filter((r) => r.conditionKind !== 'used');
      const usedRows = rows.filter((r) => r.conditionKind === 'used');
      if (newRows.length > 0 && autoNewTemplate) {
        const blob = await generatePdfBlob(autoNewTemplate, buildInputsForRows(newRows), {
          forceA4Grid: useA4Grid,
          fillA4Sheet: false,
        });
        buffers.push(new Uint8Array(await blob.arrayBuffer()));
      }
      if (usedRows.length > 0 && autoUsedTemplate) {
        const blob = await generatePdfBlob(autoUsedTemplate, buildInputsForRows(usedRows), {
          forceA4Grid: useA4Grid,
          fillA4Sheet: false,
        });
        buffers.push(new Uint8Array(await blob.arrayBuffer()));
      }
      return buffers;
    }

    if (activeTemplate) {
      const blob = await generatePdfBlob(activeTemplate, buildInputsForRows(rows), {
        forceA4Grid: canToggleA4Grid ? useA4Grid : false,
        fillA4Sheet: rows.length === 1 ? fillA4Sheet : false,
      });
      buffers.push(new Uint8Array(await blob.arrayBuffer()));
    }
    return buffers;
  };

  const handleExecute = async (mode: 'print' | 'preview') => {
    if (rows.length === 0) return;
    setBusyMode(mode);
    try {
      // 1. Только этикетка
      if (printKind === 'label') {
        if (!activeLabelTemplate) return;
        const inputs = buildInputsForRows(rows);
        if (mode === 'preview') {
          await openPdfPreview(activeLabelTemplate, inputs, {
            forceA4Grid: false,
            fillA4Sheet: false,
          });
        } else {
          await printDocuments(activeLabelTemplate, inputs, {
            forceA4Grid: false,
            fillA4Sheet: false,
          });
          onClose();
        }
        return;
      }

      // 2. Только ценник
      if (printKind === 'price_tag') {
        if (selectedTemplateId === AUTO_SPLIT_TEMPLATE_ID && counts.isMixed) {
          const newRows = rows.filter((r) => r.conditionKind !== 'used');
          const usedRows = rows.filter((r) => r.conditionKind === 'used');
          if (newRows.length > 0 && autoNewTemplate) {
            const inputs = buildInputsForRows(newRows);
            if (mode === 'preview') {
              await openPdfPreview(autoNewTemplate, inputs, {
                forceA4Grid: useA4Grid,
                fillA4Sheet: false,
              });
            } else {
              await printDocuments(autoNewTemplate, inputs, {
                forceA4Grid: useA4Grid,
                fillA4Sheet: false,
              });
            }
          }
          if (usedRows.length > 0 && autoUsedTemplate) {
            const inputs = buildInputsForRows(usedRows);
            if (mode === 'preview') {
              await openPdfPreview(autoUsedTemplate, inputs, {
                forceA4Grid: useA4Grid,
                fillA4Sheet: false,
              });
            } else {
              await printDocuments(autoUsedTemplate, inputs, {
                forceA4Grid: useA4Grid,
                fillA4Sheet: false,
              });
            }
          }
          if (mode === 'print') onClose();
          return;
        }

        if (!activeTemplate) return;
        const inputs = buildInputsForRows(rows);
        if (mode === 'preview') {
          await openPdfPreview(activeTemplate, inputs, {
            forceA4Grid: canToggleA4Grid ? useA4Grid : false,
            fillA4Sheet: rows.length === 1 ? fillA4Sheet : false,
          });
        } else {
          await printDocuments(activeTemplate, inputs, {
            forceA4Grid: canToggleA4Grid ? useA4Grid : false,
            fillA4Sheet: rows.length === 1 ? fillA4Sheet : false,
          });
          onClose();
        }
        return;
      }

      // 3. Ценник + Этикетка одновременно
      if (mode === 'print' && qzSettings.enabled) {
        const qzReady = await connectQz();
        if (qzReady) {
          if (selectedTemplateId === AUTO_SPLIT_TEMPLATE_ID && counts.isMixed) {
            const newRows = rows.filter((r) => r.conditionKind !== 'used');
            const usedRows = rows.filter((r) => r.conditionKind === 'used');
            if (newRows.length > 0 && autoNewTemplate) {
              await printDocuments(autoNewTemplate, buildInputsForRows(newRows), {
                forceA4Grid: useA4Grid,
                fillA4Sheet: false,
              });
            }
            if (usedRows.length > 0 && autoUsedTemplate) {
              await printDocuments(autoUsedTemplate, buildInputsForRows(usedRows), {
                forceA4Grid: useA4Grid,
                fillA4Sheet: false,
              });
            }
          } else if (activeTemplate) {
            await printDocuments(activeTemplate, buildInputsForRows(rows), {
              forceA4Grid: canToggleA4Grid ? useA4Grid : false,
              fillA4Sheet: rows.length === 1 ? fillA4Sheet : false,
            });
          }
          if (activeLabelTemplate) {
            await printDocuments(activeLabelTemplate, buildInputsForRows(rows), {
              forceA4Grid: false,
              fillA4Sheet: false,
            });
          }
          onClose();
          return;
        }
      }

      const combinedBuffers: Uint8Array[] = [...(await buildPriceTagPdfBuffers())];
      if (activeLabelTemplate) {
        const labelBlob = await generatePdfBlob(activeLabelTemplate, buildInputsForRows(rows), {
          forceA4Grid: false,
          fillA4Sheet: false,
        });
        combinedBuffers.push(new Uint8Array(await labelBlob.arrayBuffer()));
      }
      if (combinedBuffers.length === 0) return;

      const merged = await mergeThermalLabelBuffers(combinedBuffers);
      const combinedTitle = 'Ценник и этикетка';
      if (mode === 'preview') {
        openQuickPdfPreviewInPlace(merged.pdfBytes, combinedTitle);
      } else {
        await printPdfBlobInPlace(merged.pdfBytes, combinedTitle);
        if (!isMobilePrintEnvironment()) {
          notifications.show({
            color: 'teal',
            title: 'Ценник и этикетка отправлены на печать',
            message: `${combinedTitle} (стр.: ${merged.pageCount})`,
          });
        }
        onClose();
      }
    } catch {
      // уведомление об ошибке уже показано printEngine
    } finally {
      setBusyMode(null);
    }
  };

  const modalTitleText =
    printKind === 'label'
      ? rows.length > 1
        ? `Печать этикеток (${rows.length} шт.)`
        : 'Печать этикетки на товар'
      : printKind === 'both'
        ? rows.length > 1
          ? `Печать ценников и этикеток (${rows.length} шт.)`
          : 'Печать ценника и этикетки'
        : rows.length > 1
          ? `Печать ценников (${rows.length} шт.)`
          : 'Печать ценника на устройство';

  const submitBtnLabel =
    printKind === 'label'
      ? rows.length > 1
        ? `Печатать этикетки (${rows.length})`
        : 'Печатать этикетку'
      : printKind === 'both'
        ? 'Печатать ценник и этикетку'
        : rows.length > 1
          ? `Печатать (${rows.length})`
          : 'Печатать ценник';

  return (
    <Modal
      closeOnClickOutside={false}
      opened={opened}
      onClose={onClose}
      fullScreen={isMobile}
      size="lg"
      centered
      zIndex={zIndex}
      title={
        <Group gap="xs" align="center">
          <Tag size={18} color="#0D9488" />
          <Text fw={700} size="md">
            {modalTitleText}
          </Text>
        </Group>
      }
    >
      <Stack gap="md">
        {/* Краткая сводка товара и статус автоподбора */}
        <Paper
          p="sm"
          radius="md"
          style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}
        >
          {singleRow ? (
            <Group justify="space-between" align="flex-start" wrap="wrap" gap="xs">
              <Box style={{ minWidth: 0, flex: '1 1 220px' }}>
                <Text fw={700} size="sm" lineClamp={2}>
                  {singleRow.model}
                </Text>
                <Group gap={6} mt={4} wrap="wrap">
                  <Badge
                    size="sm"
                    variant="light"
                    color={singleRow.conditionKind === 'used' ? 'orange' : 'lime'}
                  >
                    {singleRow.conditionKind === 'used'
                      ? singleRow.rawCondition || 'Б/У'
                      : 'Новая техника'}
                  </Badge>
                  {singleRow.batteryHealth != null && singleRow.batteryHealth > 0 && (
                    <Badge
                      size="sm"
                      variant="light"
                      color="teal"
                      leftSection={<BatteryCharging size={11} />}
                      className="tabular-nums"
                    >
                      АКБ {Math.round(singleRow.batteryHealth)}%
                    </Badge>
                  )}
                  {(singleRow.imei || singleRow.serialNo || singleRow.sku) && (
                    <Text size="xs" c="dimmed" className="tabular-nums">
                      {singleRow.imei
                        ? `IMEI: ${singleRow.imei}`
                        : singleRow.serialNo
                          ? `S/N: ${singleRow.serialNo}`
                          : singleRow.sku
                            ? `SKU: ${singleRow.sku}`
                            : 'Без артикула'}
                    </Text>
                  )}
                </Group>
              </Box>
              <Box ta="right">
                <Text fw={800} size="lg" className="tabular-nums">
                  {formatMoney(singleRow.price)}
                </Text>
                <Badge size="xs" variant="dot" color="teal">
                  Автоподбор:{' '}
                  {preferredFormat === 'thermal' ? 'Термо 58×40' : 'Витрина 75×120 (А4)'}
                </Badge>
              </Box>
            </Group>
          ) : (
            <Group justify="space-between" align="center" wrap="wrap" gap="xs">
              <Group gap="xs" wrap="wrap">
                <Badge color="indigo" variant="filled" className="tabular-nums">
                  Всего: {rows.length} шт.
                </Badge>
                {counts.newCount > 0 && (
                  <Badge color="teal" variant="light" className="tabular-nums">
                    Новых: {counts.newCount}
                  </Badge>
                )}
                {counts.usedCount > 0 && (
                  <Badge color="orange" variant="light" className="tabular-nums">
                    Б/У: {counts.usedCount}
                  </Badge>
                )}
              </Group>
              <Badge size="xs" variant="dot" color="teal">
                Формат точки:{' '}
                {preferredFormat === 'thermal' ? 'Термо 58×40' : 'Витрина 75×120 (А4)'}
              </Badge>
            </Group>
          )}
        </Paper>

        {/* Выбор типа печатной формы: Ценник / Этикетка / Ценник + этикетка */}
        <Box>
          <Text size="xs" fw={700} tt="uppercase" c="dimmed" mb={6}>
            Что печатаем
          </Text>
          <SegmentedControl
            fullWidth
            size="sm"
            color="teal"
            radius="md"
            data-testid="print-target-kind-segmented"
            value={printKind}
            onChange={(val) => setPrintKind(val as PrintTargetKind)}
            data={[
              { value: 'price_tag', label: 'Ценник' },
              { value: 'label', label: 'Этикетка' },
              { value: 'both', label: 'Ценник + этикетка' },
            ]}
          />
        </Box>

        {/* Секция выбора шаблона ценника */}
        {printKind !== 'label' && (
          <Box>
            <Group justify="space-between" align="center" mb={6}>
              <Group gap={6}>
                <Sparkles size={14} color="#65A30D" />
                <Text size="xs" fw={700} tt="uppercase" c="dimmed">
                  Шаблон ценника (переключение в 1 клик)
                </Text>
              </Group>
            </Group>

            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
              {counts.isMixed && (
                <UnstyledButton
                  onClick={() => setSelectedTemplateId(AUTO_SPLIT_TEMPLATE_ID)}
                  style={{
                    gridColumn: '1 / -1',
                    padding: '10px 12px',
                    borderRadius: 10,
                    border:
                      selectedTemplateId === AUTO_SPLIT_TEMPLATE_ID
                        ? '2px solid #0D9488'
                        : '1px solid #E2E8F0',
                    backgroundColor:
                      selectedTemplateId === AUTO_SPLIT_TEMPLATE_ID ? '#F0FDFA' : '#FFFFFF',
                  }}
                >
                  <Group justify="space-between" wrap="nowrap" gap="xs">
                    <Box style={{ minWidth: 0 }}>
                      <Text size="sm" fw={700}>
                        Автоподбор по состоянию (Новые + Б/У раздельно)
                      </Text>
                      <Text size="xs" c="dimmed">
                        Новые ({counts.newCount} шт.) → «{autoNewTemplate?.name}»; Б/У (
                        {counts.usedCount} шт.) → «{autoUsedTemplate?.name}»
                      </Text>
                    </Box>
                    {selectedTemplateId === AUTO_SPLIT_TEMPLATE_ID && (
                      <Check size={18} color="#0D9488" />
                    )}
                  </Group>
                </UnstyledButton>
              )}

              {priceTagTemplates.map((tpl) => {
                const isSelected = selectedTemplateId === tpl.id;
                const isUsedPurpose = tpl.purpose === 'price_used';
                const isThermal = !isShowcasePriceTagTemplate(tpl);
                const purposeLabel = tpl.purpose
                  ? PRINT_TEMPLATE_PURPOSE_LABELS[tpl.purpose]
                  : 'Ценник';

                return (
                  <UnstyledButton
                    key={tpl.id}
                    data-testid={`price-tag-tpl-card-${tpl.id}`}
                    onClick={() => handlePickTemplate(tpl)}
                    style={{
                      padding: '10px 12px',
                      borderRadius: 10,
                      border: isSelected ? '2px solid #2563EB' : '1px solid #E2E8F0',
                      backgroundColor: isSelected ? '#EFF6FF' : '#FFFFFF',
                      textAlign: 'left',
                    }}
                  >
                    <Stack gap={4}>
                      <Group justify="space-between" align="flex-start" wrap="nowrap" gap={6}>
                        <Text size="xs" fw={700} lineClamp={2} style={{ flex: 1 }}>
                          {tpl.name}
                        </Text>
                        {isSelected && <Check size={16} color="#2563EB" />}
                      </Group>
                      <Group gap={6} wrap="wrap">
                        <Badge
                          size="xs"
                          variant="light"
                          color={isUsedPurpose ? 'orange' : 'lime'}
                        >
                          {purposeLabel}
                        </Badge>
                        <Badge
                          size="xs"
                          variant="outline"
                          color={isThermal ? 'dark' : 'blue'}
                          className="tabular-nums"
                        >
                          {tpl.widthMm}×{tpl.heightMm} мм · {isThermal ? 'Термо Ч/Б' : 'А4-сетка'}
                        </Badge>
                      </Group>
                    </Stack>
                  </UnstyledButton>
                );
              })}
            </SimpleGrid>
          </Box>
        )}

        {/* Секция выбора шаблона этикетки (IMEI / штрихкод) */}
        {printKind !== 'price_tag' && (
          <Box>
            <Group gap={6} mb={6}>
              <Barcode size={14} color="#2563EB" />
              <Text size="xs" fw={700} tt="uppercase" c="dimmed">
                Шаблон этикетки (штрихкод / IMEI)
              </Text>
            </Group>

            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
              {labelTemplates.map((tpl) => {
                const isSelected = activeLabelTemplate?.id === tpl.id;
                const purposeLabel = tpl.purpose
                  ? PRINT_TEMPLATE_PURPOSE_LABELS[tpl.purpose]
                  : 'Этикетка';

                return (
                  <UnstyledButton
                    key={tpl.id}
                    data-testid={`label-tpl-card-${tpl.id}`}
                    onClick={() => setSelectedLabelTemplateId(tpl.id)}
                    style={{
                      padding: '10px 12px',
                      borderRadius: 10,
                      border: isSelected ? '2px solid #0D9488' : '1px solid #E2E8F0',
                      backgroundColor: isSelected ? '#F0FDFA' : '#FFFFFF',
                      textAlign: 'left',
                    }}
                  >
                    <Stack gap={4}>
                      <Group justify="space-between" align="flex-start" wrap="nowrap" gap={6}>
                        <Text size="xs" fw={700} lineClamp={2} style={{ flex: 1 }}>
                          {tpl.name}
                        </Text>
                        {isSelected && <Check size={16} color="#0D9488" />}
                      </Group>
                      <Group gap={6} wrap="wrap">
                        <Badge size="xs" variant="light" color="blue">
                          {purposeLabel}
                        </Badge>
                        <Badge
                          size="xs"
                          variant="outline"
                          color="dark"
                          className="tabular-nums"
                        >
                          {tpl.widthMm}×{tpl.heightMm} мм · Термоэтикетка
                        </Badge>
                      </Group>
                    </Stack>
                  </UnstyledButton>
                );
              })}
            </SimpleGrid>
          </Box>
        )}

        {/* Опции раскладки А4 и акционной старой цены (для ценника) */}
        {printKind !== 'label' && (
          <Paper
            p="sm"
            radius="md"
            style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}
          >
            <Stack gap="xs">
              {canToggleA4Grid && (
                <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                  <Switch
                    size="sm"
                    color="teal"
                    checked={useA4Grid}
                    onChange={(e) => setUseA4Grid(e.currentTarget.checked)}
                    label={
                      <Group gap={6} wrap="nowrap">
                        <LayoutGrid size={14} />
                        <Text size="xs" fw={600}>
                          Разложить ценник сеткой на листе А4
                          {gridMetrics
                            ? ` (${gridMetrics.cols}×${gridMetrics.rows} = до ${gridMetrics.perPage} шт. на листе)`
                            : ''}
                        </Text>
                      </Group>
                    }
                  />

                  {useA4Grid && rows.length === 1 && gridMetrics && gridMetrics.perPage > 1 && (
                    <Switch
                      size="xs"
                      color="blue"
                      checked={fillA4Sheet}
                      onChange={(e) => setFillA4Sheet(e.currentTarget.checked)}
                      label={`Заполнить лист копиями (${gridMetrics.perPage} шт.)`}
                    />
                  )}
                </Group>
              )}

              {singleRow && (
                <NumberInput
                  size="xs"
                  label="Старая зачёркнутая цена для акции (необязательно, ₽)"
                  placeholder="Оставьте пустым, если скидки нет"
                  min={0}
                  step={500}
                  thousandSeparator=" "
                  value={promoOldPrice}
                  onChange={setPromoOldPrice}
                  className="tabular-nums"
                />
              )}
            </Stack>
          </Paper>
        )}

        <Group justify="space-between" wrap="wrap" gap="xs" className="crm-sticky-modal-footer">
          <Button
            variant="default"
            size="sm"
            className="crm-touch-btn"
            leftSection={<Eye size={15} />}
            loading={busyMode === 'preview'}
            disabled={busyMode === 'print'}
            onClick={() => void handleExecute('preview')}
          >
            Предпросмотр PDF
          </Button>

          <Group gap="xs">
            <Button
              variant="subtle"
              color="gray"
              size="sm"
              className="crm-touch-btn"
              onClick={onClose}
            >
              Отмена
            </Button>
            <Button
              color="teal"
              size="sm"
              className="crm-touch-btn"
              data-testid="confirm-print-tag-btn"
              leftSection={<Printer size={16} />}
              loading={busyMode === 'print'}
              disabled={busyMode === 'preview'}
              onClick={() => void handleExecute('print')}
            >
              {submitBtnLabel}
            </Button>
          </Group>
        </Group>
      </Stack>
    </Modal>
  );
}
