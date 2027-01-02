import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Paper, Stack, Text } from '@mantine/core';
import { fetchWooAdminState } from '../../api/woo';
import type { StockListResponse } from '../../api/types';
import { useRealtimeStatus } from '../../hooks/useSupabaseRealtimeSync';
import { readDiscrepancies } from '../../api/operations/ledger';
import { formatDateTime, formatMoney } from '../../core/format';
import { useFlightRecorderIncidents } from '../../core/telemetry/flightRecorder';
import { queryKeys } from '../../core/workspace/queryKeys';
import { useOfflineOutboxState } from '../../services/offlineOutbox';
import { daysAgo, isQueuedSale } from '../../services/operations/queues';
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

function Storefront({ point, actor }: { point: string; actor: string }) {
  const audit = useQuery({ queryKey: queryKeys.operations(point, actor, 'site'), enabled: false,
    gcTime: 0, retry: false, queryFn: async () => {
      const result = await fetchWooAdminState();
      if (!result?.ok || !result.config || !Array.isArray(result.logs)) throw new Error('Нет данных журнала');
      return { configured: result.config.isConfigured, synced: result.config.lastSyncAt,
        error: !!result.config.lastError, missing: result.unmatchedTotal,
        failures: result.logs.filter(log => log.direction === 'CRM→WC' && log.status === 'ERROR').length };
    } });
  const result = audit.data;
  return (
    <Paper withBorder p="sm">
      <Stack gap="xs">
        <Text fw={600} size="sm">Витрина всей сети</Text>
        <Button size="xs" variant="light" loading={audit.isFetching} onClick={() => void audit.refetch()}>Прочитать журнал витрины</Button>
        {audit.isError ? <Text size="sm" c="orange">Журнал недоступен</Text> : result &&
          (result.configured ? <>
            <Text size="sm">Последний обмен · {formatDateTime(result.synced)}</Text>
            <Text size="sm">Ошибки публикации в журнале · {result.failures} · без связи с сайтом {result.missing}</Text>
            {result.error && <Text size="sm" c="orange">Проверьте последнюю ошибку в настройках витрины</Text>}
          </> : <Text size="sm">Обмен не настроен</Text>)}
      </Stack>
    </Paper>
  );
}

export function Health({ sales, repairs, point, actor, today, diagnostics, site, inventory, shifts, go }: {
  sales?: Sales; repairs?: Repairs; point: string; actor: string; today: string;
  diagnostics: boolean; site: boolean; inventory?: StockListResponse; shifts: boolean; go: (to: 'Продажи' | 'Ремонты') => void;
}) {
  const outbox = useOfflineOutboxState();
  const pendingSales = outbox.items.filter(isQueuedSale).length;
  const realtime = useRealtimeStatus();
  const invalid = inventory?.rows.filter(r => r.pointId === point && r.isSerialized &&
    (!r.unitId || (!r.imei && !r.imei2 && !r.serialNo) || (r.status === 'in_stock' && r.qty <= 0)));
  return (
    <Stack gap="sm">
      <Text fw={600}>Состояние рабочего места</Text>
      <Paper withBorder p="sm">
        <Stack gap="xs">
          <Text size="sm">Обновления · {{ idle: 'нет подключения', connecting: 'подключение',
            connected: 'подключены', disconnected: 'связь прервана' }[realtime]}</Text>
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
      {invalid && <Paper p="sm" withBorder>
        <Text size="sm" fw={600}>Проверить идентификатор или остаток устройства · {invalid.length}</Text>
        {invalid.slice(0, 10).map(i => <Text key={i.rowId} size="sm">{i.model} · {i.warehouseName}</Text>)}
      </Paper>}
      {site && <Storefront point={point} actor={actor} />}
      {shifts && <ShiftAudit point={point} actor={actor} today={today} />}
      <Text size="xs" c="dimmed">Данные рабочего места и выбранной точки. Журнал витрины запрашивается отдельно.</Text>
    </Stack>
  );
}
