import { useCallback, useState } from 'react';
import { type PendingClientContext, type PendingPosCartItem, type PendingPreorderCheckoutContext, type PendingPriceMonitorReceiveDraft } from '../../api/types';
import type { DeadStockAgeFilter } from '../../components/stock/StockScreen';
import type { OpenWarrantyReceiptTarget } from '../../features/warranty/WarrantyCheckerModal';
import type { PendingWarrantyRepairDraft } from '../../hooks/useWarrantyLookup';

export function useWorkspaceHandoffs() {
  const [pendingStockAgeFilter, setPendingStockAgeFilter] =
    useState<DeadStockAgeFilter | null>(null);
  const [pendingPosItem, setPendingPosItem] = useState<PendingPosCartItem | null>(null);
  const [pendingPosCustomer, setPendingPosCustomer] = useState<PendingClientContext | null>(null);
  const [pendingPreorderCheckout, setPendingPreorderCheckout] =
    useState<PendingPreorderCheckoutContext | null>(null);
  const [pendingRepairCustomer, setPendingRepairCustomer] = useState<PendingClientContext | null>(
    null,
  );
  const [pendingOpenRepairId, setPendingOpenRepairId] = useState<string | null>(null);
  const [warrantyCheckerOpened, setWarrantyCheckerOpened] = useState(false);
  const [pendingWarrantyRepair, setPendingWarrantyRepair] =
    useState<PendingWarrantyRepairDraft | null>(null);
  const [pendingOpenReceipt, setPendingOpenReceipt] =
    useState<OpenWarrantyReceiptTarget | null>(null);
  const [warrantyInitialCode, setWarrantyInitialCode] = useState<string | null>(null);
  const [spotlightPreorderOpen, setSpotlightPreorderOpen] = useState(false);
  const [pendingOpenStockReceive, setPendingOpenStockReceive] = useState(false);
  const [pendingMarketReceive, setPendingMarketReceive] =
    useState<PendingPriceMonitorReceiveDraft | null>(null);
  const [pendingSpotlightStockRowId, setPendingSpotlightStockRowId] = useState<string | null>(null);
  const [pendingSpotlightStockSearch, setPendingSpotlightStockSearch] = useState<string | null>(null);
  const [pendingOpenClientId, setPendingOpenClientId] = useState<string | null>(null);
  const [pendingOpenCreateRepair, setPendingOpenCreateRepair] = useState(false);

  const resetHandoffs = useCallback(() => {
    setPendingStockAgeFilter(null);
    setWarrantyCheckerOpened(false);
    setSpotlightPreorderOpen(false);
    setPendingOpenStockReceive(false);
    setPendingOpenCreateRepair(false);
    setPendingMarketReceive(null);
    setPendingPosItem(null);
    setPendingPosCustomer(null);
    setPendingPreorderCheckout(null);
    setPendingRepairCustomer(null);
    setPendingOpenRepairId(null);
    setPendingWarrantyRepair(null);
    setPendingOpenReceipt(null);
    setWarrantyInitialCode(null);
    setPendingSpotlightStockRowId(null);
    setPendingSpotlightStockSearch(null);
    setPendingOpenClientId(null);
  }, []);

  return {
    pendingStockAgeFilter, setPendingStockAgeFilter,
    pendingPosItem, setPendingPosItem,
    pendingPosCustomer, setPendingPosCustomer,
    pendingPreorderCheckout, setPendingPreorderCheckout,
    pendingRepairCustomer, setPendingRepairCustomer,
    pendingOpenRepairId, setPendingOpenRepairId,
    warrantyCheckerOpened, setWarrantyCheckerOpened,
    pendingWarrantyRepair, setPendingWarrantyRepair,
    pendingOpenReceipt, setPendingOpenReceipt,
    warrantyInitialCode, setWarrantyInitialCode,
    spotlightPreorderOpen, setSpotlightPreorderOpen,
    pendingOpenStockReceive, setPendingOpenStockReceive,
    pendingMarketReceive, setPendingMarketReceive,
    pendingSpotlightStockRowId, setPendingSpotlightStockRowId,
    pendingSpotlightStockSearch, setPendingSpotlightStockSearch,
    pendingOpenClientId, setPendingOpenClientId,
    pendingOpenCreateRepair, setPendingOpenCreateRepair,
    resetHandoffs,
  };
}
