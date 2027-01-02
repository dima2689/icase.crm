import type { QueryClient } from '@tanstack/react-query';

// Область добавляется в конец. Инвалидация по прежним префиксам сохраняется.
let scope = '';
export function setQueryScope(next: string): void { scope = next; }
export function getQueryScope(): string { return scope; }
const key = (root: string, ...parts: unknown[]) =>
  scope ? [root, ...parts, { access: scope }] as const : [root, ...parts] as const;

export const queryKeys = {
  centerTasks: (point: string, staff: string) => key('tasks', 'center', point, staff),
  operations: (point: string, staff: string, section: string, ...args: string[]) =>
    key('operations', point, staff, section, ...args),
  device: (...filters: unknown[]) => key('imeiHistory', ...filters),
  clients: () => key('clients', 'list'),
  history: (id: string | null) => key('clients', 'history', id),
  lookup: (phone: string) => key('customerLookup', phone),
  catalog: (point: string | null, wh: string | null, cost: boolean) => key('posCatalog', point, wh, cost),
  stock: (employee: string, role: string, cost: boolean) => key('stockList', employee, role, cost),
  shift: (point: string | null) => key('shift', 'current', point),
  shifts: (point: string | null) => key('shifts', 'history', point),
  receipts: (...filters: unknown[]) => key('receipts', ...filters),
  repairs: (point: string | null) => key('repairs', 'list', point),
  repair: (id: string | null) => key('repairs', 'detail', id),
  preorders: (point?: string | null, wh?: string | null) => key('preorders', point ?? 'all', wh ?? 'any'),
  preorderSearch: (term: string) => key('preorderCustomerSearch', term),
};

const stock = ['stock', 'stockList', 'posCatalog', 'wooAdminState'];
const shift = ['shift', 'shifts', 'currentShift', 'receipts', 'analytics-dashboard-raw'];
const customer = ['clients', 'customerLookup', 'customer-lookup', 'preorderCustomerSearch'];
const history = ['imeiHistory', 'warranty-lookup'];
const sale = [...shift, ...stock, ...customer, ...history, 'preorders'];
const receive = [...stock, ...history, 'stockDocs', 'currentShift', 'preorders', 'preorderCatalogModels'];
const repair = ['repairs', ...customer, ...history, 'analytics-dashboard-raw'];
export const changeRoots = {
  shift, stock, customer, sale, refund: sale, receive, repair,
  preorder: ['preorders', ...history, ...stock, ...shift, ...customer],
  repairStock: [...repair, ...stock, 'serviceParts'],
  repairPayment: [...repair, ...shift],
  replay: [...new Set([...sale, ...receive, ...repair, 'serviceParts'])],
} as const;

export function invalidateChange(client: QueryClient, event: keyof typeof changeRoots): void {
  for (const root of new Set(changeRoots[event])) void client.invalidateQueries({ queryKey: [root] });
}
