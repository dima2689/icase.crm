import { z } from 'zod';
import { extractPhone10 } from '../utils/format';

export const CLIENT_SOURCE_OPTIONS = [
  'Магазин',
  'Рекомендация',
  'Авито',
  'Сайт',
  'Telegram',
  'ВКонтакте',
  '2ГИС / Карты',
] as const;

export const ClientFormSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, 'Введите имя или ФИО клиента')
      .max(160, 'Имя не должно превышать 160 символов'),
    phone: z
      .string()
      .trim()
      .min(1, 'Укажите номер телефона')
      .refine((val) => extractPhone10(val).length === 10, {
        message: 'Введите полный номер телефона из 11 цифр (+7 XXX XXX-XX-XX)',
      }),
    phone2: z
      .string()
      .trim()
      .refine(
        (val) => {
          const digits = val.replace(/\D+/g, '');
          if (digits.length === 0) return true;
          return extractPhone10(val).length === 10;
        },
        { message: 'Дополнительный телефон должен содержать 11 цифр' },
      ),
    email: z
      .string()
      .trim()
      .max(160, 'Слишком длинный email')
      .refine((val) => val === '' || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val), {
        message: 'Некорректный формат email',
      }),
    birthday: z
      .string()
      .trim()
      .refine((val) => val === '' || /^\d{4}-\d{2}-\d{2}$/.test(val), {
        message: 'Укажите корректную дату рождения',
      }),
    discount: z
      .number({ invalid_type_error: 'Укажите число от 0 до 100' })
      .min(0, 'Скидка не может быть меньше 0%')
      .max(100, 'Скидка не может превышать 100%'),
    source: z.string().trim().max(80, 'Слишком длинное название источника'),
    tagsText: z.string().trim().max(240, 'Слишком длинный список меток'),
    note: z.string().trim().max(1000, 'Заметка не должна превышать 1000 символов'),
    blacklisted: z.boolean(),
    blackReason: z.string().trim().max(300, 'Причина не должна превышать 300 символов'),
  })
  .superRefine((values, ctx) => {
    const primary = extractPhone10(values.phone);
    const secondary = extractPhone10(values.phone2);
    if (primary && secondary && primary === secondary) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['phone2'],
        message: 'Дополнительный номер совпадает с основным',
      });
    }
  });

export type ClientFormValues = z.infer<typeof ClientFormSchema>;
