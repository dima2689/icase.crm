import { ActionIcon, TextInput } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { Search, X } from 'lucide-react';
import { findMatchingPreorderUnitByScan } from '../../api/preorders';
import { isEsimEidBarcode } from '../../utils/barcodeClassifier';
import { type PreorderRecord } from '../../api/types';

interface UnitScanFieldProps {
  unitPickerOrder: PreorderRecord;
  unitScanQuery: string;
  setUnitScanQuery: (value: string) => void;
  setSelectedUnitIdForPos: (value: string) => void;
}

export function PreorderUnitScanField({
  unitPickerOrder, unitScanQuery, setUnitScanQuery, setSelectedUnitIdForPos,
}: UnitScanFieldProps) {
  return (
    <TextInput
      size="sm"
      data-autofocus
      leftSection={<Search size={15} color="#64748B" />}
      placeholder="Сканируйте IMEI / IMEI 2 / S/N с коробки…"
      value={unitScanQuery}
      onChange={(e) => {
        const val = e.currentTarget.value;
        setUnitScanQuery(val);
        const trimmed = val.trim();
        if (!trimmed) return;
        if (isEsimEidBarcode(trimmed)) {
          notifications.show({
            color: 'orange',
            title: 'Это 32-значный EID чипа eSIM',
            message: 'Отсканируйте 15-значный IMEI или серийный номер S/N с коробки.',
          });
          setUnitScanQuery('');
          return;
        }
        const exactHit = findMatchingPreorderUnitByScan(
          unitPickerOrder.availableUnits,
          trimmed,
          false,
        );
        if (exactHit) {
          setSelectedUnitIdForPos(exactHit.unitId);
        }
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          const hit = findMatchingPreorderUnitByScan(
            unitPickerOrder.availableUnits,
            unitScanQuery,
            true,
          );
          if (hit) {
            setSelectedUnitIdForPos(hit.unitId);
          }
        }
      }}
      rightSection={
        unitScanQuery ? (
          <ActionIcon
            size="xs"
            variant="subtle"
            color="gray"
            aria-label="Очистить скан"
            onClick={() => setUnitScanQuery('')}
          >
            <X size={13} />
          </ActionIcon>
        ) : undefined
      }
    />
  );
}
