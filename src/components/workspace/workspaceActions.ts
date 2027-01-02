import type { useWorkspaceHandoffs } from './useWorkspaceHandoffs';
import { notifications } from '@mantine/notifications';
import { canAccessSection, type AppSectionKey, type PendingClientContext, type PendingPreorderCheckoutContext, type StaffProfile, type StockRow, type StorePoint } from '../../api/types';
import { evaluatePermissions } from '../../auth/permissions';
import type { OpenWarrantyReceiptTarget } from '../../features/warranty/WarrantyCheckerModal';
import type { PendingWarrantyRepairDraft } from '../../hooks/useWarrantyLookup';

type Handoffs = ReturnType<typeof useWorkspaceHandoffs>;
type Navigate = (section: AppSectionKey, entity?: { key: string; value: string } | null) => void;

export function createWorkspaceActions(
  staff: StaffProfile, stores: StorePoint[], handleSelectStore: (id: string) => boolean,
  handleSelectSection: Navigate, handoffs: Handoffs,
) {
  const staffPerms = evaluatePermissions(staff);
  const {
    setPendingStockAgeFilter, setPendingPosItem, setPendingPosCustomer, setPendingRepairCustomer,
    setPendingWarrantyRepair, setPendingOpenReceipt, setPendingOpenRepairId, setPendingPreorderCheckout,
  } = handoffs;

  function canOpenPos() {
    if (!canAccessSection(staff, 'pos')) {
      notifications.show({
        color: 'red',
        title: 'Нет доступа к кассе',
        message: 'Ваша роль не предусматривает работу в разделе POS-кассы',
      });
      return false;
    }
    return true;
  }

  const handleNavigateToDeadStock = (locationId?: string) => {
    if (locationId && locationId !== 'all' && stores.some((s) => s.id === locationId)) {
      if (!handleSelectStore(locationId)) return;
    }
    setPendingStockAgeFilter('aging_30');
    handleSelectSection('stock');
  };

  const handleSendStockRowToPos = (row: StockRow, currentStore: StorePoint | null) => {
    if (!canOpenPos()) return;

    const matchingStore =
      stores.find((s) => s.cashWh === row.warehouseId) ||
      (row.pointId ? stores.find((s) => s.id === row.pointId) : undefined);

    if (matchingStore && currentStore?.id !== matchingStore.id) {
      const sellerLocked = staffPerms.isBoundToAssignedPoint;
      if (sellerLocked && staff.pointId !== matchingStore.id) {
        notifications.show({
          color: 'orange',
          title: 'Товар находится на другой точке',
          message: `Позиция числится на складе «${row.pointName}». Оформите перемещение перед продажей.`,
        });
        return;
      }
      if (matchingStore.cashWh && matchingStore.cashWh !== row.warehouseId) {
        notifications.show({
          color: 'orange',
          title: 'Товар на сервисном складе',
          message: `Сначала переместите позицию со склада «${row.warehouseName}» на кассовый склад точки.`,
        });
        return;
      }
      if (!handleSelectStore(matchingStore.id)) return;
    } else if (currentStore?.cashWh && row.warehouseId !== currentStore.cashWh) {
      notifications.show({
        color: 'orange',
        title: 'Позиция не на кассовом складе точки',
        message: `Товар числится на складе «${row.pointName}». Для продажи переместите его на кассовый склад текущей точки.`,
      });
      return;
    }

    setPendingPosItem({
      productId: row.productId,
      unitId: row.unitId,
      name: row.model,
      imei: row.imei,
      serialNo: row.serialNo,
      trackSerial: row.isSerialized,
      price: row.price,
      maxQty: row.isSerialized ? 1 : Math.max(1, row.qty),
      categoryId: row.categoryId,
    });
    handleSelectSection('pos');
  };

  const handleStartPosSaleForClient = (client: PendingClientContext) => {
    if (!canOpenPos()) return;
    setPendingPosCustomer(client);
    handleSelectSection('pos');
  };

  const handleStartRepairForClient = (client: PendingClientContext) => {
    if (!canAccessSection(staff, 'repairs')) {
      notifications.show({
        color: 'red',
        title: 'Нет доступа к сервису',
        message: 'Ваша роль не предусматривает работу в разделе Ремонты',
      });
      return;
    }
    setPendingRepairCustomer(client);
    handleSelectSection('repairs');
  };

  const handleStartWarrantyRepair = (draft: PendingWarrantyRepairDraft) => {
    if (!canAccessSection(staff, 'repairs')) {
      notifications.show({
        color: 'red',
        title: 'Нет доступа к сервису',
        message: 'Ваша роль не предусматривает работу в разделе Ремонты',
      });
      return;
    }
    setPendingWarrantyRepair(draft);
    handleSelectSection('repairs');
  };

  const handleOpenWarrantySaleReceipt = (target: OpenWarrantyReceiptTarget) => {
    if (!canAccessSection(staff, 'shifts')) {
      notifications.show({
        color: 'red',
        title: 'Нет доступа к истории чеков',
        message: 'Ваша роль не предусматривает просмотр раздела «Смены и касса»',
      });
      return;
    }
    if (
      target.pointId &&
      stores.some((s) => s.id === target.pointId) &&
      (!staffPerms.isBoundToAssignedPoint || !staff.pointId || staff.pointId === target.pointId)
    ) {
      if (!handleSelectStore(target.pointId)) return;
    }
    setPendingOpenReceipt(target);
    handleSelectSection('shifts', target.saleId ? { key: 'shift', value: target.saleId } : null);
  };

  const handleSendStockRowToRepair = (row: StockRow, store: StorePoint | null) => {
    if (!canAccessSection(staff, 'repairs')) {
      notifications.show({
        color: 'red',
        title: 'Нет доступа к разделу «Ремонты»',
        message: 'Ваша роль не предусматривает создание заявок на ремонт',
      });
      return;
    }

    // The existing units API can update a note, but cannot reserve an item for repair.
    // Opening a draft must neither overwrite a warehouse note nor imply a successful block.
    const condDetails = [
      row.conditionLabel,
      row.memory,
      row.color,
      row.batteryHealth != null ? `АКБ ${row.batteryHealth}%` : '',
    ]
      .filter(Boolean)
      .join(', ');

    setPendingWarrantyRepair({
      source: 'stock',
      imei: row.imei || row.serialNo || '',
      device: row.model,
      customerName: 'Склад (предпродажный ремонт)',
      customerPhone: store?.phone || '',
      kit: row.kit || '',
      warrantyNote: `Предпродажный ремонт со склада (${condDetails || row.conditionLabel}) · ${row.warehouseName}`,
    });

    notifications.show({
      color: 'orange',
      title: 'Открыта форма ремонта',
      message: `«${row.model}» не заблокирован этой операцией. Проверьте статус на складе перед передачей в сервис.`,
    });
    handleSelectSection('repairs');
  };

  const handleOpenRepairOrder = (repairId: string) => {
    if (!canAccessSection(staff, 'repairs')) return;
    setPendingOpenRepairId(repairId);
    handleSelectSection('repairs', { key: 'repair', value: repairId });
  };

  const handleIssuePreorderInPos = (ctx: PendingPreorderCheckoutContext) => {
    if (!canOpenPos()) return;
    setPendingPreorderCheckout(ctx);
    handleSelectSection('pos');
  };

  return {
    handleNavigateToDeadStock, handleSendStockRowToPos, handleStartPosSaleForClient,
    handleStartRepairForClient, handleStartWarrantyRepair, handleOpenWarrantySaleReceipt,
    handleSendStockRowToRepair, handleOpenRepairOrder, handleIssuePreorderInPos,
  };
}
