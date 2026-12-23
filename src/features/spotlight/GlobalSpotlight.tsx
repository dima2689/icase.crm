import { useState } from 'react';
import { Spotlight, spotlight } from '@mantine/spotlight';
import { Search } from 'lucide-react';
import type {
  AppSectionKey,
  ClientRecord,
  ReceiptRecord,
  RepairRecord,
  StaffProfile,
  StockRow,
  StorePoint,
} from '../../api/types';
import { useGlobalSpotlightActions } from './useGlobalSpotlightActions';

export interface GlobalSpotlightProps {
  staff: StaffProfile;
  stores: StorePoint[];
  currentStore: StorePoint | null;
  onNavigate: (section: AppSectionKey) => void;
  onOpenStockReceive: () => void;
  onOpenQuickPreorder: () => void;
  onOpenWarrantyChecker: (initialCode?: string) => void;
  onOpenCreateRepair: () => void;
  onOpenStockItem: (row: StockRow) => void;
  onOpenClient: (client: ClientRecord) => void;
  onOpenReceipt: (receipt: ReceiptRecord) => void;
  onOpenRepair: (repair: RepairRecord) => void;
}

export function openGlobalSpotlight(): void {
  spotlight.open();
}

export function GlobalSpotlight({
  staff,
  stores,
  currentStore,
  onNavigate,
  onOpenStockReceive,
  onOpenQuickPreorder,
  onOpenWarrantyChecker,
  onOpenCreateRepair,
  onOpenStockItem,
  onOpenClient,
  onOpenReceipt,
  onOpenRepair,
}: GlobalSpotlightProps) {
  const [query, setQuery] = useState('');

  const actions = useGlobalSpotlightActions({
    query,
    staff,
    stores,
    currentStore,
    onNavigate,
    onOpenStockReceive,
    onOpenQuickPreorder,
    onOpenWarrantyChecker,
    onOpenCreateRepair,
    onOpenStockItem,
    onOpenClient,
    onOpenReceipt,
    onOpenRepair,
  });

  return (
    <Spotlight
      query={query}
      onQueryChange={setQuery}
      onSpotlightClose={() => setQuery('')}
      actions={actions}
      // Умная фильтрация (авто-раскладка, цифры телефона, IMEI, RBAC) уже выполнена в useGlobalSpotlightActions
      filter={(_q, items) => items}
      shortcut={['mod + K']}
      tagsToIgnore={[]}
      scrollable
      maxHeight={460}
      limit={20}
      highlightQuery
      nothingFound="Ничего не найдено. Попробуйте ввести IMEI, телефон клиента или название модели"
      searchProps={{
        leftSection: <Search size={18} color="#64748B" />,
        placeholder: 'Поиск по товарам, IMEI, клиентам, чекам или действиям...',
      }}
      styles={{
        content: {
          backgroundColor: '#FFFFFF',
          border: '1px solid #E2E8F0',
          borderRadius: 12,
        },
        search: {
          fontFamily: 'Montserrat, sans-serif',
        },
        actionsGroup: {
          color: '#64748B',
          fontWeight: 700,
          fontSize: 11,
          letterSpacing: '0.04em',
        },
        action: {
          borderRadius: 8,
        },
      }}
    />
  );
}
