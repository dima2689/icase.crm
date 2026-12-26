import { normalizeScannerCode } from '../../utils/scannerNormalizer';
import { useMemo, useState } from 'react';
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
import { BatteryCharging, Check, Search, Smartphone } from 'lucide-react';
import type { CatalogItem, ProductUnit } from '../../api/types';
import { formatMoney } from '../../utils/format';

interface ImeiPickerModalProps {
  item: CatalogItem | null;
  selectedUnitIds: Set<string>;
  onSelectUnit: (item: CatalogItem, unit: ProductUnit) => void;
  onClose: () => void;
}

export function ImeiPickerModal({
  item,
  selectedUnitIds,
  onSelectUnit,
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
    const q = filterQuery.trim().toLowerCase();
    if (!q) return item.units;
    return item.units.filter(
      (u) =>
        u.imei.toLowerCase().includes(q) ||
        u.imei2.toLowerCase().includes(q) ||
        u.serialNo.toLowerCase().includes(q) ||
        u.condition.toLowerCase().includes(q),
    );
  }, [item, filterQuery]);

  const handleClose = () => {
    setFilterQuery('');
    onClose();
  };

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
            placeholder="Быстрый фильтр по последним цифрам IMEI или серийному номеру…"
            leftSection={<Search size={16} />}
            value={filterQuery}
            onChange={(e) => setFilterQuery(normalizeScannerCode(e.currentTarget.value))}
          />

          <ScrollArea.Autosize mah={isMobile ? 'calc(100dvh - 230px)' : 380} offsetScrollbars>
            <Stack gap="xs">
              {filteredUnits.length === 0 ? (
                <Text size="sm" c="dimmed" ta="center" py="lg">
                  Экземпляры по запросу «{filterQuery}» не найдены
                </Text>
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

          <Group justify="flex-end" className="crm-sticky-modal-footer">
            <Button
              variant="default"
              size="sm"
              fullWidth={isMobile}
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
