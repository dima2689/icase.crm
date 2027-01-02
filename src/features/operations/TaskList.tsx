import { useRef, useState } from 'react';
import { Alert, Badge, Button, Checkbox, Group, Paper, Stack, Text, TextInput } from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { readTasks, writeTask, type TaskWrite } from '../../api/operations/tasks';
import { formatDate } from '../../core/format';
import { queryKeys } from '../../core/workspace/queryKeys';
import { taskKey, type Suggestion } from '../../services/operations/queues';
import { generateUuid } from '../../utils/format';

export function useTasks(point: string, actor: string, today: string, online: boolean) {
  const client = useQueryClient();
  const key = queryKeys.operations(point, actor, 'tasks');
  const query = useQuery({ queryKey: key, queryFn: () => readTasks(point, actor),
    gcTime: 0, retry: false, refetchInterval: 60_000 });
  const [title, setTitle] = useState('');
  const [due, setDue] = useState(today);
  const [id, setId] = useState(generateUuid);
  const [message, setMessage] = useState('');
  const lock = useRef(false);
  const mutation = useMutation({
    mutationFn: (command: TaskWrite) => writeTask(point, actor, command),
    retry: false, gcTime: 0, networkMode: 'always',
  });
  const blocked = !online || query.isFetching || !query.data || query.isError || mutation.isPending;
  async function save(command: TaskWrite) {
    if (lock.current || blocked) return;
    lock.current = true;
    setMessage('');
    try {
      await mutation.mutateAsync(command);
      if ('suggestion' in command && command.suggestion.source === 'manual') {
        setTitle('');
        setId(generateUuid());
        setDue(today);
      }
      setMessage('Задача сохранена');
    } catch {
      setMessage('Запись не подтверждена. Сверьте список задач перед повтором.');
    } finally {
      try { await client.invalidateQueries({ queryKey: key, exact: true }); }
      finally { lock.current = false; }
    }
  }
  const tasks = query.data ?? [];
  function add(suggestion: Suggestion) {
    const existing = tasks.find(t => t.auto_key === taskKey(point, actor, suggestion));
    return (
      <Button size="xs" variant="light" disabled={blocked || !!existing}
        onClick={() => void save({ suggestion, due: today })}>
        {existing ? existing.status === 'open' ? 'Уже в задачах' : 'Задача закрыта' : 'В мои задачи'}
      </Button>
    );
  }
  return { tasks, query, mutation, blocked, save, add, message, title, setTitle, due, setDue, today, id };
}

export type AddTask = ReturnType<typeof useTasks>['add'];

export function TaskList({ state, openRepair }: {
  state: ReturnType<typeof useTasks>; openRepair?: (id: string) => void;
}) {
  const [closed, setClosed] = useState(false);
  const [confirm, setConfirm] = useState('');
  const { tasks, title, setTitle, due, setDue, today, save, blocked, query, mutation } = state;
  const visible = tasks.filter(t => (t.status !== 'open') === closed);
  return (
    <Stack gap="sm">
      <Text fw={600}>Мои задачи</Text>
      <Group align="end" gap="xs">
        <TextInput label="Поручение" value={title} maxLength={160} disabled={mutation.isPending}
          style={{ flex: '1 1 190px', minWidth: 0 }}
          onChange={e => setTitle(e.currentTarget.value)} />
        <TextInput type="date" label="Срок" value={due} disabled={mutation.isPending}
          onChange={e => setDue(e.currentTarget.value)} />
        <Button disabled={blocked || !title.trim() || !due} onClick={() => void save({ due,
          suggestion: { source: 'manual', title, id: state.id, action: 'personal' } })}>Добавить задачу</Button>
      </Group>
      <Checkbox label="Показать закрытые" checked={closed} onChange={e => setClosed(e.currentTarget.checked)} />
      {query.isError && <Alert color="orange">Не удалось обновить задачи. Изменения отключены.</Alert>}
      {!query.isError && query.data && !visible.length && <Text c="dimmed" size="sm">В этом списке пока нет задач</Text>}
      {!query.isError && visible.map(t => (
        <Paper withBorder p="sm" key={t.id}>
          <Stack gap="xs">
            <Text size="sm" fw={600}>{t.title}</Text>
            <Group gap="xs">
              <Badge color={t.status === 'open' && t.due_date && t.due_date < today ? 'red' : 'gray'} variant="light">
                {t.due_date ? formatDate(t.due_date) : 'Без срока'}
              </Badge>
              {t.ref_type === 'repair' && t.ref_id && openRepair &&
                <Button size="xs" variant="subtle" onClick={() => openRepair(t.ref_id!)}>К ремонту</Button>}
              {closed ? <Text size="sm">{t.status === 'done' ? 'Выполнено' : 'Отменено'}</Text> : (
                <>
                  <Button size="xs" color="teal" disabled={blocked} onClick={() => void save({ task: t, status: 'done' })}>
                    Выполнено
                  </Button>
                  <Button size="xs" variant="subtle" color="red" disabled={blocked} onClick={() => {
                    if (confirm === t.id) {
                      setConfirm('');
                      void save({ task: t, status: 'cancelled' });
                    } else setConfirm(t.id);
                  }}>{confirm === t.id ? 'Подтвердить отмену' : 'Отменить'}</Button>
                </>
              )}
            </Group>
          </Stack>
        </Paper>
      ))}
    </Stack>
  );
}
