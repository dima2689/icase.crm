import { mapBackendError, type PostgrestPageResult } from './client';

type Row = Record<string, unknown>;

// Documents and monetary totals must not silently stop at the size of the first response.
// Callers order by a stable unique key. A repeated row invalidates the entire read.
export async function documentPages(
  context: string, page: (start: number, end: number) => PromiseLike<PostgrestPageResult>,
): Promise<Row[]> {
  const size = 500;
  const rows: Row[] = [];
  const seen = new Set<string>();
  for (;;) {
    const { data, error } = await page(rows.length, rows.length + size - 1);
    if (error) throw mapBackendError(error, context);
    if (!Array.isArray(data)) throw new Error('Не удалось получить все документы. Обновите данные.');
    for (const row of data as Row[]) {
      const id = String(row.id ?? '');
      if (!id || seen.has(id)) throw new Error('Список документов изменился. Обновите данные.');
      seen.add(id);
      rows.push(row);
    }
    if (data.length < size) return rows;
  }
}

// Bound URL length for PostgREST filters even when the period contains thousands of receipts.
export async function documentGroups(ids: string[], read: (group: string[]) => Promise<Row[]>): Promise<Row[]> {
  const unique = [...new Set(ids)];
  const rows: Row[] = [];
  for (let i = 0; i < unique.length; i += 80) {
    rows.push(...await read(unique.slice(i, i + 80)));
  }
  return rows;
}
