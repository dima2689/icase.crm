import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { mapBackendError, supabase, supabaseConfig } from './client';
import type { SalePaymentPayload } from './types';

export interface WooSyncLogItem {
  id: string;
  at: string;
  direction: 'CRM→WC' | 'WC→CRM';
  event: string;
  status: 'OK' | 'ERROR';
  details: string;
}

export interface WooUnmatchedProductItem {
  crmId: string;
  productId: string;
  kind: 'product' | 'unit';
  name: string;
  sku: string;
  price: number;
  qty: number;
  reason: 'empty_sku' | 'not_found_in_wc';
}

export interface SiteOrderRecord {
  id: string;
  woo_id: number | null;
  num: string;
  status: 'new' | 'confirmed' | 'done' | 'cancelled';
  woo_status: string | null;
  name: string | null;
  phone: string | null;
  total: number;
  paid: boolean;
  problems: string | null;
  items: Array<{
    product_id?: string | null;
    unit_id?: string | null;
    name?: string;
    sku?: string;
    qty?: number;
    price?: number;
    problem?: string | null;
  }>;
  created_at: string;
}

export interface WooAdminStateResponse {
  ok: boolean;
  config: {
    siteUrl: string;
    hasConsumerKey: boolean;
    hasConsumerSecret: boolean;
    hasWebhookSecret: boolean;
    consumerKeyPreview: string;
    webhookSecretPreview: string;
    isConfigured: boolean;
    syncEnabled: boolean;
    ordersEnabled: boolean;
    source: 'crm_settings' | 'env' | 'mixed' | 'unconfigured';
    lastSyncAt: string | null;
    lastError: string | null;
  };
  linkedCount: number;
  unmatchedItems: WooUnmatchedProductItem[];
  unmatchedTotal: number;
  recentOrders: SiteOrderRecord[];
  logs: WooSyncLogItem[];
}

export interface WooTestConnectionResult {
  ok: boolean;
  wcVersion?: string;
  wpVersion?: string;
  storeCurrency?: string;
  note?: string;
  error?: string;
}

export interface WooFullSyncResult {
  ok: boolean;
  totalChecked: number;
  matchedCount: number;
  updatedCount: number;
  unmatchedCount: number;
  unmatchedItems: WooUnmatchedProductItem[];
  errors: string[];
  logs: WooSyncLogItem[];
}

/**
 * Вычисляет готовый публичный URL вебхука заказов для вставки в админку WordPress / WooCommerce.
 */
export function resolveWooWebhookEndpointUrl(): string {
  if (typeof window !== 'undefined' && window.location.origin) {
    const origin = window.location.origin.replace(/\/+$/, '');
    if (!origin.includes('localhost') && !origin.includes('127.0.0.1')) {
      return `${origin}/api/webhooks/woocommerce/order`;
    }
  }
  if (supabaseConfig.url && supabaseConfig.isConfigured) {
    return `${supabaseConfig.url.replace(/\/+$/, '')}/api/webhooks/woocommerce/order`;
  }
  return 'https://crm.icase-dzr.ru/api/webhooks/woocommerce/order';
}

async function invokeSiteSyncFunction<T>(payload: Record<string, unknown>): Promise<T> {
  if (!supabaseConfig.isConfigured) {
    throw new Error('Сервер API не настроен в текущей среде');
  }
  const { data, error } = await supabase.functions.invoke('site-sync', {
    body: payload,
  });
  if (error) {
    throw new Error(error.message || 'Не удалось выполнить запрос к сервису синхронизации');
  }
  if (data && typeof data === 'object' && 'error' in data && !(data as { ok?: boolean }).ok) {
    throw new Error(String((data as { error?: unknown }).error || 'Ошибка синхронизации WooCommerce'));
  }
  return data as T;
}

/**
 * Полностью неблокирующий фоновый триггер синхронизации CRM → WooCommerce.
 * Никогда не задерживает кассу или склад и тихо игнорирует отсутствие ключей WC_* или недоступность сайта.
 */
export function triggerWooSyncInBackground(params: {
  reason: 'receiving' | 'pos_sale' | 'pos_refund' | 'price_change' | 'order_complete' | 'order_cancel'
  | 'site_publication'
  | 'stock_change';
  productIds?: string[];
  wcOrderId?: number | string | null;
  orderStatus?: 'completed' | 'cancelled';
}): void {
  if (!supabaseConfig.isConfigured) return;

  window.setTimeout(() => {
    void supabase.functions
      .invoke('site-sync', {
        body: {
          action: 'woo_background_trigger',
          reason: params.reason,
          productIds: params.productIds ?? [],
          wcOrderId: params.wcOrderId ?? undefined,
          orderStatus: params.orderStatus ?? undefined,
        },
      })
      .catch(() => {
        // Ошибки внешнего сайта не должны влиять на работу кассы или появляться в консоли кассира
      });
  }, 20);
}

export async function fetchWooAdminState(): Promise<WooAdminStateResponse> {
  if (!supabaseConfig.isConfigured) {
    return {
      ok: true,
      config: {
        siteUrl: '',
        hasConsumerKey: false,
        hasConsumerSecret: false,
        hasWebhookSecret: false,
        consumerKeyPreview: '',
        webhookSecretPreview: '',
        isConfigured: false,
        syncEnabled: false,
        ordersEnabled: false,
        source: 'unconfigured',
        lastSyncAt: null,
        lastError: null,
      },
      linkedCount: 0,
      unmatchedItems: [],
      unmatchedTotal: 0,
      recentOrders: [],
      logs: [],
    };
  }
  return invokeSiteSyncFunction<WooAdminStateResponse>({ action: 'woo_get_admin_state' });
}

export async function saveWooSettings(input: {
  siteUrl: string;
  consumerKey?: string;
  consumerSecret?: string;
  webhookSecret?: string;
  syncEnabled: boolean;
  ordersEnabled: boolean;
}): Promise<{ ok: boolean }> {
  return invokeSiteSyncFunction<{ ok: boolean }>({
    action: 'woo_save_settings',
    ...input,
  });
}

export async function testWooConnection(input?: {
  siteUrl?: string;
  consumerKey?: string;
  consumerSecret?: string;
}): Promise<WooTestConnectionResult> {
  if (!supabaseConfig.isConfigured) {
    return { ok: false, error: 'Сервер API не подключён' };
  }
  const { data, error } = await supabase.functions.invoke('site-sync', {
    body: {
      action: 'woo_test_connection',
      ...(input ?? {}),
    },
  });
  if (error) {
    return { ok: false, error: error.message };
  }
  return (data ?? { ok: false, error: 'Пустой ответ сервиса' }) as WooTestConnectionResult;
}

export async function runFullWooSyncNow(): Promise<WooFullSyncResult> {
  return invokeSiteSyncFunction<WooFullSyncResult>({
    action: 'woo_sync_all_now',
  });
}

export async function updateProductSkuOrPrice(input: {
  productId: string;
  sku?: string;
  price?: number;
}): Promise<void> {
  const patch: Record<string, unknown> = {};
  if (input.sku !== undefined) {
    patch.sku = input.sku.trim() || null;
  }
  if (input.price !== undefined && input.price >= 0) {
    patch.price = input.price;
  }
  const { error } = await supabase.from('products').update(patch).eq('id', input.productId);
  if (error) throw mapBackendError(error, 'products');

  triggerWooSyncInBackground({
    reason: 'price_change',
    productIds: [input.productId],
  });
}

export async function fetchPendingSiteOrders(): Promise<SiteOrderRecord[]> {
  if (!supabaseConfig.isConfigured) return [];
  const { data, error } = await supabase
    .from('site_orders')
    .select('id,woo_id,num,status,woo_status,name,phone,total,paid,problems,items,created_at')
    .in('status', ['new', 'confirmed'])
    .order('created_at', { ascending: false })
    .limit(30);
  if (error || !Array.isArray(data)) return [];
  return data as unknown as SiteOrderRecord[];
}

export async function completeSiteOrderAtPos(input: {
  orderId: string;
  wooId: number | null;
  payments: SalePaymentPayload[];
}): Promise<string> {
  const { data, error } = await supabase.rpc('site_order_complete', {
    p_id: input.orderId,
    p_payments: input.payments,
  });
  if (error) throw mapBackendError(error, 'site_order_complete');

  // Асинхронно отправляем PUT /wp-json/wc/v3/orders/{wc_order_id} со статусом completed
  triggerWooSyncInBackground({
    reason: 'order_complete',
    wcOrderId: input.wooId,
    orderStatus: 'completed',
  });

  return String(data ?? '');
}

export async function cancelSiteOrderInCrm(input: {
  orderId: string;
  wooId: number | null;
  reason?: string;
}): Promise<void> {
  const { error } = await supabase.rpc('site_order_cancel', {
    p_id: input.orderId,
    p_reason: input.reason ?? 'Отменён в CRM',
  });
  if (error) throw mapBackendError(error, 'site_order_cancel');

  triggerWooSyncInBackground({
    reason: 'order_cancel',
    wcOrderId: input.wooId,
    orderStatus: 'cancelled',
  });
}

/* ── TanStack Query Hooks ── */

export function useWooAdminState(enabled = true) {
  return useQuery({
    queryKey: ['wooAdminState'],
    queryFn: fetchWooAdminState,
    enabled,
    staleTime: 15_000,
  });
}

export function useSaveWooSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: saveWooSettings,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['wooAdminState'] });
    },
  });
}

export function useTestWooConnection() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: testWooConnection,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['wooAdminState'] });
    },
  });
}

export function useRunFullWooSync() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: runFullWooSyncNow,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['stock'] });
      void queryClient.invalidateQueries({ queryKey: ['stockList'] });
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['wooAdminState'] });
    },
  });
}

export function useUpdateProductSkuOrPrice() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: updateProductSkuOrPrice,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['wooAdminState'] });
      void queryClient.invalidateQueries({ queryKey: ['stock'] });
      void queryClient.invalidateQueries({ queryKey: ['stockList'] });
      void queryClient.invalidateQueries({ queryKey: ['posCatalog'] });
    },
  });
}

export function usePendingSiteOrders(enabled = true) {
  return useQuery({
    queryKey: ['siteOrders', 'pending'],
    queryFn: fetchPendingSiteOrders,
    enabled,
    staleTime: 20_000,
    refetchInterval: 45_000,
  });
}

export function useCompleteSiteOrder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: completeSiteOrderAtPos,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['siteOrders'] });
      void queryClient.invalidateQueries({ queryKey: ['wooAdminState'] });
      void queryClient.invalidateQueries({ queryKey: ['posCatalog'] });
      void queryClient.invalidateQueries({ queryKey: ['stock'] });
      void queryClient.invalidateQueries({ queryKey: ['stockList'] });
      void queryClient.invalidateQueries({ queryKey: ['shift'] });
      void queryClient.invalidateQueries({ queryKey: ['shifts'] });
      void queryClient.invalidateQueries({ queryKey: ['receipts'] });
    },
  });
}

export function useCancelSiteOrder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: cancelSiteOrderInCrm,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['siteOrders'] });
      void queryClient.invalidateQueries({ queryKey: ['wooAdminState'] });
      void queryClient.invalidateQueries({ queryKey: ['posCatalog'] });
      void queryClient.invalidateQueries({ queryKey: ['stock'] });
      void queryClient.invalidateQueries({ queryKey: ['stockList'] });
    },
  });
}
