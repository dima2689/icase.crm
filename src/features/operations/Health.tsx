import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Paper, Stack, Text } from '@mantine/core';
import { readDiscrepancies } from '../../api/operations/ledger';
import { formatDateTime, formatMoney } from '../../core/format';
import { useFlightRecorderIncidents } from '../../core/telemetry/flightRecorder';
import { queryKeys } from '../../core/workspace/queryKeys';
import { useOfflineOutboxState } from '../../services/offlineOutbox';
import { daysAgo } from '../../services/operations/queues';
import type { Sales, Repairs } from './Queues';

function BrowserLog() {
  const incidents = useFlightRecorderIncidents();
  return <Text size="sm">Журнал этого браузера · инцидентов в буфере {incidents.length}</Text>;
}

function ShiftAudit({ point, actor, today }: { point: string; actor: string; today: string }) {
  const since = new Date(daysAgo(today, 29) + 'T00:00:00').toISOString();
  const q = useQuery({ queryKey: queryKeys.operations(point, actor, 'shifts', since),
    queryFn: () => readDiscrepancies(point, since), retry: false, gcTime: 0 });
  if (q.isError) return <Alert color="orange">Сверка смен недоступна</Alert>;
  if (!q.data || q.isFetching) return <Text size="sm">Проверяем смены…</Text>;
  return (
    <Paper p="sm" withBorder>
      <Text fw={600} size="sm">Расхождения закрытых смен за 30 дней · {q.data.length}</Text>
      {q.data.map(s => <Text key={s.id} size="sm">{s.num} · {formatMoney(s.diff)}</Text>)}
    </Paper>
  );
}

export function Health({ sales, repairs, point, actor, today, diagnostics, shifts, go }: {
  sales?: Sales; repairs?: Repairs; point: string; actor: string; today: string;
  diagnostics: boolean; shifts: boolean; go: (to: 'Продажи' | 'Ремонты') => void;
}) {
  const outbox = useOfflineOutboxState();
  const pendingSales = outbox.items.filter(i => /sale|checkout|preorder/.test(i.kind)).length;
  return (
    <Stack gap="sm">
      <Text fw={600}>Состояние рабочего места</Text>
      <Paper withBorder p="sm">
        <Stack gap="xs">
          <Text size="sm">Не отправлено · {outbox.unsentTotalCount} · из них по продажам и заказам {pendingSales}</Text>
          <Text size="sm">Конфликты {outbox.conflictCount} · требуют входа {outbox.pausedAuthCount}</Text>
          <Text size="xs" c="dimmed">Последняя обработка очереди · {formatDateTime(outbox.lastFlushAt)}</Text>
          {outbox.unsentTotalCount > 0 && <Alert color="orange">Сверьте результат в очереди до повтора операции.</Alert>}
          {diagnostics && <BrowserLog />}
        </Stack>
      </Paper>
      {sales && <Paper withBorder p="sm">
        <Text size="sm">Проверить связь с продажей · {sales.filter(s => s.conflict).length}</Text>
        <Text size="sm">Давние или просроченные авансы · {sales.filter(s => s.advance).length}</Text>
        <Button size="xs" variant="subtle" onClick={() => go('Продажи')}>К предзаказам</Button>
      </Paper>}
      {repairs && <Paper withBorder p="sm">
        <Text size="sm">Ремонты с замечаниями · {repairs.filter(r => r.issues.length).length}</Text>
        <Button size="xs" variant="subtle" onClick={() => go('Ремонты')}>К проверке ремонта</Button>
      </Paper>}
      {shifts && <ShiftAudit point={point} actor={actor} today={today} />}
      <Text size="xs" c="dimmed">Это данные текущего рабочего места. Доступность сервера и витрины отдельно не проверяется.</Text>
    </Stack>
  );
}
