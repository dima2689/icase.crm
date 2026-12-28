import { Buffer } from "node:buffer";
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

export const MAX_WOO_SYNC_LOGS = 50;

export interface WooApiTransport {
  get<T = any>(endpoint: string, params?: Record<string, string | number | boolean>): Promise<T>;
  post<T = any>(endpoint: string, data: unknown): Promise<T>;
  put<T = any>(endpoint: string, data: unknown): Promise<T>;
}

export interface WooResolvedConfig {
  siteUrl: string;
  consumerKey: string;
  consumerSecret: string;
  webhookSecret: string;
  syncEnabled: boolean;
  ordersEnabled: boolean;
  isConfigured: boolean;
  hasWebhookSecret: boolean;
  source: "crm_settings" | "env" | "mixed" | "unconfigured";
}

export interface WooSyncLogEntry {
  id: string;
  at: string;
  direction: "CRM→WC" | "WC→CRM";
  event: string;
  status: "OK" | "ERROR";
  details: string;
}

export interface WooSyncItemInput {
  kind: "product" | "unit";
  crmId: string;
  productId: string;
  unitId?: string | null;
  wooId?: number | null;
  sku: string;
  name: string;
  price: number;
  oldPrice?: number | null;
  qty: number;
  visible: boolean;
  isSerializedUsed?: boolean;
}

export interface WooUnmatchedItem {
  crmId: string;
  productId: string;
  kind: "product" | "unit";
  name: string;
  sku: string;
  price: number;
  qty: number;
  reason: "empty_sku" | "not_found_in_wc";
}

export interface WooBatchSyncResult {
  totalChecked: number;
  matchedCount: number;
  updatedCount: number;
  unmatchedCount: number;
  unmatchedItems: WooUnmatchedItem[];
  errors: string[];
}

export function readSafeEnv(name: string): string {
  try {
    const denoVal = (
      globalThis as { Deno?: { env?: { get(k: string): string | undefined } } }
    ).Deno?.env?.get(name);
    if (typeof denoVal === "string") return denoVal.trim();
  } catch {
    // В тестах без --allow-env возвращаем пустую строку
  }
  try {
    const nodeVal = (
      globalThis as { process?: { env?: Record<string, string | undefined> } }
    ).process?.env?.[name];
    if (typeof nodeVal === "string") return nodeVal.trim();
  } catch {
    // ignore
  }
  return "";
}

/**
 * Шифрование переопределённых ключей WooCommerce (AES-256-GCM с ключом от SUPABASE_SERVICE_ROLE_KEY),
 * чтобы секреты в JSONB никогда не хранились в открытом виде.
 */
export function encryptWooSecretsForSettings(
  secrets: { consumerKey?: string; consumerSecret?: string; webhookSecret?: string },
  masterKey: string,
): string {
  if (!masterKey) return "";
  const key = createHash("sha256").update(`icase-woo:${masterKey}`).digest();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const plaintext = JSON.stringify({
    ck: secrets.consumerKey ?? "",
    cs: secrets.consumerSecret ?? "",
    ws: secrets.webhookSecret ?? "",
  });
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString("base64")}:${tag.toString("base64")}:${encrypted.toString("base64")}`;
}

export function decryptWooSecretsFromSettings(
  blob: unknown,
  masterKey: string,
): { consumerKey: string; consumerSecret: string; webhookSecret: string } {
  const empty = { consumerKey: "", consumerSecret: "", webhookSecret: "" };
  if (typeof blob !== "string" || !blob.startsWith("v1:") || !masterKey) return empty;
  try {
    const parts = blob.split(":");
    if (parts.length !== 4) return empty;
    const key = createHash("sha256").update(`icase-woo:${masterKey}`).digest();
    const iv = Buffer.from(parts[1], "base64");
    const tag = Buffer.from(parts[2], "base64");
    const data = Buffer.from(parts[3], "base64");
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    const jsonText = Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
    const parsed = JSON.parse(jsonText) as { ck?: string; cs?: string; ws?: string };
    return {
      consumerKey: String(parsed.ck ?? "").trim(),
      consumerSecret: String(parsed.cs ?? "").trim(),
      webhookSecret: String(parsed.ws ?? "").trim(),
    };
  } catch {
    return empty;
  }
}

/**
 * Собирает итоговый конфиг WooCommerce: настройки CRM имеют приоритет над переменными окружения `.env`
 * (`WC_SITE_URL`, `WC_CONSUMER_KEY`, `WC_CONSUMER_SECRET`, `WC_WEBHOOK_SECRET`).
 */
export function resolveWooConfig(
  dbCfg: Record<string, any> | null | undefined,
  masterKey = "",
  envOverride?: Partial<Record<"WC_SITE_URL" | "WC_CONSUMER_KEY" | "WC_CONSUMER_SECRET" | "WC_WEBHOOK_SECRET", string>>,
): WooResolvedConfig {
  const envUrl = (envOverride?.WC_SITE_URL ?? readSafeEnv("WC_SITE_URL")).trim().replace(/\/+$/, "");
  const envKey = (envOverride?.WC_CONSUMER_KEY ?? readSafeEnv("WC_CONSUMER_KEY")).trim();
  const envSecret = (envOverride?.WC_CONSUMER_SECRET ?? readSafeEnv("WC_CONSUMER_SECRET")).trim();
  const envWebhookSecret = (envOverride?.WC_WEBHOOK_SECRET ?? readSafeEnv("WC_WEBHOOK_SECRET")).trim();

  const encryptedBlob = dbCfg?.fields?._wc_encrypted_creds;
  const decrypted = decryptWooSecretsFromSettings(encryptedBlob, masterKey);

  const crmUrl = String(dbCfg?.url ?? "").trim().replace(/\/+$/, "");
  const crmKey = String(decrypted.consumerKey || dbCfg?.woo_key || "").trim();
  const crmSecret = String(decrypted.consumerSecret || dbCfg?.woo_secret || "").trim();
  const crmWebhookSecret = String(
    decrypted.webhookSecret || dbCfg?.woo_webhook_secret || "",
  ).trim();

  const siteUrl = crmUrl || envUrl;
  const consumerKey = crmKey || envKey;
  const consumerSecret = crmSecret || envSecret;
  const webhookSecret = crmWebhookSecret || envWebhookSecret || String(dbCfg?.api_key ?? "").trim();

  const isConfigured = Boolean(siteUrl && consumerKey && consumerSecret);
  const usedCrm = Boolean(crmUrl || crmKey || crmSecret || crmWebhookSecret);
  const usedEnv = Boolean(
    (!crmUrl && envUrl) ||
      (!crmKey && envKey) ||
      (!crmSecret && envSecret) ||
      (!crmWebhookSecret && envWebhookSecret),
  );

  let source: WooResolvedConfig["source"] = "unconfigured";
  if (isConfigured || webhookSecret) {
    if (usedCrm && usedEnv) source = "mixed";
    else if (usedCrm) source = "crm_settings";
    else if (usedEnv) source = "env";
  }

  return {
    siteUrl,
    consumerKey,
    consumerSecret,
    webhookSecret,
    syncEnabled: dbCfg?.sync !== undefined ? Boolean(dbCfg.sync) : isConfigured,
    ordersEnabled: dbCfg?.orders !== undefined ? Boolean(dbCfg.orders) : Boolean(webhookSecret),
    isConfigured,
    hasWebhookSecret: Boolean(crmWebhookSecret || envWebhookSecret || dbCfg?.api_key),
    source,
  };
}

/**
 * Проверка подписи входящего вебхука WooCommerce `x-wc-webhook-signature`
 * через нативный `node:crypto` HMAC-SHA256 (`base64`) + `timingSafeEqual`.
 */
export function computeWooWebhookSignature(rawBody: string, webhookSecret: string): string {
  return createHmac("sha256", webhookSecret).update(rawBody, "utf8").digest("base64");
}

export function verifyWooWebhookSignature(
  rawBody: string,
  signatureHeader: string | null | undefined,
  webhookSecret: string | null | undefined,
): boolean {
  const sig = String(signatureHeader ?? "").trim();
  const secret = String(webhookSecret ?? "").trim();
  if (!sig || !secret) return false;

  const expected = computeWooWebhookSignature(rawBody, secret);
  const bufA = Buffer.from(sig, "utf8");
  const bufB = Buffer.from(expected, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export function extractWooSyncLog(fields: unknown): WooSyncLogEntry[] {
  if (!fields || typeof fields !== "object") return [];
  const list = (fields as { woo_sync_log?: unknown }).woo_sync_log;
  if (!Array.isArray(list)) return [];
  return list
    .filter((item): item is WooSyncLogEntry => Boolean(item && typeof item === "object"))
    .slice(0, MAX_WOO_SYNC_LOGS);
}

export function prependWooSyncLog(
  existingFields: Record<string, unknown> | null | undefined,
  entry: Omit<WooSyncLogEntry, "id" | "at"> & { id?: string; at?: string },
): Record<string, unknown> {
  const base = existingFields && typeof existingFields === "object" ? { ...existingFields } : {};
  const prev = extractWooSyncLog(base);
  const nextEntry: WooSyncLogEntry = {
    id: entry.id || `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    at: entry.at || new Date().toISOString(),
    direction: entry.direction,
    event: entry.event,
    status: entry.status,
    details: String(entry.details || "").slice(0, 500),
  };
  base.woo_sync_log = [nextEntry, ...prev].slice(0, MAX_WOO_SYNC_LOGS);
  return base;
}

function isTransientWooError(err: unknown): boolean {
  const status = (err as { status?: number; response?: { status?: number } })?.status ??
    (err as { response?: { status?: number } })?.response?.status;
  if (status !== undefined) {
    return status === 408 || status === 429 || status >= 500;
  }
  const msg = String((err as Error)?.message ?? err ?? "").toLowerCase();
  return (
    msg.includes("timeout") ||
    msg.includes("aborted") ||
    msg.includes("network") ||
    msg.includes("econnreset") ||
    msg.includes("fetch failed") ||
    msg.includes("502") ||
    msg.includes("503") ||
    msg.includes("504") ||
    msg.includes("429")
  );
}

/**
 * Обёртка с повторными попытками (до 3 попыток с экспоненциальной паузой) для защиты от сетевых сбоев сайта.
 */
export async function withWooRetry<T>(
  operation: () => Promise<T>,
  opts?: { maxAttempts?: number; baseDelayMs?: number },
): Promise<T> {
  const maxAttempts = Math.max(1, opts?.maxAttempts ?? 3);
  const baseDelayMs = Math.max(0, opts?.baseDelayMs ?? 450);

  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await operation();
    } catch (err) {
      lastErr = err;
      if (attempt >= maxAttempts || !isTransientWooError(err)) {
        throw err;
      }
      const delay = baseDelayMs * Math.pow(2, attempt - 1);
      if (delay > 0) {
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }
  }
  throw lastErr;
}

function isSystemGeneratedFallbackSku(sku: string): boolean {
  return !sku.trim() || /^CRM-[0-9a-f]{8}$/i.test(sku.trim());
}

/**
 * Формирует строго неразрушающий payload обновления для `POST /wp-json/wc/v3/products/batch`:
 * ТОЛЬКО цены и складской остаток — описания, изображения, категории и SEO-поля сайта НЕ затрагиваются!
 */
export function buildSafePriceAndStockUpdate(item: WooSyncItemInput, wooId: number) {
  const isSoldSerialized = Boolean(item.isSerializedUsed || item.kind === "unit") && item.qty <= 0;
  const effectiveQty = !item.visible || isSoldSerialized ? 0 : Math.max(0, Math.trunc(item.qty || 0));
  const priceNum = Math.max(0, Number(item.price) || 0);
  const oldPriceNum = item.oldPrice != null ? Math.max(0, Number(item.oldPrice) || 0) : 0;

  const hasDiscount = oldPriceNum > priceNum && priceNum > 0;
  const regularPrice = hasDiscount ? String(oldPriceNum) : String(priceNum);
  const salePrice = hasDiscount ? String(priceNum) : "";

  return {
    id: wooId,
    regular_price: regularPrice,
    sale_price: salePrice,
    manage_stock: true,
    stock_quantity: effectiveQty,
    stock_status: effectiveQty > 0 ? ("instock" as const) : ("outofstock" as const),
  };
}

export class WooSyncService {
  constructor(
    private readonly transport: WooApiTransport,
    private readonly retryOpts?: { maxAttempts?: number; baseDelayMs?: number },
  ) {}

  /**
   * Проверка подключения к `/wp-json/wc/v3/system_status` (с резервной проверкой чтения `/products?per_page=1`).
   */
  async testConnection(): Promise<{
    ok: boolean;
    wcVersion?: string;
    wpVersion?: string;
    storeCurrency?: string;
    note?: string;
  }> {
    try {
      const status = await withWooRetry(
        () => this.transport.get<Record<string, any>>("system_status"),
        this.retryOpts,
      );
      const env = status?.environment ?? {};
      const settings = status?.settings ?? {};
      return {
        ok: true,
        wcVersion: env.version ? String(env.version) : undefined,
        wpVersion: env.wp_version ? String(env.wp_version) : undefined,
        storeCurrency: settings.currency ? String(settings.currency) : "RUB",
      };
    } catch (err) {
      const statusCode = (err as { status?: number })?.status;
      if (statusCode === 401 || statusCode === 403) {
        // Некоторые ключи чтения/записи каталога не имеют права view_system_status — проверяем доступ к products
        const products = await withWooRetry(
          () => this.transport.get<any[]>("products", { per_page: 1 }),
          this.retryOpts,
        );
        if (Array.isArray(products)) {
          return {
            ok: true,
            note: "Доступ к каталогу WooCommerce подтверждён (system_status скрыт правами ключа)",
          };
        }
      }
      throw err;
    }
  }

  /**
   * Сопоставляет позиции CRM с товарами WooCommerce по `SKU` (или `wooId`)
   * и обновляет ТОЛЬКО `regular_price`, `sale_price`, `manage_stock`, `stock_quantity`, `stock_status`
   * пакетным запросом `POST /wp-json/wc/v3/products/batch`.
   */
  async syncStockAndPrices(
    items: readonly WooSyncItemInput[],
    hooks?: {
      onLinkedWooId?: (item: WooSyncItemInput, wooId: number) => Promise<void>;
    },
  ): Promise<WooBatchSyncResult> {
    const unmatchedItems: WooUnmatchedItem[] = [];
    const errors: string[] = [];
    const resolvedForUpdate: Array<{ item: WooSyncItemInput; wooId: number }> = [];
    const needSkuLookup: WooSyncItemInput[] = [];

    for (const item of items) {
      const cleanSku = String(item.sku ?? "").trim();
      if (item.wooId && Number(item.wooId) > 0) {
        resolvedForUpdate.push({ item, wooId: Number(item.wooId) });
        continue;
      }
      if (isSystemGeneratedFallbackSku(cleanSku)) {
        unmatchedItems.push({
          crmId: item.crmId,
          productId: item.productId,
          kind: item.kind,
          name: item.name,
          sku: "",
          price: item.price,
          qty: item.qty,
          reason: "empty_sku",
        });
        continue;
      }
      needSkuLookup.push({ ...item, sku: cleanSku });
    }

    // Пакетный поиск в WooCommerce по SKU (по 50 SKU, до 2 параллельных запросов)
    const skuChunks: WooSyncItemInput[][] = [];
    for (let i = 0; i < needSkuLookup.length; i += 50) {
      skuChunks.push(needSkuLookup.slice(i, i + 50));
    }

    for (let w = 0; w < skuChunks.length; w += 2) {
      const wave = skuChunks.slice(w, w + 2);
      await Promise.all(
        wave.map(async (chunk) => {
          const skuCsv = Array.from(new Set(chunk.map((c) => c.sku))).join(",");
          try {
            const found = await withWooRetry(
              () =>
                this.transport.get<Array<{ id: number; sku?: string }>>("products", {
                  sku: skuCsv,
                  per_page: 100,
                  status: "any",
                }),
              this.retryOpts,
            );
            const wooIdBySkuLower = new Map<string, number>();
            for (const wp of Array.isArray(found) ? found : []) {
              if (wp?.id && wp?.sku) {
                wooIdBySkuLower.set(String(wp.sku).trim().toLowerCase(), Number(wp.id));
              }
            }

            for (const candidate of chunk) {
              const matchedWooId = wooIdBySkuLower.get(candidate.sku.toLowerCase());
              if (matchedWooId) {
                resolvedForUpdate.push({ item: candidate, wooId: matchedWooId });
                if (hooks?.onLinkedWooId) {
                  await hooks.onLinkedWooId(candidate, matchedWooId);
                }
              } else {
                unmatchedItems.push({
                  crmId: candidate.crmId,
                  productId: candidate.productId,
                  kind: candidate.kind,
                  name: candidate.name,
                  sku: candidate.sku,
                  price: candidate.price,
                  qty: candidate.qty,
                  reason: "not_found_in_wc",
                });
              }
            }
          } catch (err) {
            errors.push(`Ошибка поиска SKU: ${String((err as Error)?.message ?? err)}`);
          }
        }),
      );
    }

    let updatedCount = 0;

    // Отправка безопасного batch-обновления (по 80 карточек за пакет в пределах лимита 100 WooCommerce REST API v3, 2 потока)
    const updateBatches: Array<Array<{ item: WooSyncItemInput; wooId: number }>> = [];
    for (let i = 0; i < resolvedForUpdate.length; i += 80) {
      updateBatches.push(resolvedForUpdate.slice(i, i + 80));
    }

    for (let w = 0; w < updateBatches.length; w += 2) {
      const wave = updateBatches.slice(w, w + 2);
      await Promise.all(
        wave.map(async (batchSlice) => {
          const updateBodies = batchSlice.map(({ item, wooId }) =>
            buildSafePriceAndStockUpdate(item, wooId),
          );

          try {
            const batchRes = await withWooRetry(
              () =>
                this.transport.post<{
                  update?: Array<{ id?: number; error?: { code?: string; message?: string } }>;
                }>("products/batch", { update: updateBodies }),
              this.retryOpts,
            );

            const updateResults = Array.isArray(batchRes?.update) ? batchRes.update : [];
            for (let k = 0; k < batchSlice.length; k += 1) {
              const resItem = updateResults[k];
              const srcItem = batchSlice[k].item;
              if (!resItem?.error) {
                updatedCount += 1;
                continue;
              }

              const errCode = String(resItem.error.code ?? "");
              const errMsg = String(resItem.error.message ?? errCode);

              if (
                !isSystemGeneratedFallbackSku(srcItem.sku) &&
                (errCode === "woocommerce_rest_product_invalid_id" ||
                  errCode === "woocommerce_rest_cannot_edit")
              ) {
                try {
                  const found = await withWooRetry(
                    () =>
                      this.transport.get<Array<{ id: number; sku?: string }>>("products", {
                        sku: srcItem.sku.trim(),
                        status: "any",
                      }),
                    this.retryOpts,
                  );
                  const freshId = found?.[0]?.id ? Number(found[0].id) : null;
                  if (freshId && freshId !== batchSlice[k].wooId) {
                    if (hooks?.onLinkedWooId) {
                      await hooks.onLinkedWooId(srcItem, freshId);
                    }
                    await withWooRetry(
                      () =>
                        this.transport.put(
                          `products/${freshId}`,
                          buildSafePriceAndStockUpdate(srcItem, freshId),
                        ),
                      this.retryOpts,
                    );
                    updatedCount += 1;
                    continue;
                  }
                } catch {
                  // оставляем исходную ошибку ниже
                }
              }

              errors.push(`${srcItem.sku || srcItem.name}: ${errMsg}`);
            }
          } catch (err) {
            errors.push(`Пакет products/batch: ${String((err as Error)?.message ?? err)}`);
          }
        }),
      );
    }

    unmatchedItems.sort(
      (a, b) =>
        (b.qty > 0 ? 1 : 0) - (a.qty > 0 ? 1 : 0) ||
        b.qty - a.qty ||
        a.name.localeCompare(b.name, "ru"),
    );

    return {
      totalChecked: items.length,
      matchedCount: resolvedForUpdate.length,
      updatedCount,
      unmatchedCount: unmatchedItems.length,
      unmatchedItems,
      errors,
    };
  }

  /**
   * Обратная отправка статуса заказа в WooCommerce (`PUT /wp-json/wc/v3/orders/{wc_order_id}`).
   */
  async updateOrderStatus(
    wcOrderId: number | string,
    status: "completed" | "cancelled" | "processing" = "completed",
  ): Promise<{ id: number; status: string }> {
    const cleanId = String(wcOrderId).trim();
    if (!/^\d+$/.test(cleanId)) {
      throw new Error(`Некорректный ID заказа WooCommerce: ${cleanId}`);
    }
    const updated = await withWooRetry(
      () =>
        this.transport.put<{ id: number; status: string }>(`orders/${cleanId}`, {
          status,
        }),
      this.retryOpts,
    );
    return {
      id: Number(updated?.id ?? cleanId),
      status: String(updated?.status ?? status),
    };
  }
}
