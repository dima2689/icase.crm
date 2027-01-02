import { useState } from 'react';
import { Badge, Button, Checkbox, CopyButton, Group, Paper, Stack, Text, Textarea } from '@mantine/core';
import { REPAIR_STATUS_META, type PreorderRecord, type RepairRecord } from '../../api/types';
import { formatDate, formatMoney } from '../../core/format';
import { notificationDraft, type repairQueue, type salesQueue } from '../../services/operations/queues';
import type { AddTask } from './TaskList';

export function CopyDraft({ value, label }: { value: string; label: string }) {
  const [shown, setShown] = useState(false);
  return (
    <Stack gap="xs">
      <Group gap="xs">
        <Button size="xs" variant="subtle" onClick={() => setShown(!shown)}>{shown ? 'Скрыть текст' : label}</Button>
        {shown && <CopyButton value={value}>{({ copied, copy }) =>
          <Button size="xs" variant="light" onClick={copy}>{copied ? 'Скопировано' : 'Копировать'}</Button>
        }</CopyButton>}
      </Group>
      {shown && <Textarea aria-label={label} readOnly autosize value={value} />}
    </Stack>
  );
}

export type Sales = ReturnType<typeof salesQueue<PreorderRecord>>;
export type Repairs = ReturnType<typeof repairQueue<RepairRecord>>;

export function SalesList({ rows, add, issue }: { rows: Sales; add: AddTask; issue?: (o: PreorderRecord) => void }) {
  const [urgent, setUrgent] = useState(false);
  const items = rows.filter(r => !urgent || r.priority < 3);
  return (
    <Stack gap="sm">
      <Checkbox checked={urgent} onChange={e => setUrgent(e.currentTarget.checked)} label="Только срочные и готовые" />
      {!items.length && <Text size="sm" c="dimmed">Нет предзаказов для обработки</Text>}
      {items.map(({ order: o, suggestion, ready, late, advance, conflict, stalled }) => (
        <Paper withBorder p="sm" key={o.id}>
          <Stack gap="xs">
            <Text fw={600} size="sm">{suggestion.title}</Text>
            <Text size="sm">{o.displayModelName || o.productName} · {o.customerName}</Text>
            <Group gap="xs">
              <Badge color={late ? 'red' : 'gray'} variant="light">{o.dueDate ? formatDate(o.dueDate) : 'Без срока'}</Badge>
              {stalled && <Badge color="orange" variant="light">От 7 дней</Badge>}
              {advance && <Badge color="orange" variant="light">Сверить аванс</Badge>}
            </Group>
            {conflict ? <Text size="sm" c="red">Проверьте чек и статус до повторной выдачи</Text>
              : <Text size="sm">Аванс {formatMoney(o.depositPaid)} · остаток {formatMoney(o.remainingAmount)}</Text>}
            <Group gap="xs">
              {add(suggestion)}
              {ready && issue && <Button size="xs" color="teal" onClick={() => issue(o)}>К выдаче в кассе</Button>}
            </Group>
            {ready && <CopyDraft label="Текст для клиента" value={notificationDraft(o)} />}
          </Stack>
        </Paper>
      ))}
    </Stack>
  );
}

export function RepairList({ rows, add, open }: { rows: Repairs; add: AddTask; open: (id: string) => void }) {
  const [issuesOnly, setIssuesOnly] = useState(false);
  const items = rows.filter(r => !issuesOnly || r.issues.length);
  return (
    <Stack gap="sm">
      <Text size="sm" c="dimmed">Открытые заказы и выданные с замечаниями. Спорные суммы проверьте в карточке.</Text>
      <Checkbox checked={issuesOnly} onChange={e => setIssuesOnly(e.currentTarget.checked)} label="Только с замечаниями" />
      {!items.length && <Text size="sm" c="dimmed">Нет ремонтов по фильтру</Text>}
      {items.map(({ repair: r, issues, suggestion }) => (
        <Paper withBorder p="sm" key={r.id}>
          <Stack gap="xs">
            <Text size="sm" fw={600}>{suggestion.title}</Text>
            <Text size="sm">{r.device} · {REPAIR_STATUS_META[r.status].label} · {formatDate(r.dueDate)}</Text>
            {issues.length > 0 && <Text c="orange" size="sm">{issues.join(' · ')}</Text>}
            <Group gap="xs">
              <Button size="xs" onClick={() => open(r.id)}>Открыть ремонт</Button>
              {add(suggestion)}
            </Group>
          </Stack>
        </Paper>
      ))}
    </Stack>
  );
}
