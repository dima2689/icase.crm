export const MESSENGER_TEMPLATES_STORAGE_KEY = 'icase_messenger_templates_v1';

export type MessengerTemplateId =
  | 'repair_accepted'
  | 'repair_ready'
  | 'repair_diag_approval'
  | 'preorder_arrived'
  | 'general_client';

export interface MessengerTemplateRecord {
  id: MessengerTemplateId;
  title: string;
  context: 'repair' | 'client' | 'preorder' | 'all';
  body: string;
}

export interface MessengerTemplateVariables {
  clientName?: string | null;
  model?: string | null;
  orderNumber?: string | number | null;
  sum?: number | string | null;
  remainingSum?: number | string | null;
  storeName?: string | null;
}

export const DEFAULT_MESSENGER_TEMPLATES: readonly MessengerTemplateRecord[] = [
  {
    id: 'repair_accepted',
    title: 'Принят в ремонт',
    context: 'repair',
    body: 'Здравствуйте, {clientName}! Устройство {model} принято в ремонт (заказ №{orderNumber}). Сообщим сразу после диагностики.',
  },
  {
    id: 'repair_ready',
    title: 'Ремонт готов',
    context: 'repair',
    body: 'Здравствуйте, {clientName}! Ваш {model} (заказ №{orderNumber}) готов к выдаче. Сумма к оплате: {sum} ₽. Ждём вас в {storeName}!',
  },
  {
    id: 'repair_diag_approval',
    title: 'Согласование диагностики',
    context: 'repair',
    body: 'Здравствуйте, {clientName}! По вашему {model} (заказ №{orderNumber}) завершена диагностика. Стоимость ремонта: {sum} ₽. Подскажите, запускаем в работу?',
  },
  {
    id: 'preorder_arrived',
    title: 'Предзаказ приехал',
    context: 'preorder',
    body: 'Здравствуйте, {clientName}! Ваш {model} по предзаказу №{orderNumber} приехал и ждёт вас в {storeName}. Остаток к доплате: {remainingSum} ₽',
  },
  {
    id: 'general_client',
    title: 'Общее сообщение клиенту',
    context: 'all',
    body: 'Здравствуйте, {clientName}! Пишем вам из {storeName}.',
  },
];

/**
 * Очищает и нормализует российский номер телефона (+7 (999) 123-45-67, 89991234567, 9991234567)
 * в международный формат без плюса: "79991234567".
 * Возвращает null, если номер пустой или некорректный.
 */
export function normalizeMessengerPhone(rawPhone: string | null | undefined): string | null {
  if (!rawPhone) return null;
  const digits = String(rawPhone).replace(/\D+/g, '');
  if (!digits) return null;

  if (digits.length === 11 && digits.startsWith('8')) {
    return `7${digits.slice(1)}`;
  }
  if (digits.length === 11 && digits.startsWith('7')) {
    return digits;
  }
  if (digits.length === 10) {
    return `7${digits}`;
  }
  if (digits.length >= 11 && digits.length <= 15) {
    return digits;
  }
  return null;
}

export function buildWhatsAppLink(
  rawPhone: string | null | undefined,
  message: string,
): string | null {
  const normalized = normalizeMessengerPhone(rawPhone);
  if (!normalized) return null;
  const cleanText = message.trim();
  const query = cleanText ? `?text=${encodeURIComponent(cleanText)}` : '';
  return `https://wa.me/${normalized}${query}`;
}

export function buildTelegramPhoneLink(rawPhone: string | null | undefined): string | null {
  const normalized = normalizeMessengerPhone(rawPhone);
  if (!normalized) return null;
  return `https://t.me/+${normalized}`;
}

function formatSumPlaceholder(rawSum: number | string | null | undefined): string {
  if (rawSum == null || rawSum === '') return '0';
  if (typeof rawSum === 'number') {
    if (!Number.isFinite(rawSum)) return '0';
    return new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 })
      .format(rawSum)
      .replace(/\u00a0|\u202f/g, ' ');
  }
  const cleaned = String(rawSum).replace(/\s*₽\s*$/i, '').trim();
  return cleaned || '0';
}

export function renderMessengerTemplate(
  templateBody: string,
  vars: MessengerTemplateVariables,
): string {
  const rawName = (vars.clientName ?? '').trim();
  const hasRealName = Boolean(rawName && rawName.toLowerCase() !== 'без имени');
  const safeModel = (vars.model ?? '').trim() || 'устройство';
  const safeOrder = String(vars.orderNumber ?? '').trim() || '—';
  const safeSum = formatSumPlaceholder(vars.sum);
  const safeRemainingSum = formatSumPlaceholder(vars.remainingSum ?? vars.sum);
  const safeStore = (vars.storeName ?? '').trim() || 'iCase';

  let out = templateBody;
  if (!hasRealName) {
    out = out
      .replace(/,\s*\{(?:clientName|name)\}/g, '')
      .replace(/\{(?:clientName|name)\}/g, 'клиент');
  } else {
    out = out.replace(/\{(?:clientName|name)\}/g, rawName);
  }

  return out
    .replace(/\{(?:model|device)\}/g, safeModel)
    .replace(/\{(?:orderNumber|orderNum)\}/g, safeOrder)
    .replace(/\{remainingSum\}/g, safeRemainingSum)
    .replace(/\{(?:sum|amount)\}/g, safeSum)
    .replace(/\{(?:storeName|store)\}/g, safeStore);
}

export function loadMessengerTemplates(): MessengerTemplateRecord[] {
  if (typeof window === 'undefined') {
    return DEFAULT_MESSENGER_TEMPLATES.map((t) => ({ ...t }));
  }

  try {
    const raw = window.localStorage.getItem(MESSENGER_TEMPLATES_STORAGE_KEY);
    if (!raw) {
      const defaults = DEFAULT_MESSENGER_TEMPLATES.map((t) => ({ ...t }));
      window.localStorage.setItem(MESSENGER_TEMPLATES_STORAGE_KEY, JSON.stringify(defaults));
      return defaults;
    }

    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return DEFAULT_MESSENGER_TEMPLATES.map((t) => ({ ...t }));
    }

    const byId = new Map<string, string>();
    for (const item of parsed) {
      if (item && typeof item === 'object') {
        const rec = item as Record<string, unknown>;
        if (typeof rec.id === 'string' && typeof rec.body === 'string' && rec.body.trim()) {
          byId.set(rec.id, rec.body);
        }
      }
    }

    return DEFAULT_MESSENGER_TEMPLATES.map((def) => ({
      ...def,
      body: byId.get(def.id) ?? def.body,
    }));
  } catch {
    return DEFAULT_MESSENGER_TEMPLATES.map((t) => ({ ...t }));
  }
}

export function saveMessengerTemplates(templates: MessengerTemplateRecord[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(MESSENGER_TEMPLATES_STORAGE_KEY, JSON.stringify(templates));
  } catch {
    // ignore storage quota errors
  }
}

export function resetMessengerTemplates(): MessengerTemplateRecord[] {
  const defaults = DEFAULT_MESSENGER_TEMPLATES.map((t) => ({ ...t }));
  saveMessengerTemplates(defaults);
  return defaults;
}

export async function copyTextToClipboardSafe(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // fallback ниже
    }
  }

  if (typeof document === 'undefined') return false;
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', 'true');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    ta.style.pointerEvents = 'none';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}
