import { notifications } from '@mantine/notifications';
import { z } from 'zod';
import { createStorageSlot } from '../storage/createStorageSlot';
import { generateUuid } from '../../utils/format';
import { transact } from './database';

export const draftNames = ['cart', 'parked', 'receiving', 'inventory'] as const;
type Name = typeof draftNames[number];
type Values = Partial<Record<Name, unknown>>;
const entry = z.object({ id: z.string(), value: z.unknown() });
type Entry = z.infer<typeof entry>;
type Book = Partial<Record<Name, Entry>>;

function journal(scope: string, name: Name) {
  return createStorageSlot<Entry | null>({
    key: 'icase_pending_' + name + ':' + scope, version: 1,
    schema: entry.nullable(), fallback: null,
  });
}
function warn(message: string) {
  notifications.show({ id: 'draft-storage', title: 'Черновики', message, color: 'orange', autoClose: false });
}

// У каждой формы свой журнал. В IndexedDB активный и отложенные чеки меняются вместе.
export class DraftBook {
  private records: Book = {};
  private readonly key: string;
  private durable = false;
  constructor(private readonly scope: string) {
    this.key = 'drafts:' + scope;
  }
  async load(): Promise<void> {
    try {
      this.records = await transact<Book>(this.key) ?? {};
      this.durable = true;
    } catch {
      warn('IndexedDB недоступна. Доступны только резервные копии этого браузера.');
    }
    for (const name of draftNames) {
      const pending = journal(this.scope, name).read();
      if (pending) this.records[name] = pending;
    }
  }
  read<T>(name: Name): T | null {
    return (this.records[name]?.value as T | null | undefined) ?? null;
  }
  save(name: Name, value: unknown): boolean {
    if (value == null && !this.records[name]?.value) return true;
    const next = { id: generateUuid(), value };
    const slot = journal(this.scope, name);
    const staged = slot.write(next);
    if (!staged && !this.durable) {
      warn('Не удалось записать черновик. Освободите место и сохраните документ перед выходом.');
      return false;
    }
    this.records[name] = next;
    if (this.durable) {
      void transact<Book>(this.key, previous => ({ ...previous, [name]: next })).then(() => {
        if (slot.read()?.id === next.id) slot.clear();
      }).catch(() => warn(staged
        ? 'Черновик сохранён в резервном журнале браузера.'
        : 'Не удалось сохранить черновик. Не закрывайте форму.'));
    }
    return true;
  }
  // Нельзя удалять выбранный чек до надёжного сохранения его замены.
  async exchange(values: Values): Promise<boolean> {
    if (!this.durable) {
      warn('Для переключения чеков нужен доступ к IndexedDB. Текущий чек оставлен открытым.');
      return false;
    }
    const before = this.records.parked?.id;
    const additions: Book = {};
    for (const name of draftNames) {
      if (name in values) additions[name] = { id: generateUuid(), value: values[name] };
    }
    try {
      const saved = await transact<Book>(this.key, previous => {
        if (previous?.parked?.id !== before) throw new Error('conflict');
        return { ...previous, ...additions };
      });
      if (!saved) return false;
      for (const name of draftNames) {
        if (!(name in additions)) continue;
        const slot = journal(this.scope, name);
        if (slot.read()?.id === this.records[name]?.id) slot.clear();
        this.records[name] = saved[name];
      }
      return true;
    } catch {
      warn('Переключение отменено. Проверьте свободное место и чеки в других вкладках.');
      return false;
    }
  }
}
