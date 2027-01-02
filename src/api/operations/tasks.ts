import { z } from 'zod';
import { supabase } from '../client';
import { documentPages } from '../documentPages';
import { taskKey, taskPrefix, type Suggestion } from '../../services/operations/queues';

const task = z.object({
  id: z.string().min(1), point_id: z.string(), assignee: z.string(), title: z.string(),
  status: z.enum(['open', 'done', 'cancelled']), due_date: z.string().nullable(),
  auto_key: z.string().nullable(), ref_type: z.string().nullable(), ref_id: z.string().nullable(),
});
export type CenterTask = z.infer<typeof task>;
const fields = 'id,point_id,assignee,title,status,due_date,auto_key,ref_type,ref_id';
export type TaskWrite = { suggestion: Suggestion; due: string } |
  { task: CenterTask; status: 'done' | 'cancelled' };

export async function readTasks(point: string, actor: string) {
  const prefix = taskPrefix(point, actor);
  const rows = await documentPages('tasks', (a, b) => supabase.from('tasks').select(fields)
    .eq('point_id', point).eq('assignee', actor).like('auto_key', prefix + '%').order('id').range(a, b));
  return rows.filter(row => row.point_id === point && row.assignee === actor && String(row.auto_key).startsWith(prefix))
    .map(row => task.parse(row))
    .sort((a, b) => (a.due_date || '9999').localeCompare(b.due_date || '9999'));
}

export async function writeTask(point: string, actor: string, command: TaskWrite) {
  if (!point || !actor) throw new Error('Нет контекста задачи');
  if ('suggestion' in command) {
    const { suggestion: s, due } = command;
    const autoKey = taskKey(point, actor, s);
    if (!s.title.trim() || !due || !s.id) throw new Error('Проверьте задачу');
    const { data, error } = await supabase.from('tasks').insert({
      point_id: point, assignee: actor, created_by: actor, title: s.title.trim(),
      status: 'open', due_date: due, auto_key: autoKey, ref_type: s.source, ref_id: s.id,
    }).select(fields).single();
    if (error?.code === '23505') throw new Error('Такая задача уже есть. Обновите список.');
    if (!error) {
      const row = task.parse(data);
      if (row.point_id === point && row.assignee === actor && row.auto_key === autoKey && row.status === 'open') return;
    }
  } else {
    const { task: current, status } = command;
    if (!current.auto_key?.startsWith(taskPrefix(point, actor)) || current.status !== 'open' || current.assignee !== actor || current.point_id !== point) {
      throw new Error('Задача изменилась');
    }
    const { data, error } = await supabase.from('tasks')
      .update({ status, done_at: new Date().toISOString(), done_by: actor })
      .eq('id', current.id).eq('auto_key', current.auto_key)
      .eq('point_id', point).eq('assignee', actor).eq('status', 'open')
      .select(fields).single();
    if (!error) {
      const row = task.parse(data);
      if (row.id === current.id && row.status === status && row.point_id === point && row.assignee === actor) return;
    }
  }
  throw new Error('Нет подтверждения записи');
}
