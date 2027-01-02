import { useState } from 'react';
import { Alert, Badge, Button, Checkbox, Group, Paper, Stack, Text } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { readPurchases } from '../../api/operations/purchases';
import type { PreorderRecord, StockListResponse } from '../../api/types';
import { formatDate, formatMoney, fromKopeks } from '../../core/format';
import { SafeSelect } from '../../core/ui';
import { queryKeys } from '../../core/workspace/queryKeys';
import { purchaseNeeds } from '../../services/operations/purchasing';
import { CopyDraft } from './Queues';
import type { AddTask } from './TaskList';

const labels = { draft: 'Черновик', sent: 'В пути', partial: 'Частично', done: 'Получен' };

export function Purchases({ point, actor, warehouse, today, orders, stock, add, receive }: {
  point: string; actor: string; warehouse: string; today: string;
  orders?: PreorderRecord[]; stock: StockListResponse; add: AddTask; receive?: () => void;
}) {
  const [showHistory, expand] = useState(false);
  const [vendor, select] = useState<string | null>(null);
  const [showDone, toggle] = useState(false);
  const q = useQuery({ queryKey: queryKeys.operations(point, actor, 'purchases', warehouse, today),
    queryFn: () => readPurchases(warehouse, today), retry: false, gcTime: 0 });
  if (q.isError) return <Alert color="orange">Не удалось сверить поставки. Обновите данные.</Alert>;
  if (!q.data || q.isFetching) return <Text size="sm">Сверяем поставки…</Text>;
  const data = q.data;
  const supplier = data.vendors.find(s => s.id === vendor);
  const names = new Map(data.vendors.map(s => [s.id, s.name]));
  const products = new Map(stock.products.map(p => [p.id, p.name]));
  const transit = data.orders.filter(o => o.status === 'sent' || o.status === 'partial').flatMap(o => o.rows);
  const needs = purchaseNeeds(orders ?? [], point, transit);
  const needed = needs.filter(r => r.need);
  const incomplete = !orders || orders.length >= 500;
  const request = ['Здравствуйте! Подтвердите стоимость и срок поставки.',
    ...needed.map(n => n.name + ' × ' + n.need)].join('\n');
  const list = data.orders.filter(o => (!vendor || o.supplier_id === vendor) && (showDone || o.status !== 'done'));
  const returns = data.sentBack.filter(d => !vendor || d.supplier_id === vendor);
  const docs = data.incoming.filter(d => !vendor || d.supplier_id === vendor);
  const balances = docs.flatMap(d => d.debts);
  const left = balances.reduce((sum, d) => sum + d.left, 0);
  return (
    <Stack gap="sm">
      <Text fw={600}>Потребность розничного склада</Text>
      <Text c="dimmed" size="xs">По ожидающим предзаказам с товаром, с учётом всех поставщиков. Сверьте модификации перед заказом.</Text>
      {!orders ? <Text size="sm">Предзаказы недоступны</Text> : !needs.length ?
        <Text size="sm">Нет ожидающих позиций</Text> : needs.map(n => (
          <Paper withBorder p="sm" key={n.id}>
            <Text size="sm" fw={600}>{n.name} · докупить {n.need}</Text>
            <Text size="xs" c="dimmed">Спрос {n.demand} · доступно {n.available} · в пути {n.pending}</Text>
          </Paper>
        ))}
      {!incomplete && needed.length > 0 && <CopyDraft value={request} label="Заявка поставщику" />}
      <SafeSelect label="Поставщик" placeholder="Все поставщики" searchable clearable value={vendor}
        data={data.vendors.map(s => ({ value: s.id, label: s.name }))} onChange={select} />
      {supplier && <Text size="sm" c={supplier.stale ? 'orange' : 'dimmed'}>
        {supplier.stale ? 'Проверьте прайс' : 'Прайс обновлён'} · {formatDate(supplier.price_updated_at)}
      </Text>}
      <Text fw={600}>Сверка приёмок</Text>
      <Text size="sm">Документов {docs.length} · остаток по долгам {balances.length ? formatMoney(fromKopeks(left)) : '—'}</Text>
      <Text size="xs" c="dimmed">По зарегистрированным долгам за всё время. Возвраты показаны отдельно без взаимозачёта.</Text>
      <Checkbox checked={showHistory} onChange={e => expand(e.currentTarget.checked)}
        label={'Показать приёмки и возвраты · ' + (docs.length + returns.length)} />
      {showHistory && docs.map(d => (
        <Text size="sm" key={d.id}>{d.num} · {names.get(d.supplier_id ?? '') || 'Нет поставщика'} · {
          !d.debts.length ? 'Нет связанного долга' : d.debts.map(b =>
            'Начислено ' + formatMoney(b.amount) + ' · остаток ' + formatMoney(fromKopeks(b.left))).join(' · ')
        }</Text>
      ))}
      {showHistory && returns.map(d => <Text key={d.id} size="sm">Возврат {d.num} · {names.get(d.supplier_id ?? '') || 'Нет поставщика'}</Text>)}
      <Group justify="space-between">
        <Text fw={600}>Заказы поставщикам</Text>
        {receive && <Button variant="light" size="xs" onClick={receive}>Открыть приёмку</Button>}
      </Group>
      <Checkbox checked={showDone} onChange={e => toggle(e.currentTarget.checked)} label="Включить полученные" />
      {!list.length && <Text size="sm" c="dimmed">Нет заказов по фильтру</Text>}
      {list.map(o => (
        <Paper key={o.id} p="sm" withBorder>
          <Stack gap="xs">
            <Text fw={600} size="sm">{o.num} · {names.get(o.supplier_id ?? '') || 'Нет поставщика'}</Text>
            <Group gap="xs">
              <Badge variant="light">{labels[o.status]}</Badge>
              {o.late && <Badge color="red" variant="light">Просрочен</Badge>}
              {o.mismatch && <Badge color="orange" variant="light">Проверить строки</Badge>}
            </Group>
            <Text size="sm">Срок {formatDate(o.expected_date)} · сумма {formatMoney(fromKopeks(o.totals.total))}</Text>
            {o.rows.map((r, index) => <Text key={index} size="sm">
              {products.get(r.product_id) || r.product_id} · получено {r.received} из {r.qty} × {formatMoney(r.cost)}
            </Text>)}
            <Text size="xs">Осталось получить {o.totals.outstanding} · приёмки {o.docs.map(d => d.num).join(', ') || '—'}</Text>
            <Group>{add({ source: 'purchase', id: o.id, action: o.status, title: 'Сверить поставку · ' + o.num })}</Group>
          </Stack>
        </Paper>
      ))}
    </Stack>
  );
}
