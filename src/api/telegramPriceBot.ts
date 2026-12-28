import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase, supabaseConfig } from './client';

export const TG_PRICE_BOT_API_BASE = '/telegram-price-bot/api/';

export const TG_BOT_BRAND_LABELS: Readonly<Record<string, string>> = {
  apple: 'Apple',
  samsung: 'Samsung',
  pixel: 'Google Pixel',
  dyson: 'Dyson',
  xiaomi: 'Xiaomi',
  honor: 'Honor',
  huawei: 'Huawei',
  vivo: 'Vivo',
  oneplus: 'OnePlus',
  sony: 'Sony',
};

export const TG_BOT_PHASE_LABELS: Readonly<Record<string, string>> = {
  starting: 'Запуск',
  reading: 'Чтение IPRO',
  publishing: 'Публикация',
  waiting: 'Работает',
  paused: 'Пауза',
  error: 'Повтор проверки',
};

export const TG_BOT_PRICE_LEVELS: ReadonlyArray<number | null> = [
  10_000,
  30_000,
  60_000,
  100_000,
  null,
];

export interface TgBotMarkupTier {
  up_to: number | null;
  markup_percent: number;
}

export interface TgBotPricingConfig {
  delivery_rub: number;
  min_profit_rub: number;
  fee_percent: number;
  tiers: TgBotMarkupTier[];
}

export interface TgBotSettingsPayload {
  paused: boolean;
  interval_seconds: number;
  pricing: TgBotPricingConfig;
}

export interface TgBotEventEntry {
  event: string;
  at: string;
  pages?: number;
}

export interface TgBotStatusResponse {
  source: string;
  target: string;
  status: {
    phase: string;
    counts?: Record<string, number>;
    pages?: number | null;
    last_success?: string | null;
    next_at?: string | null;
    source_complete?: boolean | null;
  };
  settings: TgBotSettingsPayload;
  events: TgBotEventEntry[];
}

export interface TgRequestsStatusResponse {
  pending: number;
  delivered: number;
  sync?: {
    last_error?: string | null;
    last_request_error?: string | null;
    last_success?: string | null;
    crm_counts?: Record<string, number>;
  };
  recent: Array<{ id: string; num: string; at: number }>;
  photos?: Array<{ id: string; title: string; count: number }>;
}

export interface TgBotRequestItem {
  ext_id: string;
  num?: string;
  title?: string;
  kind?: 'trade_in' | 'preorder' | string;
  status?: string;
  created_at?: string;
  estimate?: number | null;
  final_estimate?: number | null;
  name?: string;
  phone?: string;
}

export interface TgRequestsListResponse {
  rows: TgBotRequestItem[];
  pending_rows?: TgBotRequestItem[];
  crm_available: boolean;
  more: boolean;
}

export interface TgSmartCompetitorOffer {
  shop: string;
  price: number;
  checked_at?: string;
}

export interface TgSmartRow {
  sku: string;
  name: string;
  brand: string;
  fresh: boolean;
  cost: number | null;
  floor: number | null;
  retail: number | null;
  recommended: number | null;
  source_at?: string | null;
  competitors: TgSmartCompetitorOffer[];
  rules: [string, string, string];
  rule?: string | null;
}

export interface TgSmartSettings {
  competitive: boolean;
  undercut: number;
  rules: Record<string, number>;
}

export interface TgSmartStatusResponse {
  rows: TgSmartRow[];
  settings: TgSmartSettings;
  alerts: Array<{ name: string; was: number; now: number }>;
}

export interface TgSmartHistoryResponse {
  history: Array<{ at: string; cost: number; retail: number }>;
}

export interface TgTradeInRules {
  enabled: boolean;
  retail_percent: number;
  min_profit_rub: number;
  retail_reserve_rub: number;
  reference_percent: number;
  single_reference_percent: number;
  reference_reserve_rub: number;
  good_discount_pct: number;
  reference_good_discount_pct: number;
  battery_85_discount_pct: number;
}

export interface TgTradeInSourceOffer {
  price: number;
  kind: 'retail_catalog' | 'buyback_reference' | 'manual' | string;
  sim?: string;
  battery?: number | null;
  good_price?: number | null;
  fresh?: boolean;
  checked_at?: string;
}

export interface TgTradeInRow {
  key: string;
  model: string;
  memory: number;
  generation: number;
  automatic: number | null;
  effective: number | null;
  manual: number | null;
  kind?: string | null;
  sources: Record<string, TgTradeInSourceOffer[]>;
}

export interface TgTradeInSourceHealth {
  count?: number;
  error?: string | null;
  checked_at?: string | null;
  pages?: Record<string, { checked_at?: string }>;
}

export interface TgTradeInSettingsPayload {
  revision?: number;
  rules: TgTradeInRules;
  overrides: Record<string, number>;
}

export interface TgTradeInStatusResponse {
  rows: TgTradeInRow[];
  sources: Record<string, string>;
  source_status: Record<string, TgTradeInSourceHealth>;
  settings: TgTradeInSettingsPayload;
  refreshing?: boolean;
}

export interface TgAdvancedModelSettings {
  model_percent: Record<string, number>;
  battery_cost: Record<string, number>;
  repair_cost: Record<string, number>;
}

export interface TgAdvancedStatusResponse {
  models: string[];
  settings: TgAdvancedModelSettings;
}

export interface TgInsightsStatusResponse {
  totals: {
    tradein_open?: number;
    tradein_result?: number;
    tradein_request?: number;
    order_request?: number;
    order_result?: number;
  };
  history_points: number;
  models: Array<{ model: string; memory: number; calculations: number }>;
  buy_models: Array<{ model: string; views: number }>;
  crm: Record<string, number>;
  engagement?: {
    active_watches?: number;
    sent?: number;
    sent_reminders?: number;
  };
}

export interface TgInsightsHistoryResponse {
  liquidity_signal: string;
  coverage: string;
  calculations_30d: number;
  requests_30d: number;
  sold_180d?: number | null;
  in_stock?: number | null;
  median_days?: number | null;
  potential_spread: number | null;
  history: Array<{
    at: string;
    retail: number | null;
    buyback: number | null;
    estimate: number | null;
    sources: number;
    offers: number;
  }>;
}

export interface TgMarketingPromoEntry {
  discount_rub: number;
  limit: number;
  enabled: boolean;
}

export interface TgMarketingStatusResponse {
  settings: {
    deals_enabled: boolean;
    codes: Record<string, TgMarketingPromoEntry>;
  };
  stats: {
    referral_links: number;
    referred: number;
    referred_requests: number;
    promos: Array<{ code: string; uses: number }>;
  };
}

export class TelegramPriceBotUnavailableError extends Error {
  readonly isServiceUnavailable = true;
  readonly statusCode: number;

  constructor(message: string, statusCode = 503) {
    super(message);
    this.name = 'TelegramPriceBotUnavailableError';
    this.statusCode = statusCode;
  }
}

export function isTelegramPriceBotUnavailableError(
  err: unknown,
): err is TelegramPriceBotUnavailableError {
  return (
    err instanceof TelegramPriceBotUnavailableError ||
    Boolean(
      err &&
        typeof err === 'object' &&
        (err as { isServiceUnavailable?: unknown }).isServiceUnavailable === true,
    )
  );
}

let customBotFetcherForTests: typeof fetch | null = null;

export function setTelegramPriceBotFetcherForTests(fetcher: typeof fetch | null): void {
  customBotFetcherForTests = fetcher;
}

// Ограничиваем параллелизм запросов к Python-сервису /telegram-price-bot/api/* (не более 2 одновременно),
// чтобы исключить обрывы чтения JSON ("Unexpected end of JSON input") на тяжёлых срезах tradein/status.
const MAX_CONCURRENT_REQUESTS = 2;
let activeRequests = 0;
const waitQueue: Array<() => void> = [];

async function withBotConcurrencyGate<T>(fn: () => Promise<T>): Promise<T> {
  if (activeRequests >= MAX_CONCURRENT_REQUESTS) {
    await new Promise<void>((resolve) => {
      waitQueue.push(resolve);
    });
  }
  activeRequests += 1;
  try {
    return await fn();
  } finally {
    activeRequests = Math.max(0, activeRequests - 1);
    const next = waitQueue.shift();
    if (next) next();
  }
}

async function resolveBotAccessToken(): Promise<string> {
  try {
    const { data } = await supabase.auth.getSession();
    if (data?.session?.access_token) {
      return data.session.access_token;
    }
  } catch {
    // fallback handled below
  }
  if (customBotFetcherForTests) {
    return 'test-owner-jwt';
  }
  if (!supabaseConfig.isConfigured) {
    throw new TelegramPriceBotUnavailableError(
      'Сервис Telegram-бота активен только при подключении к серверу iCase CRM.',
      503,
    );
  }
  throw new Error('Сессия CRM истекла — обновите страницу или войдите повторно.');
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export async function callTgPriceBotApi<T>(
  subpath: string,
  body?: Record<string, unknown>,
): Promise<T> {
  const token = await resolveBotAccessToken();
  const fetcher: typeof fetch =
    customBotFetcherForTests ?? ((input, init) => globalThis.fetch(input, init));
  const cleanPath = subpath.replace(/^\/+/, '');
  const url = `${TG_PRICE_BOT_API_BASE}${cleanPath}`;
  const isGet = body === undefined;
  const maxAttempts = isGet ? 3 : 2;

  return withBotConcurrencyGate(async () => {
    let lastError: unknown = null;

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      if (attempt > 0) {
        await sleepMs(attempt === 1 ? 500 : 1200);
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 28_000);

      try {
        const res = await fetcher(url, {
          method: isGet ? 'GET' : 'POST',
          headers: {
            Accept: 'application/json',
            Authorization: `Bearer ${token}`,
            ...(isGet ? {} : { 'Content-Type': 'application/json' }),
          },
          body: isGet ? undefined : JSON.stringify(body),
          cache: 'no-store',
          credentials: 'same-origin',
          signal: controller.signal,
        });

        const contentType = (res.headers.get('content-type') || '').toLowerCase();
        const rawText = await res.text();
        const trimmed = rawText.trim();

        // Если локальный dev-сервер или SPA вернули index.html вместо прокси /telegram-price-bot/api/*
        if (
          contentType.includes('text/html') ||
          /^<!doctype\s+html/i.test(trimmed) ||
          /^<html/i.test(trimmed)
        ) {
          throw new TelegramPriceBotUnavailableError(
            'Прокси сервиса /telegram-price-bot/api/* не подключён в текущем окружении.',
            res.status || 404,
          );
        }

        // Пустой или оборванный ответ прокси (502 / 503 / 504 / обрыв на 10с) — повторяем автоматически
        if (!trimmed) {
          if (res.status === 404) {
            throw new TelegramPriceBotUnavailableError(
              'Маршрут /telegram-price-bot/api/* не найден на сервере.',
              404,
            );
          }
          lastError = new Error(
            `Сервис бота вернул пустой ответ (HTTP ${res.status || 502}). Повторите запрос.`,
          );
          if (attempt + 1 < maxAttempts) continue;
          throw lastError;
        }

        let parsed: Record<string, unknown>;
        try {
          parsed = JSON.parse(trimmed) as Record<string, unknown>;
        } catch {
          // Оборванный JSON ("Unexpected end of JSON input") при пиковой нагрузке — делаем чистый ретрай
          lastError = new Error(
            'Ответ сервиса Telegram-бота оборвался при передаче — нажмите «Обновить».',
          );
          if (attempt + 1 < maxAttempts) continue;
          throw lastError;
        }

        if (!res.ok) {
          const errMsg =
            typeof parsed.error === 'string' && parsed.error.trim()
              ? parsed.error.trim()
              : `Ошибка сервиса Telegram-бота (HTTP ${res.status})`;
          if ((res.status === 502 || res.status === 503 || res.status === 504) && attempt + 1 < maxAttempts) {
            lastError = new Error(errMsg);
            continue;
          }
          throw new Error(errMsg);
        }

        return parsed as unknown as T;
      } catch (err) {
        if (isTelegramPriceBotUnavailableError(err)) {
          throw err;
        }
        const isAbort =
          err instanceof DOMException &&
          (err.name === 'AbortError' || err.name === 'TimeoutError');
        const isNetwork =
          isAbort ||
          (err instanceof TypeError && /fetch|network/i.test(err.message));

        lastError = isAbort
          ? new Error('Превышено время ожидания ответа от сервиса Telegram-бота.')
          : err;

        if (isNetwork && attempt + 1 < maxAttempts) {
          continue;
        }
        throw lastError;
      } finally {
        clearTimeout(timer);
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new Error('Не удалось связаться с сервисом Telegram-бота.');
  });
}

export async function fetchTgRequestPhotoObjectUrl(
  requestId: string,
  index: number,
): Promise<string | null> {
  const token = await resolveBotAccessToken();
  const fetcher: typeof fetch =
    customBotFetcherForTests ?? ((input, init) => globalThis.fetch(input, init));

  return withBotConcurrencyGate(async () => {
    const res = await fetcher(`${TG_PRICE_BOT_API_BASE}requests/photo`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ id: requestId, index }),
      cache: 'no-store',
      credentials: 'same-origin',
    });
    if (!res.ok) return null;
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (!ct.startsWith('image/')) return null;
    const blob = await res.blob();
    return URL.createObjectURL(blob);
  });
}

export function formatMskDateTime(isoOrEpoch: string | number | null | undefined): string {
  if (isoOrEpoch == null || isoOrEpoch === '') return '—';
  const d = new Date(isoOrEpoch);
  if (Number.isNaN(d.getTime())) return '—';
  return (
    d.toLocaleString('ru-RU', {
      timeZone: 'Europe/Moscow',
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }) + ' МСК'
  );
}

export function formatBotMemoryLabel(memoryGb: number): string {
  if (!Number.isFinite(memoryGb) || memoryGb <= 0) return '—';
  return memoryGb >= 1024 ? `${memoryGb / 1024} TB` : `${memoryGb} GB`;
}

/* ── TanStack Query Hooks ─────────────────────────────────────────────────── */

export function useTgBotStatus(enabled = true) {
  return useQuery({
    queryKey: ['tgPriceBot', 'status'],
    queryFn: () => callTgPriceBotApi<TgBotStatusResponse>('status'),
    enabled,
    staleTime: 15_000,
    refetchInterval: enabled ? 25_000 : false,
    retry: false,
  });
}

export function useTgRequestsStatus(enabled = true) {
  return useQuery({
    queryKey: ['tgPriceBot', 'requestsStatus'],
    queryFn: () => callTgPriceBotApi<TgRequestsStatusResponse>('requests/status'),
    enabled,
    staleTime: 15_000,
    refetchInterval: enabled ? 30_000 : false,
    retry: false,
  });
}

export function useTgRequestsList(
  params: { page: number; kind: string; status: string; q: string },
  enabled = true,
) {
  return useQuery({
    queryKey: ['tgPriceBot', 'requestsList', params.page, params.kind, params.status, params.q],
    queryFn: () =>
      callTgPriceBotApi<TgRequestsListResponse>('requests/list', {
        page: params.page,
        kind: params.kind,
        status: params.status,
        q: params.q.slice(0, 100),
      }),
    enabled,
    staleTime: 10_000,
    retry: false,
  });
}

export function useTgSmartStatus(enabled = true) {
  return useQuery({
    queryKey: ['tgPriceBot', 'smartStatus'],
    queryFn: () => callTgPriceBotApi<TgSmartStatusResponse>('smart/status'),
    enabled,
    staleTime: 20_000,
    retry: false,
  });
}

export function useTgTradeInStatus(enabled = true) {
  return useQuery({
    queryKey: ['tgPriceBot', 'tradeinStatus'],
    queryFn: () => callTgPriceBotApi<TgTradeInStatusResponse>('tradein/status'),
    enabled,
    staleTime: 25_000,
    retry: false,
  });
}

export function useTgAdvancedStatus(enabled = true) {
  return useQuery({
    queryKey: ['tgPriceBot', 'advancedStatus'],
    queryFn: () => callTgPriceBotApi<TgAdvancedStatusResponse>('advanced/status'),
    enabled,
    staleTime: 30_000,
    retry: false,
  });
}

export function useTgInsightsStatus(enabled = true) {
  return useQuery({
    queryKey: ['tgPriceBot', 'insightsStatus'],
    queryFn: () => callTgPriceBotApi<TgInsightsStatusResponse>('insights/status'),
    enabled,
    staleTime: 30_000,
    retry: false,
  });
}

export function useTgInsightsHistory(modelKey: string, enabled = true) {
  return useQuery({
    queryKey: ['tgPriceBot', 'insightsHistory', modelKey],
    queryFn: () =>
      callTgPriceBotApi<TgInsightsHistoryResponse>('insights/history', { key: modelKey }),
    enabled: Boolean(enabled && modelKey),
    staleTime: 30_000,
    retry: false,
  });
}

export function useTgMarketingStatus(enabled = true) {
  return useQuery({
    queryKey: ['tgPriceBot', 'marketingStatus'],
    queryFn: () => callTgPriceBotApi<TgMarketingStatusResponse>('marketing/status'),
    enabled,
    staleTime: 25_000,
    retry: false,
  });
}

export function useSaveTgBotSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: TgBotSettingsPayload) =>
      callTgPriceBotApi<{ settings: TgBotSettingsPayload }>('settings', payload as unknown as Record<string, unknown>),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['tgPriceBot', 'status'] });
      void qc.invalidateQueries({ queryKey: ['tgPriceBot', 'smartStatus'] });
    },
  });
}

export function useTriggerTgBotRefresh() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => callTgPriceBotApi<Record<string, unknown>>('refresh', {}),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['tgPriceBot', 'status'] });
    },
  });
}

export function useTriggerTgRequestsSync() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => callTgPriceBotApi<Record<string, unknown>>('requests/sync', {}),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['tgPriceBot', 'requestsStatus'] });
      void qc.invalidateQueries({ queryKey: ['tgPriceBot', 'requestsList'] });
    },
  });
}

export function useSaveTgSmartSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (settings: TgSmartSettings) =>
      callTgPriceBotApi<{ settings: TgSmartSettings }>(
        'smart/settings',
        settings as unknown as Record<string, unknown>,
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['tgPriceBot', 'smartStatus'] });
      void qc.invalidateQueries({ queryKey: ['tgPriceBot', 'status'] });
    },
  });
}

export function useSaveTgTradeInSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: TgTradeInSettingsPayload) =>
      callTgPriceBotApi<{ settings: TgTradeInSettingsPayload }>(
        'tradein/settings',
        payload as unknown as Record<string, unknown>,
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['tgPriceBot', 'tradeinStatus'] });
    },
  });
}

export function useTriggerTgTradeInRefresh() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => callTgPriceBotApi<Record<string, unknown>>('tradein/refresh', {}),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['tgPriceBot', 'tradeinStatus'] });
    },
  });
}

export function useSaveTgAdvancedSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (settings: TgAdvancedModelSettings) =>
      callTgPriceBotApi<{ settings: TgAdvancedModelSettings }>(
        'advanced/settings',
        settings as unknown as Record<string, unknown>,
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['tgPriceBot', 'advancedStatus'] });
      void qc.invalidateQueries({ queryKey: ['tgPriceBot', 'tradeinStatus'] });
    },
  });
}

export function useSaveTgMarketingSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (settings: TgMarketingStatusResponse['settings']) =>
      callTgPriceBotApi<Record<string, unknown>>(
        'marketing/settings',
        settings as unknown as Record<string, unknown>,
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['tgPriceBot', 'marketingStatus'] });
    },
  });
}
