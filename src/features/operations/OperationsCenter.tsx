import { useEffect, useState } from 'react';
import { Alert, Button, Group, Stack, Text } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { SafeDrawer, SafeModal } from '../../core/ui';
import { centerAccess, dayKey, repairQueue, salesQueue } from '../../services/operations/queues';
import { Health } from './Health';
import type { CenterProps } from './OperationsButton';
import { Purchases } from './Purchases';
import { RepairList, SalesList } from './Queues';
import { Reports, type WindowKey } from './Reports';
import { TaskList, useTasks } from './TaskList';

type Section = 'Задачи' | 'Продажи' | 'Ремонты' | 'Закупки' | 'Финансы' | 'Аналитика' | 'Состояние';

export default function OperationsCenter(props: CenterProps & { close: () => void }) {
  const { staff, store, orders, stock, repairs, close } = props;
  const point = store.id;
  const actor = staff.id;
  const access = centerAccess(staff, store);
  const client = useQueryClient();
  const [selected, change] = useState<Section>('Задачи');
  const [period, choose] = useState<WindowKey>('30d');
  const [online, connect] = useState(navigator.onLine);
  const [today, setDay] = useState(() => dayKey());
  const [revision, update] = useState(0);
  useEffect(() => {
    const status = () => connect(navigator.onLine);
    const timer = window.setInterval(() => setDay(dayKey()), 30_000);
    window.addEventListener('online', status);
    window.addEventListener('offline', status);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', status);
      window.removeEventListener('offline', status);
    };
  }, []);
  const tasks = useTasks(point, actor, today, online, [
    'manual', ...(access.orders ? ['preorder'] : []), ...(access.repairs ? ['repair'] : []),
    ...(access.purchases ? ['purchase'] : []),
  ]);
  const dirty = tasks.form.formState.isDirty;
  const pending = tasks.mutation.isPending;
  const [leaving, confirm] = useState<{ run: () => void } | null>(null);
  const leave = (action: () => void) => {
    if (pending) return;
    const run = () => { close(); action(); };
    if (dirty) confirm({ run });
    else run();
  };
  const sections: Section[] = ['Задачи'];
  if (access.orders && orders) sections.push('Продажи');
  if (access.repairs && repairs) sections.push('Ремонты');
  if (access.purchases && stock && store.cashWh) sections.push('Закупки');
  if (access.reports) sections.push('Финансы', 'Аналитика');
  sections.push('Состояние');
  const section = sections.includes(selected) ? selected : 'Задачи';
  const report = section === 'Аналитика' || section === 'Финансы';
  const preorders = access.orders && orders && !orders.isError && !orders.isPlaceholderData ? orders.data : undefined;
  const service = access.repairs && repairs && !repairs.isError && !repairs.isPlaceholderData ? repairs.data : undefined;
  const inventory = access.stock && stock && !stock.isError && !stock.isPlaceholderData ? stock.data : undefined;
  const sales = preorders && salesQueue(preorders, point, today);
  const checks = service && repairQueue(service, point, today);
  function refresh() {
    void tasks.query.refetch();
    void client.invalidateQueries({ queryKey: ['operations', point, actor] });
    if (access.orders) void orders?.refetch();
    if (access.repairs) void repairs?.refetch();
    if (access.stock) void stock?.refetch();
    if (report) update(n => n + 1);
    setDay(dayKey());
  }
  const openRepair = (id: string) => leave(() => props.onRepair(id));
  const failed = tasks.mutation.isError;
  const showSales = section === 'Продажи' || section === 'Состояние' || section === 'Закупки';
  const showRepairs = section === 'Ремонты' || section === 'Состояние';
  return (
    <SafeDrawer opened size="xl" title="Центр управления" onClose={() => leave(() => undefined)}
      closeOnClickOutside={false} closeOnEscape={!pending && !leaving} withCloseButton={!pending}>
      <SafeModal opened={!!leaving} onClose={() => confirm(null)} title="Выйти без сохранения?" size="sm">
        <Stack>
          <Text size="sm">В поручении есть несохранённые изменения.</Text>
          <Group>
            <Button onClick={() => confirm(null)}>Продолжить работу</Button>
            <Button variant="light" color="red" onClick={() => leaving?.run()}>Выйти без сохранения</Button>
          </Group>
        </Stack>
      </SafeModal>
      <Stack gap="md" style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
        <Group justify="space-between" gap="xs">
          <Text fw={600} size="sm">{store.name}</Text>
          <Button size="xs" leftSection={<RefreshCw size={14} />} variant="default" disabled={pending || !online}
            onClick={refresh}>Обновить данные</Button>
        </Group>
        <Group gap="xs">
          {sections.map(s => <Button size="xs" key={s} aria-pressed={section === s}
            variant={section === s ? 'filled' : 'light'} onClick={() => change(s)}>{s}</Button>)}
        </Group>
        {!online && <Alert color="orange">Браузер без сети. Сверьте данные после подключения.</Alert>}
        {tasks.message && <Text role="status" size="sm" c={failed ? 'red' : 'teal'}>{tasks.message}</Text>}
        {tasks.query.isError && section !== 'Задачи' && <Alert color="orange">Задачи временно недоступны</Alert>}
        {showSales && orders && !sales && <Text size="sm">{orders.isError ? 'Предзаказы недоступны' : 'Обновляем предзаказы…'}</Text>}
        {showRepairs && repairs && !checks && <Text size="sm">{repairs.isError ? 'Ремонты недоступны' : 'Обновляем ремонты…'}</Text>}
        {showSales && preorders && preorders.length >= 500 && <Alert color="orange">В выборке последние 500 предзаказов. Более ранние записи могут отсутствовать.</Alert>}
        {showRepairs && service && service.length >= 400 && <Alert color="orange">В выборке последние 400 ремонтов. Более ранние записи могут отсутствовать.</Alert>}
        {section === 'Задачи' && <TaskList state={tasks} openRepair={access.repairs && !pending ? openRepair : undefined} />}
        {section === 'Продажи' && sales && <SalesList rows={sales} add={tasks.add}
          issue={online && access.checkout && !pending && !orders?.isFetching ? o => leave(() => props.onIssue(o)) : undefined} />}
        {section === 'Ремонты' && checks && <RepairList rows={checks} add={tasks.add}
          open={id => { if (!pending) openRepair(id); }} />}
        {section === 'Закупки' && store.cashWh && (inventory ?
          <Purchases point={point} actor={actor} warehouse={store.cashWh} stock={inventory} today={today}
            orders={preorders} add={tasks.add} receive={online && props.onReceive && !pending ?
              () => leave(() => props.onReceive?.()) : undefined} />
          : <Text size="sm">{stock?.isError ? 'Склад недоступен' : 'Обновляем склад…'}</Text>)}
        {report && (
          <>
            <Group gap="xs">
              {(['7d', '30d', '90d'] as const).map(p => (
                <Button size="xs" variant={p === period ? 'filled' : 'default'} aria-pressed={p === period}
                  key={p} onClick={() => choose(p)}>{p.slice(0, -1)} дней</Button>
              ))}
            </Group>
            {online && <Reports key={[today, revision, period, section].join('/')} context={props}
              period={period} finance={section === 'Финансы'} />}
          </>
        )}
        {section === 'Состояние' && <Health point={point} actor={actor} today={today} sales={sales}
          repairs={checks} shifts={access.shifts} diagnostics={access.diagnostics} site={access.site} inventory={inventory} go={change} />}
      </Stack>
    </SafeDrawer>
  );
}
