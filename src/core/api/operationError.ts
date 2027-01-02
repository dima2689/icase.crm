export function mapBackendError(err: unknown, context?: string): Error {
  const raw = err as {
    message?: string;
    error_description?: string;
    details?: string;
    code?: string;
    status?: number;
  } | null;
  const msg = String(raw?.message || raw?.error_description || raw?.details || err || 'Ошибка запроса');

  if (/Invalid login credentials/i.test(msg)) return new Error('Неверный email или пароль');
  if (/Email not confirmed/i.test(msg)) return new Error('Подтвердите email по ссылке из письма');
  if (raw?.code === '42501' && msg.startsWith('Операция запрещена')) return new Error(msg);
  if (/JWT|not authenticated/i.test(msg) || raw?.status === 401 || raw?.status === 403) {
    return new Error('Сессия истекла или нет доступа. Войдите снова');
  }
  if (/row-level security|permission denied/i.test(msg)) {
    return new Error(`Недостаточно прав для операции${context ? ` (${context})` : ''}`);
  }
  if (/duplicate key.*customers_phone/i.test(msg)) {
    return new Error('Клиент с таким телефоном уже есть в базе');
  }
  if (/duplicate key.*(sku|barcode|serial|imei)/i.test(msg)) {
    return new Error('Устройство с таким IMEI или штрихкодом уже числится в базе');
  }
  if (/duplicate key.*one_open_shift/i.test(msg)) {
    return new Error('На выбранной точке уже открыта смена');
  }
  if (/Failed to fetch|NetworkError|Load failed|timed? ?out|Превышено время ожидания/i.test(msg)) {
    return new Error('Нет связи с сервером базы данных. Проверьте интернет');
  }
  return new Error(msg);
}

// Use translated API messages and keep the action-specific fallback for unknown rejections.
export function operationErrorMessage(error: unknown, fallback: string): string {
  if (error == null || typeof error !== 'object') return fallback;
  const raw = error as { message?: unknown; error_description?: unknown; status?: unknown };
  if (raw.status !== 401 && raw.status !== 403 &&
      ![raw.message, raw.error_description].some(v => typeof v === 'string' && v.trim())) return fallback;
  const message = mapBackendError(error).message.trim();
  if (/Bearer\s+|eyJ[\w-]{10,}\.|(?:password|device_pass|access_token|refresh_token|apikey)\s*["']?\s*[:=]/i.test(message)) {
    return fallback;
  }
  return message || fallback;
}
