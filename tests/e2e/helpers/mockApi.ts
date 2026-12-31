import fs from 'node:fs';
import path from 'node:path';
import type { Page, Route } from '@playwright/test';
import { createMockDatabase, type MockRole } from '../../fixtures/mockData';

const DIST_DIR = path.resolve(process.cwd(), 'dist');

const MIME_MAP: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

const ASSET_EXTENSIONS = new Set([
  '.js',
  '.mjs',
  '.css',
  '.ttf',
  '.otf',
  '.woff',
  '.woff2',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.svg',
  '.ico',
  '.json',
  '.webmanifest',
]);

export interface SetupMockCrmOptions {
  role?: MockRole;
  rawEmployeePatch?: Record<string, unknown>;
  excludedPosCategoryIds?: string[];
  extraCatalogProductsCount?: number;
  startupDelayMs?: number;
}

/**
 * Список колонок `public.units`, на которые у `authenticated` есть GRANT UPDATE в PostgreSQL
 * (`db/schema.sql:1036–1044`, `0068_unit_publication.sql:51`). Любая другая колонка (`cost`, `status`, ...)
 * в реальном PostgREST немедленно возвращает HTTP 403 `42501: permission denied for table units`.
 */
const GRANTED_UNITS_PATCH_COLUMNS = new Set([
  'condition',
  'battery_health',
  'diagnostics',
  'kit',
  'price',
  'note',
  'imei',
  'imei2',
  'serial_no',
  'attrs',
  'on_site',
]);

export interface MockCrmController {
  db: ReturnType<typeof createMockDatabase>;
  consoleErrors: string[];
  pageErrors: string[];
  failedAssetResponses: Array<{ status: number; url: string }>;
}


function mockImeiLuhnOk(imei: string): boolean {
  if (!/^\d{15}$/.test(imei)) return false;
  let sum = 0;
  for (let i = 0; i < 15; i += 1) {
    let d = Number(imei[i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

function matchesSingleCondition(rowVal: unknown, expr: string): boolean {
  if (expr.startsWith('eq.')) {
    const target = expr.slice(3);
    if (target === 'true') return rowVal === true;
    if (target === 'false') return rowVal === false;
    if (target === 'null') return rowVal === null || rowVal === undefined;
    return String(rowVal ?? '') === target;
  }
  if (expr.startsWith('neq.')) {
    const target = expr.slice(4);
    if (target === 'true') return rowVal !== true;
    if (target === 'false') return rowVal !== false;
    return String(rowVal ?? '') !== target;
  }
  if (expr.startsWith('is.')) {
    const target = expr.slice(3).toLowerCase();
    if (target === 'null') return rowVal === null || rowVal === undefined;
    if (target === 'true') return rowVal === true;
    if (target === 'false') return rowVal === false;
    return true;
  }
  if (expr.startsWith('in.(') && expr.endsWith(')')) {
    const inner = expr.slice(4, -1);
    if (!inner.trim()) return false;
    const items = inner
      .split(',')
      .map((s) => s.trim().replace(/^"|"$/g, ''));
    return items.includes(String(rowVal ?? ''));
  }
  if (expr.startsWith('gt.')) {
    return Number(rowVal ?? 0) > Number(expr.slice(3));
  }
  if (expr.startsWith('gte.')) {
    const rhs = expr.slice(4);
    if (!Number.isNaN(Number(rhs)) && typeof rowVal === 'number') {
      return rowVal >= Number(rhs);
    }
    return String(rowVal ?? '') >= rhs;
  }
  if (expr.startsWith('lt.')) {
    const rhs = expr.slice(3);
    if (!Number.isNaN(Number(rhs)) && typeof rowVal === 'number') {
      return rowVal < Number(rhs);
    }
    return String(rowVal ?? '') < rhs;
  }
  if (expr.startsWith('lte.')) {
    const rhs = expr.slice(4);
    if (!Number.isNaN(Number(rhs)) && typeof rowVal === 'number') {
      return rowVal <= Number(rhs);
    }
    return String(rowVal ?? '') <= rhs;
  }
  if (expr.startsWith('ilike.')) {
    const rawPat = expr.slice(6).toLowerCase();
    const valLower = String(rowVal ?? '').toLowerCase();
    const hasLeading = rawPat.startsWith('%') || rawPat.startsWith('*');
    const hasTrailing = rawPat.endsWith('%') || rawPat.endsWith('*');
    const core = rawPat.replace(/^[%*]+|[%*]+$/g, '');
    if (hasLeading && hasTrailing) return valLower.includes(core);
    if (hasLeading) return valLower.endsWith(core);
    if (hasTrailing) return valLower.startsWith(core);
    return valLower === core;
  }
  return true;
}

function applyPostgrestFilters(
  rows: Array<Record<string, unknown>>,
  searchParams: URLSearchParams,
): Array<Record<string, unknown>> {
  let filtered = [...rows];

  for (const [key, value] of searchParams.entries()) {
    if (
      key === 'select' ||
      key === 'order' ||
      key === 'columns' ||
      key === 'on_conflict' ||
      key === 'offset' ||
      key === 'limit'
    ) {
      continue;
    }
    if (key === 'or') {
      const cleanOr = value.replace(/^\(|\)$/g, '');
      const parts = cleanOr.split(',');
      filtered = filtered.filter((row) =>
        parts.some((part) => {
          const dotIdx = part.indexOf('.');
          if (dotIdx < 0) return true;
          const col = part.slice(0, dotIdx);
          const rest = part.slice(dotIdx + 1);
          return matchesSingleCondition(row[col], rest);
        }),
      );
      continue;
    }
    filtered = filtered.filter((row) => matchesSingleCondition(row[key], value));
  }

  return filtered;
}

export async function setupMockCrm(
  page: Page,
  options: SetupMockCrmOptions = {},
): Promise<MockCrmController> {
  const role: MockRole = options.role ?? 'admin';
  const excludedCategories = options.excludedPosCategoryIds ?? ['cat-acc'];
  const db = createMockDatabase(role);
  if (options.rawEmployeePatch) {
    Object.assign(db.activeEmployee as Record<string, unknown>, options.rawEmployeePatch);
    const matchingStaff = db.staff.find((s) => s.id === db.activeEmployee.id);
    if (matchingStaff) {
      Object.assign(matchingStaff as Record<string, unknown>, options.rawEmployeePatch);
    }
  }
  if (options.extraCatalogProductsCount && options.extraCatalogProductsCount > 0) {
    for (let i = 1; i <= options.extraCatalogProductsCount; i += 1) {
      const padded = String(i).padStart(4, '0');
      db.products.push({
        id: `prod-bulk-a-${padded}`,
        name: `Apple Filler Case #${padded}`,
        category_id: 'cat-acc',
        brand: 'Apple',
        condition: 'Новый',
        sku: `BULK-A-${padded}`,
        barcode: null,
        serial: null,
        price: 990,
        old_price: null,
        cost: 300,
        min_qty: 0,
        warranty_months: 1,
        battery_health: null,
        diagnostics: '',
        kit: '',
        track_serial: false,
        attrs: {},
        catalog_id: null,
        model: `Filler ${padded}`,
        memory: '',
        color: '',
        woo_id: null,
        is_archived: false,
        created_at: '2026-12-01T10:00:00.000Z',
      });
    }
    // Поддерживаем сортировку по имени как в реальном PostgREST order=name.asc
    db.products.sort((a, b) => String(a.name).localeCompare(String(b.name)));
  }

  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const failedAssetResponses: Array<{ status: number; url: string }> = [];

  // Мок WebSocket для Supabase Realtime на синтетическом домене ws://api.icase.test
  if (typeof (page as unknown as { routeWebSocket?: unknown }).routeWebSocket === 'function') {
    await (
      page as unknown as {
        routeWebSocket: (
          url: RegExp,
          handler: (ws: { onMessage: (cb: (data: string) => void) => void; send: (data: string) => void }) => void,
        ) => Promise<void>;
      }
    ).routeWebSocket(/api\.icase\.test\/realtime\/v1\/websocket/i, (ws) => {
      ws.onMessage((raw) => {
        try {
          const parsed = JSON.parse(String(raw)) as { topic?: string; ref?: string; event?: string };
          if (parsed && (parsed.event === 'phx_join' || parsed.event === 'heartbeat')) {
            ws.send(
              JSON.stringify({
                topic: parsed.topic ?? 'phoenix',
                event: 'phx_reply',
                payload: { status: 'ok', response: {} },
                ref: parsed.ref ?? '1',
              }),
            );
          }
        } catch {
          // ignore non-JSON frames
        }
      });
    });
  }

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const txt = msg.text();
      // Игнорируем стандартные ворнинги Service Worker и синтетический DNS ws://api.icase.test
      if (/service worker|sw\.js|ws:\/\/api\.icase\.test\/realtime/i.test(txt)) return;
      consoleErrors.push(txt);
    }
  });

  page.on('pageerror', (err) => {
    pageErrors.push(err.message || String(err));
  });

  page.on('response', (res) => {
    const status = res.status();
    if (status >= 400) {
      const u = res.url();
      if (u.startsWith('http://icase.test/') && !u.includes('/api/')) {
        failedAssetResponses.push({ status, url: u });
      }
    }
  });

  const authUserPayload = {
    id: db.activeEmployee.id,
    aud: 'authenticated',
    role: 'authenticated',
    email: db.activeEmployee.email,
    email_confirmed_at: '2026-01-01T00:00:00.000Z',
    user_metadata: { full_name: db.activeEmployee.full_name },
    app_metadata: { provider: 'email' },
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-12-24T00:00:00.000Z',
  };

  const sessionPayload = {
    access_token: `mock-jwt-${role}-token`,
    token_type: 'bearer',
    expires_in: 86400,
    expires_at: Math.floor(Date.now() / 1000) + 86400,
    refresh_token: `mock-refresh-${role}`,
    user: authUserPayload,
  };

  await page.addInitScript(
    ({ session, excludedIds, pointId }) => {
      (window as unknown as { ICASE_CONFIG: Record<string, unknown> }).ICASE_CONFIG = {
        supabaseUrl: 'http://api.icase.test',
        supabaseKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoiYW5vbiJ9.mock',
        allowSignup: false,
        emailRecovery: false,
        version: '20261224-qa',
      };

      try {
        Object.defineProperty(window.navigator, 'onLine', {
          get: () => true,
          configurable: true,
        });
      } catch {
        // ignore navigator override errors
      }
      try {
        window.localStorage.setItem('icase_point', pointId);
        if (!window.localStorage.getItem('crm_pos_serial_prompt_config_v1')) {
          window.localStorage.setItem(
            'crm_pos_serial_prompt_config_v1',
            JSON.stringify({
              enabled: true,
              excludedCategoryIds: excludedIds,
            }),
          );
        }
      } catch {
        // ignore storage errors
      }

      // Предзаполняем IndexedDB-сессию Supabase для мгновенного старта без лишнего экрана логина
      try {
        const req = window.indexedDB.open('icase-session-http://api.icase.test', 1);
        req.onupgradeneeded = () => {
          if (!req.result.objectStoreNames.contains('sessions')) {
            req.result.createObjectStore('sessions');
          }
        };
        req.onsuccess = () => {
          try {
            const tx = req.result.transaction('sessions', 'readwrite');
            tx.objectStore('sessions').put(JSON.stringify(session), 'sb-api-auth-token');
          } catch {
            // ignore
          }
        };
      } catch {
        // ignore
      }
    },
    {
      session: sessionPayload,
      excludedIds: excludedCategories,
      pointId: 'loc-main',
    },
  );

  const fulfillJson = (route: Route, body: unknown, status = 200) =>
    route.fulfill({
      status,
      contentType: 'application/json; charset=utf-8',
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': '*',
      },
      body: JSON.stringify(body),
    });

  await page.route('**/*', async (route) => {
    const req = route.request();
    const method = req.method();
    const parsedUrl = new URL(req.url());

    if (method === 'OPTIONS') {
      await route.fulfill({
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
          'Access-Control-Allow-Headers': '*',
        },
      });
      return;
    }

    // 1. Статика приложения http://icase.test/* + API мониторинга цен /api/market-prices*
    if (parsedUrl.hostname === 'icase.test') {
      if (parsedUrl.pathname.startsWith('/api/market-prices')) {
        if (parsedUrl.pathname.endsWith('/sources') && method === 'PUT') {
          const nextSources = req.postDataJSON();
          await fulfillJson(route, { ok: true, sources: nextSources });
          return;
        }
        await fulfillJson(route, db.marketPrices);
        return;
      }

      if (parsedUrl.pathname === '/js/config.js') {
        await route.fulfill({
          status: 200,
          contentType: 'application/javascript; charset=utf-8',
          body: 'window.ICASE_CONFIG = window.ICASE_CONFIG || { supabaseUrl: "http://api.icase.test", supabaseKey: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoiYW5vbiJ9.mock", allowSignup: false, emailRecovery: false, version: "20261224-qa" };',
        });
        return;
      }

      const relPath = decodeURIComponent(parsedUrl.pathname).replace(/^\/+/, '') || 'index.html';
      const candidatePath = path.resolve(DIST_DIR, relPath);

      if (
        candidatePath.startsWith(DIST_DIR) &&
        fs.existsSync(candidatePath) &&
        fs.statSync(candidatePath).isFile()
      ) {
        const ext = path.extname(candidatePath).toLowerCase();
        await route.fulfill({
          status: 200,
          contentType: MIME_MAP[ext] ?? 'application/octet-stream',
          body: fs.readFileSync(candidatePath),
        });
        return;
      }

      const reqExt = path.extname(relPath).toLowerCase();
      if (ASSET_EXTENSIONS.has(reqExt)) {
        await route.fulfill({
          status: 404,
          contentType: 'text/plain; charset=utf-8',
          body: `Not found: ${parsedUrl.pathname}`,
        });
        return;
      }

      // SPA fallback для роутов (/summary, /pos, /stock, /price-monitor и т.д.)
      const indexHtml = fs.readFileSync(path.resolve(DIST_DIR, 'index.html'));
      await route.fulfill({
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: indexHtml,
      });
      return;
    }

    // 2. Моки внешних интеграций (Telegram / WooCommerce / QZ), чтобы не уходили в сеть
    if (parsedUrl.hostname !== 'api.icase.test') {
      await fulfillJson(route, { ok: true });
      return;
    }

    // 3. Supabase Auth endpoints
    if (parsedUrl.pathname.startsWith('/auth/v1/')) {
      if (parsedUrl.pathname.endsWith('/user')) {
        await fulfillJson(route, authUserPayload);
        return;
      }
      if (parsedUrl.pathname.endsWith('/logout')) {
        await fulfillJson(route, {});
        return;
      }
      await fulfillJson(route, sessionPayload);
      return;
    }

    // 4. Supabase Edge Functions
    if (parsedUrl.pathname.startsWith('/functions/v1/')) {
      if (parsedUrl.pathname.includes('staff-admin')) {
        await fulfillJson(route, { users: db.staff });
        return;
      }
      await fulfillJson(route, { ok: true });
      return;
    }

    // 5. Supabase RPC endpoints
    if (parsedUrl.pathname.startsWith('/rest/v1/rpc/')) {
      const fnName = parsedUrl.pathname.replace('/rest/v1/rpc/', '');
      const payload = req.postData() ? (req.postDataJSON() as Record<string, unknown>) : {};

      switch (fnName) {
        case 'pos_startup_context':
          if (options.startupDelayMs && options.startupDelayMs > 0) {
            await new Promise((r) => setTimeout(r, options.startupDelayMs));
          }
          await fulfillJson(route, {
            employee: db.activeEmployee,
            points: db.points,
          });
          return;
        case 'api_cols':
          await fulfillJson(route, {});
          return;
        case 'staff_touch':
        case 'staff_me_update':
          await fulfillJson(route, { ok: true });
          return;
        case 'costs_products':
          await fulfillJson(
            route,
            role === 'admin' ? db.products.map((p) => ({ id: p.id, cost: p.cost })) : [],
          );
          return;
        case 'costs_units':
          await fulfillJson(
            route,
            role === 'admin' ? db.units.map((u) => ({ id: u.id, cost: u.cost })) : [],
          );
          return;
        case 'costs_sale_items':
          await fulfillJson(
            route,
            role === 'admin' ? db.sale_items.map((s) => ({ id: s.id, cost: s.cost })) : [],
          );
          return;
        case 'shift_expected_cash': {
          const openCash = db.shifts[0]?.open_cash ?? 0;
          const cashDelta = db.cash_ops
            .filter((op) => op.method === 'cash')
            .reduce((acc, op) => acc + Number(op.amount || 0), 0);
          await fulfillJson(route, openCash + cashDelta);
          return;
        }
        case 'pos_shift_operation': {
          const kind = String(payload.p_kind ?? 'in');
          const amt = Number(payload.p_amount ?? 0);
          const createdOp = {
            id: `cop-${Date.now()}`,
            shift_id: String(payload.p_shift_id ?? 'shift-open-1'),
            point_id: String(payload.p_point_id ?? 'loc-main'),
            type: kind === 'out' ? 'cashout' : 'cashin',
            method: 'cash',
            amount: kind === 'out' ? -Math.abs(amt) : Math.abs(amt),
            ref: '',
            note: String(payload.p_note ?? ''),
            staff_id: db.activeEmployee.id,
            created_at: new Date().toISOString(),
          };
          db.cash_ops.unshift(createdOp);
          await fulfillJson(route, createdOp);
          return;
        }
        case 'shop_publication': {
          const pid = String(payload.p_product ?? '');
          const enabled = payload.p_enabled;
          const prod = db.products.find((p) => String(p.id) === pid) as Record<string, unknown> | undefined;
          if (!prod) {
            await fulfillJson(route, { message: 'Товар не найден', code: '23514' }, 400);
            return;
          }
          if (typeof enabled === 'boolean') {
            prod.on_site = enabled;
          }
          await fulfillJson(route, {
            selected: Boolean(prod.on_site),
            visible: Boolean(prod.on_site),
            qty: 1,
            queue: 'done',
            eligible: true,
          });
          return;
        }
        case 'save_stock_document': {
          const docId = `doc-${Date.now()}`;
          const head = (payload.p_head ?? {}) as Record<string, unknown>;
          const docType = String(head.type ?? 'in');
          const prefix = docType === 'in' ? 'ПН' : docType === 'writeoff' ? 'СП' : docType === 'transfer' ? 'ПР' : 'ИНВ';
          const docNum = `${prefix}-${Date.now().toString().slice(-4)}`;
          const lines = Array.isArray(payload.p_lines)
            ? (payload.p_lines as Array<Record<string, unknown>>)
            : [];

          // Проверка триггера guard_shop_receipt (0067_shop_catalog.sql): запрет резерва сайта
          const reserveWhId = db.settings[0]?.site_reserve_wh ?? 'wh-reserve';
          if (head.wh_to === reserveWhId || head.wh_from === reserveWhId) {
            await fulfillJson(
              route,
              { message: 'Резерв сайта меняется только через заказы сайта', code: '23514' },
              400,
            );
            return;
          }

          // Проверка триггера guard_unit_labels (0065_unit_identity.sql): алгоритм Луна для IMEI
          for (const line of lines) {
            const newUnits = Array.isArray(line.new_units)
              ? (line.new_units as Array<Record<string, unknown>>)
              : [];
            for (const u of newUnits) {
              const imeiStr = String(u.imei ?? '').trim();
              if (imeiStr && !mockImeiLuhnOk(imeiStr)) {
                await fulfillJson(
                  route,
                  { message: 'Проверьте IMEI и IMEI 2', code: '23514' },
                  400,
                );
                return;
              }
            }
          }

          const nowIso = new Date().toISOString();
          db.stock_docs.unshift({
            id: docId,
            num: docNum,
            type: docType,
            status: payload.p_post ? 'posted' : 'draft',
            wh_from: head.wh_from ? String(head.wh_from) : null,
            wh_to: head.wh_to ? String(head.wh_to) : null,
            supplier_id: head.supplier_id ? String(head.supplier_id) : null,
            invoice: head.invoice ? String(head.invoice) : null,
            reason: head.reason ? String(head.reason) : null,
            note: head.note ? String(head.note) : null,
            created_by: db.activeEmployee.id,
            created_at: nowIso,
            posted_at: payload.p_post ? nowIso : null,
          });

          lines.forEach((line, idx) => {
            db.stock_doc_lines.push({
              id: db.stock_doc_lines.length + idx + 1,
              doc_id: docId,
              product_id: String(line.product_id ?? ''),
              qty: line.qty != null ? Number(line.qty) : null,
              expected: line.expected != null ? Number(line.expected) : null,
              counted: line.counted != null ? Number(line.counted) : null,
              cost: Number(line.cost ?? 0),
              sale_price: line.sale_price != null ? Number(line.sale_price) : null,
              new_units: Array.isArray(line.new_units) ? line.new_units : [],
              unit_ids: Array.isArray(line.unit_ids) ? line.unit_ids : [],
              found_codes: Array.isArray(line.found_codes) ? line.found_codes : [],
            });
          });

          if (payload.p_post && docType === 'in') {
            const whTo = String(head.wh_to ?? 'wh-cash');
            for (const line of lines) {
              const pid = String(line.product_id ?? '');
              const qty = Number(line.qty ?? 0);
              const salePrice = line.sale_price != null ? Number(line.sale_price) : null;
              const costVal = Number(line.cost ?? 0);
              const prod = db.products.find((p) => String(p.id) === pid);
              if (prod) {
                if (salePrice && salePrice > 0) prod.price = salePrice;
                if (costVal > 0) prod.cost = costVal;
              }
              const newUnits = Array.isArray(line.new_units)
                ? (line.new_units as Array<Record<string, unknown>>)
                : [];
              if (newUnits.length > 0) {
                for (let idx = 0; idx < newUnits.length; idx += 1) {
                  const u = newUnits[idx];
                  db.units.unshift({
                    id: `unit-${Date.now()}-${idx}`,
                    product_id: pid,
                    imei: String(u.imei ?? ''),
                    imei2: '',
                    serial_no: String(u.serial_no ?? ''),
                    part_no: '',
                    warehouse_id: whTo,
                    status: 'in_stock',
                    condition: String(u.condition ?? 'Новый'),
                    battery_health: u.battery_health != null ? Number(u.battery_health) : null,
                    diagnostics: '',
                    kit: '',
                    price: Number(u.price ?? salePrice ?? 0),
                    cost: Number(u.cost ?? costVal ?? 0),
                    note: String(u.note ?? ''),
                    sale_item_id: null,
                    last_ref: docNum,
                    origin_ref: docNum,
                    woo_id: null,
                    attrs: (u.attrs as Record<string, unknown>) ?? {},
                    created_at: nowIso,
                    updated_at: nowIso,
                  });
                }
              }
              const existingStock = db.stock.find(
                (s) => String(s.product_id) === pid && String(s.warehouse_id) === whTo,
              );
              const addQty = newUnits.length > 0 ? newUnits.length : qty;
              if (existingStock) {
                existingStock.qty = Number(existingStock.qty ?? 0) + addQty;
              } else if (addQty > 0) {
                db.stock.push({
                  product_id: pid,
                  warehouse_id: whTo,
                  qty: addQty,
                  reserve: 0,
                });
              }
            }
          } else if (payload.p_post && docType === 'transfer') {
            const whFrom = String(head.wh_from ?? 'wh-cash');
            const whTo = String(head.wh_to ?? 'wh-service');
            for (const line of lines) {
              const pid = String(line.product_id ?? '');
              const unitIds = Array.isArray(line.unit_ids) ? (line.unit_ids as string[]) : [];
              const moveQty = unitIds.length > 0 ? unitIds.length : Number(line.qty ?? 0);
              if (unitIds.length > 0) {
                for (const u of db.units) {
                  if (unitIds.includes(String(u.id))) {
                    u.warehouse_id = whTo;
                    u.last_ref = docNum;
                  }
                }
              }
              const srcStock = db.stock.find(
                (s) => String(s.product_id) === pid && String(s.warehouse_id) === whFrom,
              );
              if (srcStock) {
                srcStock.qty = Math.max(0, Number(srcStock.qty ?? 0) - moveQty);
              }
              const dstStock = db.stock.find(
                (s) => String(s.product_id) === pid && String(s.warehouse_id) === whTo,
              );
              if (dstStock) {
                dstStock.qty = Number(dstStock.qty ?? 0) + moveQty;
              } else if (moveQty > 0) {
                db.stock.push({
                  product_id: pid,
                  warehouse_id: whTo,
                  qty: moveQty,
                  reserve: 0,
                });
              }
            }
          } else if (payload.p_post && docType === 'writeoff') {
            const whFrom = String(head.wh_from ?? 'wh-cash');
            for (const line of lines) {
              const pid = String(line.product_id ?? '');
              const unitIds = Array.isArray(line.unit_ids) ? (line.unit_ids as string[]) : [];
              const subQty = unitIds.length > 0 ? unitIds.length : Number(line.qty ?? 0);
              if (unitIds.length > 0) {
                for (const u of db.units) {
                  if (unitIds.includes(String(u.id))) {
                    u.status = 'written_off';
                    u.warehouse_id = '';
                  }
                }
              }
              const existingStock = db.stock.find(
                (s) => String(s.product_id) === pid && String(s.warehouse_id) === whFrom,
              );
              if (existingStock) {
                existingStock.qty = Math.max(0, Number(existingStock.qty ?? 0) - subQty);
              }
            }
          }
          await fulfillJson(route, { id: docId, num: docNum });
          return;
        }
        case 'create_pos_sale_once': {
          const suffix12 = String(Date.now()).slice(-12).padStart(12, '0');
          const saleId = `11111111-2222-4333-8444-${suffix12}`;
          const saleNum = `S-${Date.now().toString().slice(-4)}`;
          const nowIso = new Date().toISOString();
          const pObj = (payload.p && typeof payload.p === 'object' ? payload.p : {}) as Record<string, unknown>;
          if (Array.isArray((db as unknown as { sales?: Array<Record<string, unknown>> }).sales)) {
            (db as unknown as { sales: Array<Record<string, unknown>> }).sales.unshift({
              id: saleId,
              num: saleNum,
              created_at: nowIso,
              tradein_amount: Number(pObj.p_tradein_amount ?? 0),
              tradein_device: pObj.p_tradein_device ?? null,
              tradein_imei: pObj.p_tradein_imei ?? null,
            });
          }
          await fulfillJson(route, saleId);
          return;
        }
        case 'preorder_update': {
          const targetId = String(payload.p_id ?? '');
          const patchObj = (payload.p && typeof payload.p === 'object' ? payload.p : {}) as Record<string, unknown>;
          const targetPo = db.preorders.find((item) => String(item.id) === targetId);
          if (targetPo) {
            if ('note' in patchObj) {
              targetPo.note = String(patchObj.note ?? '');
            }
            if ('price' in patchObj && patchObj.price != null) {
              targetPo.price = Number(patchObj.price);
            }
            if ('due_date' in patchObj) {
              const rawDue = String(patchObj.due_date ?? '').trim();
              targetPo.due_date = rawDue || null;
            }
          }
          await fulfillJson(route, null);
          return;
        }
        case 'preorder_pay': {
          const targetId = String(payload.p_id ?? '');
          const amt = Number(payload.p_amount ?? 0);
          const method = String(payload.p_method ?? 'cash');
          const targetPo = db.preorders.find((item) => String(item.id) === targetId);
          if (targetPo && amt > 0) {
            db.cash_ops.push({
              id: `cash-po-${Date.now()}`,
              shift_id: db.shifts[0]?.id ?? 'shift-1',
              point_id: targetPo.point_id ?? 'loc-main',
              type: 'prepay',
              method,
              amount: amt,
              ref: targetPo.num,
              note: 'Доплата за предзаказ',
              created_at: new Date().toISOString(),
            });
          }
          await fulfillJson(route, null);
          return;
        }
        case 'preorder_cancel': {
          const targetId = String(payload.p_id ?? '');
          const refund = Number(payload.p_refund ?? 0);
          const method = String(payload.p_method ?? 'cash');
          const reason = String(payload.p_reason ?? 'Отмена предзаказа');
          const targetPo = db.preorders.find((item) => String(item.id) === targetId);
          if (targetPo) {
            targetPo.status = 'cancelled';
            targetPo.cancel_reason = reason;
            targetPo.closed_at = new Date().toISOString();
            if (refund > 0) {
              db.cash_ops.push({
                id: `cash-po-ref-${Date.now()}`,
                shift_id: db.shifts[0]?.id ?? 'shift-1',
                point_id: targetPo.point_id ?? 'loc-main',
                type: 'refund',
                method,
                amount: -refund,
                ref: targetPo.num,
                note: 'Возврат предоплаты',
                created_at: new Date().toISOString(),
              });
            }
          }
          await fulfillJson(route, null);
          return;
        }
        case 'preorder_create':
        case 'preorder_manual_create': {
          const po = {
            id: `po-${Date.now()}`,
            num: `P-${Date.now().toString().slice(-4)}`,
            point_id: String(payload.p_point_id ?? 'loc-main'),
            customer_id: String(payload.p_customer_id ?? 'cli-1'),
            product_id: payload.p_product_id ? String(payload.p_product_id) : null,
            unit_id: null,
            price: Number(payload.p_price ?? 50000),
            status: 'waiting',
            due_date: String(payload.p_due_date ?? new Date().toISOString().slice(0, 10)),
            note: String(payload.p_note ?? ''),
            sale_id: null,
            cancel_reason: null,
            created_at: new Date().toISOString(),
            arrived_at: null,
            closed_at: null,
          };
          db.preorders.unshift(po);
          await fulfillJson(route, po);
          return;
        }
        case 'repair_create': {
          const p = (payload.p && typeof payload.p === 'object'
            ? (payload.p as Record<string, unknown>)
            : payload) as Record<string, unknown>;
          const repId = String(p.request_id ?? `rep-${Date.now()}`);
          const repNum = `R-${String(502 + db.repairs.length)}`;
          const masterId = p.master_id ? String(p.master_id) : null;
          const staffRow = masterId ? db.staff.find((s) => s.id === masterId) : null;
          const rep = {
            id: repId,
            num: repNum,
            point_id: String(p.point_id ?? payload.p_point_id ?? 'loc-main'),
            customer_id: String(p.customer_id ?? payload.p_customer_id ?? 'cli-1'),
            device: String(p.device ?? payload.p_device ?? 'iPhone'),
            imei: String(p.imei ?? payload.p_imei ?? ''),
            problem: String(p.problem ?? payload.p_problem ?? 'Диагностика'),
            kit: String(p.kit ?? payload.p_kit ?? 'Только устройство'),
            appearance: String(p.appearance ?? payload.p_appearance ?? ''),
            device_pass: String(p.device_pass ?? ''),
            status: 'new',
            master_id: masterId,
            master: staffRow ? staffRow.full_name : '',
            diagnosis: '',
            estimate: Number(p.estimate ?? payload.p_estimate ?? 0),
            approved: null as boolean | null,
            approved_sum: null as number | null,
            final_price: 0,
            due_date: p.due_date ? String(p.due_date) : (payload.p_due_date ? String(payload.p_due_date) : ''),
            ready_at: null as string | null,
            closed_at: null as string | null,
            warranty_days: p.warranty_days !== undefined ? Number(p.warranty_days) : 90,
            cancel_reason: null as string | null,
            created_at: new Date().toISOString(),
          };
          db.repairs.unshift(rep as unknown as (typeof db.repairs)[number]);
          const prepay = Number(p.prepay ?? 0);
          if (prepay > 0) {
            db.cash_ops.unshift({
              id: `cash-prepay-${Date.now()}`,
              shift_id: db.shifts[0]?.id ?? 'shift-open-1',
              point_id: rep.point_id,
              type: 'prepay',
              method: String(p.prepay_method ?? 'cash'),
              amount: prepay,
              category: 'Предоплата ремонта',
              ref: rep.num,
              note: `Предоплата по ремонту ${rep.num}`,
              created_by: db.activeEmployee.id,
              created_at: new Date().toISOString(),
            } as unknown as (typeof db.cash_ops)[number]);
          }
          await fulfillJson(route, payload.p ? rep.id : rep);
          return;
        }
        case 'repair_update': {
          const repId = String(payload.p_id ?? '');
          const p = ((payload.p && typeof payload.p === 'object' ? payload.p : {}) ?? {}) as Record<string, unknown>;
          const target = db.repairs.find((r) => String(r.id) === repId) as Record<string, unknown> | undefined;
          if (!target) {
            await fulfillJson(route, { message: 'Ремонт не найден', code: 'P0002' }, 404);
            return;
          }
          const directKeys = [
            'device',
            'imei',
            'problem',
            'kit',
            'appearance',
            'device_pass',
            'diagnosis',
            'due_date',
          ];
          for (const k of directKeys) {
            if (p[k] !== undefined) target[k] = p[k];
          }
          if (p.estimate !== undefined) {
            target.estimate = p.estimate === '' || p.estimate === null ? 0 : Number(p.estimate);
          }
          if (p.approved !== undefined) {
            target.approved = p.approved === '' || p.approved === null ? null : Boolean(p.approved);
          }
          if (p.approved_sum !== undefined) {
            target.approved_sum =
              p.approved_sum === '' || p.approved_sum === null ? null : Number(p.approved_sum);
          }
          if (p.warranty_days !== undefined && p.warranty_days !== '') {
            target.warranty_days = Number(p.warranty_days);
          }
          if (p.final_price !== undefined && p.final_price !== '') {
            target.final_price = Number(p.final_price);
          }
          if (p.master_id !== undefined) {
            const nextMasterId = p.master_id ? String(p.master_id) : null;
            target.master_id = nextMasterId;
            const st = nextMasterId ? db.staff.find((s) => s.id === nextMasterId) : null;
            target.master = st ? st.full_name : '';
          }
          if (p.status !== undefined && p.status !== '') {
            const nextSt = String(p.status);
            target.status = nextSt;
            if (nextSt === 'ready' && !target.ready_at) {
              target.ready_at = new Date().toISOString();
            }
          }
          await fulfillJson(route, null);
          return;
        }
        case 'repair_paid': {
          const repId = String(payload.p_id ?? '');
          const target = db.repairs.find((r) => String(r.id) === repId);
          if (!target) {
            await fulfillJson(route, 0);
            return;
          }
          const sum = db.cash_ops
            .filter(
              (op) =>
                String((op as Record<string, unknown>).ref ?? '') === String(target.num) &&
                ['prepay', 'repair', 'refund'].includes(String(op.type)),
            )
            .reduce((acc, op) => acc + Number(op.amount ?? 0), 0);
          await fulfillJson(route, Math.max(0, sum));
          return;
        }
        case 'repair_pay_once':
        case 'repair_pay': {
          const repId = String(payload.p_id ?? '');
          const amount = Number(payload.p_amount ?? 0);
          const payMethod = String(payload.p_method ?? 'cash');
          const target = db.repairs.find((r) => String(r.id) === repId);
          if (target && amount > 0) {
            db.cash_ops.unshift({
              id: `cash-rep-pay-${Date.now()}`,
              shift_id: db.shifts[0]?.id ?? 'shift-open-1',
              point_id: target.point_id,
              type: 'prepay',
              method: payMethod,
              amount,
              category: 'Предоплата ремонта',
              ref: target.num,
              note: `Оплата по ремонту ${target.num}`,
              created_by: db.activeEmployee.id,
              created_at: new Date().toISOString(),
            } as unknown as (typeof db.cash_ops)[number]);
          }
          await fulfillJson(route, null);
          return;
        }
        case 'repair_cancel': {
          const repId = String(payload.p_id ?? '');
          const reason = String(payload.p_reason ?? 'Отказ клиента');
          const fee = Math.max(0, Number(payload.p_fee ?? 0));
          const payMethod = String(payload.p_method ?? 'cash');
          const target = db.repairs.find((r) => String(r.id) === repId) as Record<string, unknown> | undefined;
          if (target) {
            const alreadyPaid = db.cash_ops
              .filter(
                (op) =>
                  String((op as Record<string, unknown>).ref ?? '') === String(target.num) &&
                  ['prepay', 'repair', 'refund'].includes(String(op.type)),
              )
              .reduce((acc, op) => acc + Number(op.amount ?? 0), 0);
            const delta = fee - alreadyPaid;
            if (delta !== 0) {
              db.cash_ops.unshift({
                id: `cash-rep-cancel-${Date.now()}`,
                shift_id: db.shifts[0]?.id ?? 'shift-open-1',
                point_id: String(target.point_id ?? 'loc-main'),
                type: delta > 0 ? 'repair' : 'refund',
                method: payMethod,
                amount: delta,
                category: delta > 0 ? 'Оплата диагностики' : 'Возврат предоплаты ремонта',
                ref: String(target.num),
                note: reason,
                created_by: db.activeEmployee.id,
                created_at: new Date().toISOString(),
              } as unknown as (typeof db.cash_ops)[number]);
            }
            target.status = 'cancel';
            target.cancel_reason = reason;
            target.final_price = fee;
            target.closed_at = new Date().toISOString();
          }
          await fulfillJson(route, null);
          return;
        }
        case 'repair_issue': {
          const repId = String(payload.p_id ?? '');
          const finalRub = Math.max(0, Number(payload.p_final ?? 0));
          const payments = Array.isArray(payload.p_payments)
            ? (payload.p_payments as Array<{ method?: string; amount?: number }>)
            : [];
          const target = db.repairs.find((r) => String(r.id) === repId) as Record<string, unknown> | undefined;
          if (target) {
            for (const pay of payments) {
              const amt = Number(pay.amount ?? 0);
              if (amt === 0) continue;
              db.cash_ops.unshift({
                id: `cash-rep-issue-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                shift_id: db.shifts[0]?.id ?? 'shift-open-1',
                point_id: String(target.point_id ?? 'loc-main'),
                type: amt < 0 ? 'refund' : 'repair',
                method: String(pay.method ?? 'cash'),
                amount: amt,
                category: amt < 0 ? 'Возврат переплаты ремонта' : 'Выдача ремонта',
                ref: String(target.num),
                note: `Выдача ремонта ${String(target.num)}`,
                created_by: db.activeEmployee.id,
                created_at: new Date().toISOString(),
              } as unknown as (typeof db.cash_ops)[number]);
            }
            target.status = 'done';
            target.final_price = finalRub;
            target.closed_at = new Date().toISOString();
          }
          await fulfillJson(route, null);
          return;
        }
        case 'repair_work_add': {
          const repId = String(payload.p_repair ?? '');
          const name = String(payload.p_name ?? '').trim() || 'Ремонтная работа';
          const price = Math.max(0, Number(payload.p_price ?? 0));
          const qty = Math.max(1, Math.min(999, Math.round(Number(payload.p_qty ?? 1) || 1)));
          const rawSvcId = payload.p_service ? String(payload.p_service) : null;
          const persistCatalog = Boolean(payload.p_persist_catalog);

          let resolvedSvcId: string | null = null;
          if (rawSvcId && db.services.some((s) => String(s.id) === rawSvcId)) {
            resolvedSvcId = rawSvcId;
          } else if (persistCatalog) {
            const existingSvc = db.services.find(
              (s) => String(s.name ?? '').trim().toLowerCase() === name.toLowerCase(),
            );
            if (existingSvc) {
              resolvedSvcId = String(existingSvc.id);
            } else {
              const newSvcId = `00000000-0000-4000-8000-${String(Date.now()).slice(-12).padStart(12, '0')}`;
              db.services.push({
                id: newSvcId,
                name,
                grp: 'Ремонт и диагностика',
                price,
                is_active: true,
              } as (typeof db.services)[number]);
              resolvedSvcId = newSvcId;
            }
          }

          const nextId =
            db.repair_services.reduce((mx, row) => Math.max(mx, Number(row.id ?? 0) || 0), 500) + 1;
          const createdRow = {
            id: nextId,
            repair_id: repId,
            service_id: resolvedSvcId,
            name,
            price,
            qty,
          };
          db.repair_services.push(createdRow as unknown as (typeof db.repair_services)[number]);
          await fulfillJson(route, createdRow);
          return;
        }
        case 'repair_work_update': {
          const lineId = Number(payload.p_line_id ?? 0);
          const name = String(payload.p_name ?? '').trim();
          const price = Math.max(0, Number(payload.p_price ?? 0));
          const qty = Math.max(1, Math.min(999, Math.round(Number(payload.p_qty ?? 1) || 1)));
          const existing = db.repair_services.find((row) => Number(row.id) === lineId) as
            | Record<string, unknown>
            | undefined;
          if (!existing) {
            await route.fulfill({
              status: 400,
              contentType: 'application/json',
              body: JSON.stringify({ code: '22023', message: 'Строка работы не найдена' }),
            });
            return;
          }
          existing.name = name;
          existing.price = price;
          existing.qty = qty;
          await fulfillJson(route, existing);
          return;
        }
        case 'repair_work_delete': {
          const lineId = Number(payload.p_line_id ?? 0);
          const idx = db.repair_services.findIndex((row) => Number(row.id) === lineId);
          if (idx >= 0) {
            db.repair_services.splice(idx, 1);
          }
          await fulfillJson(route, null);
          return;
        }
        case 'install_repair_part': {
          const repId = String(payload.p_repair ?? '');
          const prodId = String(payload.p_product ?? '');
          const whId = String(payload.p_wh ?? '');
          const price = Number(payload.p_price ?? 0);
          const prod = db.products.find((pr) => String(pr.id) === prodId);
          const nextId =
            db.repair_parts.reduce((mx, row) => Math.max(mx, Number(row.id ?? 0) || 0), 700) + 1;
          db.repair_parts.push({
            id: nextId,
            repair_id: repId,
            product_id: prodId,
            warehouse_id: whId,
            name: prod ? prod.name : 'Запчасть',
            qty: 1,
            price,
            returned: false,
          });
          const stRow = db.stock.find(
            (st) => String(st.product_id) === prodId && String(st.warehouse_id) === whId,
          );
          if (stRow) {
            stRow.qty = Math.max(0, Number(stRow.qty ?? 0) - 1);
          }
          await fulfillJson(route, null);
          return;
        }
        case 'bonus_balance':
          await fulfillJson(route, 0);
          return;
        case 'retail_holds':
          await fulfillJson(route, []);
          return;
        default:
          await fulfillJson(route, { ok: true });
          return;
      }
    }

    // 6. Supabase PostgREST table endpoints (/rest/v1/<table>)
    if (parsedUrl.pathname.startsWith('/rest/v1/')) {
      const tableName = parsedUrl.pathname.replace('/rest/v1/', '') as keyof typeof db;
      const rawTable = db[tableName];
      const rows = Array.isArray(rawTable)
        ? (rawTable as unknown as Array<Record<string, unknown>>)
        : [];
      const wantsObject = (req.headers()['accept'] || '').includes('vnd.pgrst.object+json');

      if (method === 'GET' || method === 'HEAD') {
        let matched = applyPostgrestFilters(rows, parsedUrl.searchParams);
        const orderParam = parsedUrl.searchParams.get('order');
        if (orderParam && orderParam.startsWith('name.asc')) {
          matched = [...matched].sort((a, b) =>
            String(a.name ?? '').localeCompare(String(b.name ?? '')),
          );
        } else if (orderParam && orderParam.startsWith('id.asc')) {
          matched = [...matched].sort((a, b) => Number(a.id ?? 0) - Number(b.id ?? 0));
        }
        const rangeHeader = req.headers()['range'] || '';
        const rangeMatch = /^(\d+)-(\d+)$/.exec(rangeHeader.trim());
        const offsetParam = parsedUrl.searchParams.get('offset');
        const limitParam = parsedUrl.searchParams.get('limit');
        if (offsetParam !== null || limitParam !== null) {
          const start = Math.max(0, Number(offsetParam ?? 0) || 0);
          const reqLimit = limitParam !== null ? Number(limitParam) : 1000;
          // Эмулируем реальный потолок PostgREST PGRST_DB_MAX_ROWS=1000
          const effectiveLimit = Math.min(Number.isFinite(reqLimit) ? reqLimit : 1000, 1000);
          matched = matched.slice(start, start + effectiveLimit);
        } else if (rangeMatch) {
          const start = Number(rangeMatch[1]);
          const requestedEnd = Number(rangeMatch[2]);
          const maxEnd = Math.min(requestedEnd, start + 999);
          matched = matched.slice(start, maxEnd + 1);
        } else {
          matched = matched.slice(0, 1000);
        }
        // Скрываем поля себестоимости от продавца на уровне API так же, как PostgreSQL RLS
        const sanitized =
          role === 'seller'
            ? matched.map((r) => {
                const clone = { ...r };
                delete clone.cost;
                delete clone.last_cost;
                return clone;
              })
            : matched;

        if (wantsObject) {
          await fulfillJson(route, sanitized[0] ?? null);
          return;
        }
        await fulfillJson(route, sanitized);
        return;
      }

      if (tableName === 'stock' && (method === 'PATCH' || method === 'POST' || method === 'DELETE')) {
        await fulfillJson(
          route,
          {
            message: 'new row violates row-level security policy for table "stock"',
            code: '42501',
          },
          403,
        );
        return;
      }

      if (method === 'POST') {
        const body = req.postData() ? req.postDataJSON() : {};
        const onConflictCol = parsedUrl.searchParams.get('on_conflict');
        const incomingList = (Array.isArray(body) ? body : [body]) as Array<
          Record<string, unknown>
        >;
        if (tableName === 'repair_services') {
          for (const item of incomingList) {
            if (item.service_id) {
              const svcExists = db.services.some((s) => String(s.id) === String(item.service_id));
              if (!svcExists) {
                await fulfillJson(
                  route,
                  {
                    code: '23503',
                    message:
                      'insert or update on table "repair_services" violates foreign key constraint "repair_services_service_id_fkey"',
                  },
                  409,
                );
                return;
              }
            }
          }
        }
        const numericIdTables = new Set([
          'repair_services',
          'repair_parts',
          'repair_photos',
          'stock_doc_lines',
          'sale_items',
          'sale_payments',
        ]);
        let maxNumericId = rows.reduce(
          (mx, r) => Math.max(mx, Number.isFinite(Number(r.id)) ? Number(r.id) : 0),
          1000,
        );
        const inserted = incomingList.map((item, index) => {
          if (onConflictCol && item[onConflictCol] !== undefined) {
            const existing = rows.find(
              (r) => String(r[onConflictCol] ?? '') === String(item[onConflictCol]),
            );
            if (existing) {
              Object.assign(existing, item);
              return existing;
            }
          }
          maxNumericId += 1;
          const autoId = numericIdTables.has(String(tableName))
            ? maxNumericId
            : `${String(tableName)}-${Date.now()}-${index}`;
          const created = {
            id: item.id ?? autoId,
            created_at: item.created_at ?? new Date().toISOString(),
            ...item,
          };
          if (numericIdTables.has(String(tableName))) {
            rows.push(created);
          } else {
            rows.unshift(created);
          }
          return created;
        });
        await fulfillJson(route, wantsObject ? inserted[0] : inserted, 201);
        return;
      }

      if (method === 'PATCH') {
        const patch = (req.postData() ? req.postDataJSON() : {}) as Record<string, unknown>;
        if (tableName === 'units') {
          const forbiddenCol = Object.keys(patch).find((col) => !GRANTED_UNITS_PATCH_COLUMNS.has(col));
          if (forbiddenCol) {
            await fulfillJson(
              route,
              {
                message: `permission denied for table units (ungranted column: ${forbiddenCol})`,
                code: '42501',
              },
              403,
            );
            return;
          }
        }
        const matched = applyPostgrestFilters(rows, parsedUrl.searchParams);
        for (const target of matched) {
          Object.assign(target, patch);
        }
        const result = matched.length > 0 ? matched : [{ ...patch }];
        await fulfillJson(route, wantsObject ? result[0] : result);
        return;
      }

      if (method === 'DELETE') {
        const matched = new Set(applyPostgrestFilters(rows, parsedUrl.searchParams));
        for (let i = rows.length - 1; i >= 0; i -= 1) {
          if (matched.has(rows[i])) {
            rows.splice(i, 1);
          }
        }
        await fulfillJson(route, []);
        return;
      }
    }

    await fulfillJson(route, {});
  });

  return {
    db,
    consoleErrors,
    pageErrors,
    failedAssetResponses,
  };
}

export async function gotoCrmRoute(page: Page, routePath: string): Promise<void> {
  const cleanHash = routePath.startsWith('/') ? `#${routePath.slice(1)}` : routePath;
  await page.goto(`http://icase.test/${cleanHash}`, { waitUntil: 'domcontentloaded' });

  // Если IndexedDB ещё инициализировался при самом первом переходе, подхватываем форму входа автоматически
  const loginButton = page.getByRole('button', { name: 'Войти в систему' });
  if (await loginButton.isVisible({ timeout: 600 }).catch(() => false)) {
    await page.locator("input[type='email'], input[placeholder*='@']").first().fill('qa@icase52.ru');
    await page.locator("input[type='password']").first().fill('TestPass123!');
    await loginButton.click();
    await page.waitForTimeout(400);
    await page.goto(`http://icase.test/${cleanHash}`, { waitUntil: 'domcontentloaded' });
  }

  await page.locator('main').first().waitFor({ state: 'visible', timeout: 10_000 });
}
