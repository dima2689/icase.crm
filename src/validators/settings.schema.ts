import { z } from 'zod';

const POINT_BOUND_ROLES = new Set(['seller', 'master', 'storekeeper']);

export const StaffCreateSchema = z
  .object({
    fullName: z
      .string()
      .trim()
      .min(2, 'Укажите имя и фамилию сотрудника')
      .max(140, 'Слишком длинное ФИО'),
    email: z
      .string()
      .trim()
      .min(1, 'Укажите email для входа')
      .email('Укажите корректный email'),
    role: z.enum(['manager', 'seller', 'master', 'storekeeper'], {
      required_error: 'Выберите роль сотрудника',
    }),
    pointId: z.string().trim(),
    phone: z.string().trim().max(40, 'Слишком длинный телефон'),
    mode: z.enum(['create', 'invite']),
    password: z.string(),
  })
  .superRefine((values, ctx) => {
    if (POINT_BOUND_ROLES.has(values.role) && !values.pointId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['pointId'],
        message: 'Для выбранной роли обязательно укажите торговую точку',
      });
    }
    if (values.mode === 'create' && values.password.trim().length < 8) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['password'],
        message: 'Временный пароль должен содержать минимум 8 символов',
      });
    }
  });

export type StaffCreateFormValues = z.infer<typeof StaffCreateSchema>;

export const StaffEditSchema = z
  .object({
    fullName: z
      .string()
      .trim()
      .min(2, 'Укажите имя и фамилию сотрудника')
      .max(140, 'Слишком длинное ФИО'),
    phone: z.string().trim().max(40, 'Слишком длинный телефон'),
    role: z.enum(['owner', 'manager', 'seller', 'master', 'storekeeper']),
    pointId: z.string().trim(),
    isActive: z.boolean(),
    deniedAccess: z.array(z.string()),
  })
  .superRefine((values, ctx) => {
    if (POINT_BOUND_ROLES.has(values.role) && !values.pointId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['pointId'],
        message: 'Для выбранной роли обязательно укажите торговую точку',
      });
    }
  });

export type StaffEditFormValues = z.infer<typeof StaffEditSchema>;

export function generateTemporaryPassword(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const buf = new Uint32Array(10);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(buf);
  } else {
    for (let i = 0; i < buf.length; i += 1) {
      buf[i] = Math.floor(Math.random() * 1000);
    }
  }
  let raw = '';
  for (const num of buf) {
    raw += alphabet[num % alphabet.length];
  }
  return `${raw.slice(0, 4)}-${raw.slice(4)}`;
}
