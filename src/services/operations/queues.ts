import type { PreorderRecord, RepairRecord, StaffProfile, StorePoint } from '../../api/types';
import { toKopeks } from '../../core/format';
import { evaluatePermissions } from '../../core/rbac/permissions';

export function centerAccess(staff: StaffProfile, point: StorePoint) {
  const p = evaluatePermissions(staff);
  const open = point.isActive && !!point.id && !!staff.id && p.canAccessSection('summary')
    && (!(p.isMaster || p.isSeller) || point.id === staff.pointId);
  const reports = open && p.isOwnerOrAdmin && p.canViewAnalytics && p.canViewCostPrice;
  const stock = open && p.canAccessSection('stock');
  const orders = open && p.canAccessSection('preorders');
  return {
    open, orders, stock, reports,
    purchases: reports && stock && p.canManageStock,
    repairs: open && p.canAccessSection('repairs'),
    checkout: orders && p.canAccessSection('pos'),
    shifts: open && p.canAccessSection('shifts') && p.canManageShifts,
    diagnostics: open && p.canManageSettings,
    site: open && p.isOwner && p.canManageSettings,
  };
}

export type TaskSource = 'manual' | 'preorder' | 'repair' | 'purchase';
export interface Suggestion {
  source: TaskSource;
  id: string;
  action: string;
  title: string;
}

export function taskPrefix(point: string, actor: string) {
  return ['center', point, actor].map(encodeURIComponent).join(':') + ':';
}

export function isQueuedSale(item: { kind: string; payload: Record<string, unknown> }) {
  const operation = item.kind === 'supabase_rpc' ? String(item.payload.rpcName ?? '') : item.kind;
  return /(^|_)(sale|checkout|preorder)(_|$)/.test(operation);
}

export function taskKey(point: string, actor: string, s: Suggestion) {
  return taskPrefix(point, actor) + [s.source, s.id, s.action].map(encodeURIComponent).join(':');
}

export function dayKey(date = new Date()) {
  const pad = (n: number) => String(n).padStart(2, '0');
  return [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join('-');
}

export function daysAgo(today: string, days: number) {
  const date = new Date(today + 'T12:00:00');
  date.setDate(date.getDate() - days);
  return dayKey(date);
}

type Order = Pick<PreorderRecord, 'pointId' | 'id' | 'num' | 'status' | 'dueDate' | 'depositPaid' |
  'saleId' | 'createdAt' | 'displayModelName' | 'productName'>;

export function salesQueue<T extends Order>(orders: T[], point: string, today: string) {
  const week = daysAgo(today, 7);
  return orders.filter(o => o.pointId === point && o.status !== 'cancelled')
    .filter(o => o.status !== 'done' || !o.saleId)
    .map(order => {
      const conflict = order.status === 'done' || !!order.saleId;
      const late = !!order.dueDate && order.dueDate < today && !conflict;
      const stalled = !conflict && !!order.createdAt && dayKey(new Date(order.createdAt)) <= week;
      const ready = order.status === 'arrived' && !conflict;
      const advance = !conflict && order.depositPaid > 0 && (late || stalled);
      const action = conflict ? 'link' : ready ? 'notify' : advance ? 'deposit' : late || stalled ? 'trace' : 'call';
      const label = { link: 'Сверить связь с продажей', notify: 'Сообщить о поступлении',
        deposit: 'Проверить предоплату', trace: 'Уточнить поставку', call: 'Перезвонить клиенту' }[action];
      const suggestion: Suggestion = { source: 'preorder', id: order.id, action, title: label + ' · ' + order.num };
      const priority = conflict || advance ? 0 : ready ? 1 : late || stalled ? 2 : 3;
      return { order, suggestion, conflict, late, stalled, ready, advance, priority };
    }).sort((a, b) => a.priority - b.priority ||
      (a.order.dueDate || '9999').localeCompare(b.order.dueDate || '9999'));
}

export function notificationDraft(order: Order) {
  const model = order.displayModelName || order.productName;
  return 'Здравствуйте! Ваш заказ ' + order.num + (model ? ' (' + model + ')' : '')
    + ' поступил. Когда вам удобно забрать его?';
}

type Repair = Pick<RepairRecord, 'pointId' | 'status' | 'id' | 'num' | 'dueDate' | 'diagnosis' | 'approved' |
  'computedTotal' | 'paidAmount' | 'services' | 'approvedSum'>;

export function repairQueue<T extends Repair>(repairs: T[], point: string, today: string) {
  return repairs.filter(r => r.pointId === point && r.status !== 'cancel').map(repair => {
    const { status, dueDate, services, approvedSum } = repair;
    const issued = status === 'done';
    const ready = status === 'ready' || issued;
    const issues: string[] = [];
    if (!issued && dueDate && dueDate < today) issues.push('Срок истёк');
    if (ready && !services?.some(s => s.qty > 0 && s.name.trim())) issues.push('Нет работ');
    if (ready && !repair.diagnosis.trim()) issues.push('Нет диагностики');
    if ((ready || status === 'work') && repair.approved !== true) issues.push('Проверить согласование');
    const price = toKopeks(repair.computedTotal);
    if (approvedSum != null && price > toKopeks(approvedSum)) issues.push('Выше согласованной суммы');
    if (ready && price !== toKopeks(repair.paidAmount)) issues.push('Сверить оплату');
    const action = issued || (ready && issues.length) ? 'verify'
      : status === 'approve' ? 'approve' : status === 'parts' ? 'parts' : ready ? 'issue' : 'check';
    const label = { verify: 'Сверить ремонт', approve: 'Согласовать ремонт', parts: 'Получить запчасть',
      issue: 'Выдать устройство', check: 'Проверить ремонт' }[action];
    const suggestion: Suggestion = { source: 'repair', id: repair.id, action, title: label + ' · ' + repair.num };
    return { repair, suggestion, issues, issued };
  }).filter(r => !r.issued || r.issues.length > 0)
    .sort((a, b) => b.issues.length - a.issues.length ||
      (a.repair.dueDate || '9999').localeCompare(b.repair.dueDate || '9999'));
}
