import { generateUuid } from '../../utils/format';
import { z } from 'zod';
import type { StaffProfile, StorePoint } from '../../api/types';
import { createStorageSlot } from '../storage/createStorageSlot';

const terminal = createStorageSlot({
  key: 'icase_terminal_v1',
  version: 1,
  schema: z.string().uuid().or(z.literal('')),
  fallback: '',
});

let browserId = '';
export function terminalId(): string {
  if (browserId) return browserId;
  browserId = terminal.read();
  if (!browserId) {
    browserId = generateUuid();
    terminal.write(browserId);
    browserId = terminal.read() || browserId;
  }
  return browserId;
}

// Никогда не используем email, имя, JWT или данные клиента в ключах.
export function employeeScope(staff: StaffProfile, terminalKey = terminalId()): string {
  return JSON.stringify([
    terminalKey, staff.id, staff.role, staff.pointId,
    Boolean(staff.is_admin), Boolean(staff.is_owner), Boolean(staff.is_superuser),
    [...(staff.roles ?? [])].sort(), [...(staff.permissions ?? [])].sort(),
    [...(staff.deniedAccess ?? [])].sort(),
  ]);
}

export function workstationKey(employee: string, store: StorePoint | null): string {
  return JSON.stringify([employee, store?.id, store?.cashWh, store?.serviceWh]);
}

export function allowedPoint(
  id: string, stores: readonly StorePoint[], assigned: string | null,
): boolean {
  return (!assigned || id === assigned) && stores.some(s => s.id === id && s.isActive);
}
