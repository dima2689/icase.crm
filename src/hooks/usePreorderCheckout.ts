import { useState } from 'react';
import type { PendingPreorderCheckoutContext, PreorderRecord } from '../api/types';
import { buildPreorderCheckoutContext, preferredUnit } from '../core/preorders/checkout';

export function usePreorderCheckout(onIssue: (context: PendingPreorderCheckoutContext) => void) {
  const [unitPickerOrder, setUnitPickerOrder] = useState<PreorderRecord | null>(null);
  const [selectedUnitIdForPos, setSelectedUnitIdForPos] = useState('');
  const [unitScanQuery, setUnitScanQuery] = useState('');

  function issue(order: PreorderRecord) {
    const selected = preferredUnit(order);
    if (order.availableUnits.length <= 1) {
      onIssue(buildPreorderCheckoutContext(order, selected));
      return;
    }
    setSelectedUnitIdForPos(selected?.unitId ?? '');
    setUnitScanQuery('');
    setUnitPickerOrder(order);
  }

  function confirm() {
    if (!unitPickerOrder) return;
    const chosen = unitPickerOrder.availableUnits.find(unit => unit.unitId === selectedUnitIdForPos);
    if (!chosen) return;
    setUnitPickerOrder(null);
    onIssue(buildPreorderCheckoutContext(unitPickerOrder, chosen));
  }

  return {
    issue, confirm, unitPickerOrder, close: () => setUnitPickerOrder(null),
    selectedUnitIdForPos, setSelectedUnitIdForPos, unitScanQuery, setUnitScanQuery,
  };
}
