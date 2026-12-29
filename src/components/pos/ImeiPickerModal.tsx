import { buildLayoutVariants } from '../../utils/keyboardLayout';
import { normalizeScannerCode } from '../../utils/scannerNormalizer';
import { useCallback, useMemo, useState } from 'react';
import { notifications } from '@mantine/notifications';
import {
  areSerialOrImeiCodesEquivalent,
  classifyScannedCode,
  isEsimEidBarcode,
} from '../../utils/barcodeClassifier';
import { useBarcodeScanner } from '../../hooks/useBarcodeScanner';
import { playScanError, playScanSuccess } from '../../utils/scannerAudio';
import {
  Badge,
  Box,
  Button,
  Group,
  Modal,
  Paper,
  ScrollArea,
  Stack,
  Text,
  TextInput,
} from '@mantine/core';
import { useResponsive } from '../../hooks/useResponsive';
import { BatteryCharging, Check, PackagePlus, Search, Smartphone } from 'lucide-react';
import type { CatalogItem, ProductUnit } from '../../api/types';
import { formatMoney } from '../../utils/format';

interface ImeiPickerModalProps {
  item: CatalogItem | null;
  selectedUnitIds: Set<string>;
  onSelectUnit: (item: CatalogItem, unit: ProductUnit) => void;
  onRequestQuickReceive?: (item: CatalogItem, prefilledCode?: string) => void;
  onClose: () => void;
}

export function ImeiPickerModal({
  item,
  selectedUnitIds,
  onSelectUnit,
  onRequestQuickReceive,
  onClose,
}: ImeiPickerModalProps) {
  const { isMobile } = useResponsive();
  const isTouchDevice =
    isMobile ||
    (typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: coarse)').matches);
  const [filterQuery, setFilterQuery] = useState('');

  const filteredUnits = useMemo(() => {
    if (!item) return [];
    const rawTrimmed = filterQuery.trim();
    if (!rawTrimmed) return item.units;
    const variants = buildLayoutVariants(rawTrimmed);
    return item.units.filter((u) =>
      variants.some((variant) => {
        const q = variant.toLowerCase();
        const classified = classifyScannedCode(variant);
        const canonLow = classified.value.toLowerCase();
        return (
          u.imei.toLowerCase().includes(q) ||
          u.imei2.toLowerCase().includes(q) ||
          u.serialNo.toLowerCase().includes(q) ||
          u.condition.toLowerCase().includes(q) ||
          (canonLow.length >= 4 &&
            (u.imei.toLowerCase().includes(canonLow) ||
              u.imei2.toLowerCase().includes(canonLow) ||
              u.serialNo.toLowerCase().includes(canonLow))) ||
          areSerialOrImeiCodesEquivalent(variant, u.imei) ||
          areSerialOrImeiCodesEquivalent(variant, u.imei2) ||
          areSerialOrImeiCodesEquivalent(variant, u.serialNo)
        );
      }),
    );
  }, [item, filterQuery]);

  const handleClose = useCallback(() => {
    setFilterQuery('');
    onClose();
  }, [onClose]);

  const tryAutoSelectByScan = useCallback(
    (rawScanned: string): boolean => {
      if (!item) return false;
      const trimmed = normalizeScannerCode(String(rawScanned ?? '').trim());
      if (trimmed.length < 4) return false;

      if (isEsimEidBarcode(trimmed)) {
        playScanError();
        notifications.show({
          color: 'orange',
          title: 'Отсканирован EID (eSIM, 32 цифры)',
          message: 'Наведите сканер на штрихкод IMEI (15 цифр) или серийный номер S/N экземпляра',
        });
        setFilterQuery('');
        return false;
      }

      const matchedUnit = item.units.find(
        (u) =>
          areSerialOrImeiCodesEquivalent(trimmed, u.imei) ||
          areSerialOrImeiCodesEquivalent(trimmed, u.imei2) ||
          areSerialOrImeiCodesEquivalent(trimmed, u.serialNo),
      );

      if (matchedUnit) {
        if (selectedUnitIds.has(matchedUnit.id)) {
          playScanError();
          notifications.show({
            color: 'orange',
            title: 'Экземпляр уже в чеке',
            message: `${item.name} (${matchedUnit.imei || matchedUnit.serialNo}) уже добавлен в чек`,
          });
          return false;
        }
        playScanSuccess();
        onSelectUnit(item, matchedUnit);
        handleClose();
        return true;
      }
      return false;
    },
    [item, selectedUnitIds, onSelectUnit, handleClose],
  );

  useBarcodeScanner({
    enabled: Boolean(item),
    minLength: 6,
    onScan: (scanned) => {
      if (!tryAutoSelectByScan(scanned)) {
        setFilterQuery(normalizeScannerCode(scanned));
      }
    },
  });

  return (
    <Modal
      closeOnClickOutside={false}
      opened={Boolean(item)}
      onClose={handleClose}
      title={
        <Group gap="xs">
          <Smartphone size={18} color="#2563EB" />
          <Text fw={700} size="md">
            Выбор экземпляра (IMEI / Серийный номер)
          </Text>
        </Group>
      }
      size="lg"
      fullScreen={isMobile}
      trapFocus={!isTouchDevice}
      centered
    >
      {item && (
        <Stack gap="sm" style={{ flex: 1 }}>
          <Box>
            <Text fw={600} size="sm">
              {item.name}
            </Text>
            <Text size="xs" c="dimmed">
              На складе точки доступно экземпляров: {item.units.length} шт.
            </Text>
          </Box>

          <TextInput
            {...(!isTouchDevice ? { 'data-autofocus': true } : {})}
            placeholder="Скан или фильтр по цифрам IMEI / серийному номеру…"
            leftSection={<Search size={16} />}
            value={filterQuery}
            onChange={(e) => {
              const val = normalizeScannerCode(e.currentTarget.value);
              if (isEsimEidBarcode(val)) {
                tryAutoSelectByScan(val);
                return;
              }
              setFilterQuery(val);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && filterQuery.trim().length >= 4) {
                e.preventDefault();
                if (tryAutoSelectByScan(filterQuery)) return;
                const freeFiltered = filteredUnits.filter((u) => !selectedUnitIds.has(u.id));
                if (freeFiltered.length === 1) {
                  playScanSuccess();
                  onSelectUnit(item, freeFiltered[0]);
                  handleClose();
                }
              }
            }}
          />

          <ScrollArea.Autosize mah={isMobile ? 'calc(100dvh - 230px)' : 380} offsetScrollbars>
            <Stack gap="xs">
              {filteredUnits.length === 0 ? (
                <Stack align="center" gap="xs" py="lg">
                  <Text size="sm" c="dimmed" ta="center">
                    Экземпляры по запросу «{filterQuery}» не найдены на остатке точки
                  </Text>
                  {onRequestQuickReceive && (
                    <Button
                      type="button"
                      size="xs"
                      color="teal"
                      variant="filled"
                      data-testid="imei-picker-quick-receive-btn"
                      leftSection={<PackagePlus size={15} />}
                      onClick={() => {
                        const targetItem = item;
                        const codeToPass = filterQuery.trim();
                        setFilterQuery('');
                        onClose();
                        onRequestQuickReceive(targetItem, codeToPass);
                      }}
                    >
                      Принять «{filterQuery.trim()}» на склад и продать
                    </Button>
                  )}
                </Stack>
              ) : (
                filteredUnits.map((unit) => {
                  const inCart = selectedUnitIds.has(unit.id);
                  const unitCode = unit.imei || unit.serialNo || unit.id.slice(0, 8);
                  const effectivePrice =
                    unit.price != null && unit.price > 0 ? unit.price : item.price;
                  const isUsedUnit =
                    item.conditionLabel === 'Б/У' ||
                    unit.condition.toLowerCase().startsWith('б/у');

                  return (
                    <Paper
                      key={unit.id}
                      p="sm"
                      style={{
                        backgroundColor: inCart ? '#F8FAFC' : '#FFFFFF',
                        opacity: inCart ? 0.65 : 1,
                      }}
                    >
                      <Group justify="space-between" wrap="nowrap" gap="sm">
                        <Box style={{ minWidth: 0, flex: 1 }}>
                          <Group gap={8} wrap="wrap">
                            <Text fw={600} size="sm" className="mono-imei">
                              {unitCode}
                            </Text>
                            {unit.imei2 && unit.imei2 !== unitCode && (
                              <Text size="xs" c="dimmed" className="mono-imei">
                                IMEI 2: {unit.imei2}
                              </Text>
                            )}
                            <Badge
                              size="xs"
                              color={isUsedUnit ? 'orange' : 'blue'}
                              variant="light"
                            >
                              {unit.condition || item.conditionLabel}
                            </Badge>
                            {unit.batteryHealth != null && (
                              <Badge
                                size="xs"
                                color={unit.batteryHealth >= 85 ? 'teal' : 'yellow'}
                                variant="light"
                                leftSection={<BatteryCharging size={11} />}
                                className="tabular-nums"
                              >
                                {unit.batteryHealth}% АКБ
                              </Badge>
                            )}
                          </Group>
                          {(unit.kit || unit.diagnostics || unit.note) && (
                            <Text size="xs" c="dimmed" lineClamp={1} mt={2}>
                              {[unit.kit && `Комплект: ${unit.kit}`, unit.diagnostics, unit.note]
                                .filter(Boolean)
                                .join(' · ')}
                            </Text>
                          )}
                        </Box>

                        <Group gap="sm" wrap="nowrap">
                          <Text fw={700} size="sm" className="tabular-nums">
                            {formatMoney(effectivePrice)}
                          </Text>
                          <Button
                            size="xs"
                            color={inCart ? 'gray' : 'blue'}
                            variant={inCart ? 'light' : 'filled'}
                            disabled={inCart}
                            leftSection={inCart ? <Check size={14} /> : undefined}
                            onClick={() => {
                              onSelectUnit(item, unit);
                              handleClose();
                            }}
                          >
                            {inCart ? 'В чеке' : 'Выбрать'}
                          </Button>
                        </Group>
                      </Group>
                    </Paper>
                  );
                })
              )}
            </Stack>
          </ScrollArea.Autosize>

          <Group justify="space-between" gap="xs" wrap="wrap" className="crm-sticky-modal-footer">
            {onRequestQuickReceive ? (
              <Button
                type="button"
                variant="light"
                color="teal"
                size="sm"
                leftSection={<PackagePlus size={15} />}
                onClick={() => {
                  const targetItem = item;
                  const codeToPass = filterQuery.trim() || undefined;
                  setFilterQuery('');
                  onClose();
                  onRequestQuickReceive(targetItem, codeToPass);
                }}
              >
                + Принять новый IMEI
              </Button>
            ) : (
              <span />
            )}
            <Button
              variant="default"
              size="sm"
              className="crm-touch-btn"
              onClick={handleClose}
            >
              Закрыть
            </Button>
          </Group>
        </Stack>
      )}
    </Modal>
  );
}
