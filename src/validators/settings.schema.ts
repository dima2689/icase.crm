import { z } from 'zod';

export const PointFormSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, 'Укажите название торговой точки')
      .max(120, 'Название не должно превышать 120 символов'),
    address: z.string().trim().max(240, 'Слишком длинный адрес'),
    phone: z.string().trim().max(40, 'Слишком длинный телефон'),
    patentNo: z.string().trim().max(80, 'Слишком длинный номер патента'),
    evotorStoreId: z.string().trim().max(120, 'Слишком длинный ID магазина Эвотор'),
    cashWh: z.string().trim(),
    serviceWh: z.string().trim(),
    isActive: z.boolean(),
  })
  .superRefine((values, ctx) => {
    if (values.cashWh && values.serviceWh && values.cashWh === values.serviceWh) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['serviceWh'],
        message: 'Склад кассы и склад сервиса должны быть разными складами',
      });
    }
  });

export type PointFormValues = z.infer<typeof PointFormSchema>;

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
