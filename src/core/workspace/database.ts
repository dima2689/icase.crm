// Это рабочие документы, очистка read-only кэша не должна их удалять.
export const WORKSPACE_DB = 'icase_workspaces_v1';
let opening: Promise<IDBDatabase> | undefined;
function database(): Promise<IDBDatabase> {
  if (opening) return opening;
  const result = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(WORKSPACE_DB, 1);
    let expired = false;
    const timeout = setTimeout(() => {
      expired = true;
      reject(new Error('Нет доступа к локальным документам'));
    }, 2500);
    request.onupgradeneeded = () => { request.result.createObjectStore('records'); };
    request.onerror = () => { clearTimeout(timeout); reject(request.error); };
    request.onsuccess = () => {
      clearTimeout(timeout);
      const db = request.result;
      if (expired) { db.close(); return; }
      db.onversionchange = () => { db.close(); opening = undefined; };
      db.onclose = () => { opening = undefined; };
      resolve(db);
    };
  });
  opening = result;
  void result.catch(() => { if (opening === result) opening = undefined; });
  return result;
}

// Чтение и изменение выполняются в одной транзакции. Подтверждение только после commit.
export async function transact<T>(
  key: string, change?: (stored: T | undefined) => T,
): Promise<T | undefined> {
  const db = await database();
  return new Promise<T | undefined>((resolve, reject) => {
    const transaction = db.transaction('records', change ? 'readwrite' : 'readonly');
    const store = transaction.objectStore('records');
    const read = store.get(key);
    let result: T | undefined;
    let cause: unknown;
    transaction.onabort = () => reject(cause ?? transaction.error ?? new Error('Запись прервана'));
    transaction.oncomplete = () => resolve(result);
    read.onsuccess = () => {
      try {
        result = read.result as T | undefined;
        if (change) {
          result = change(result);
          store.put(result, key);
        }
      } catch (error) {
        cause = error;
        transaction.abort();
      }
    };
  });
}
