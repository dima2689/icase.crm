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
  excludedPosCategoryIds?: string[];
  extraCatalogProductsCount?: number;
}

export interface MockCrmController {
  db: ReturnType<typeof createMockDatabase>;
  consoleErrors: string[];
  pageErrors: string[];
  failedAssetResponses: Array<{ status: number; url: string }>;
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
    const pattern = expr.slice(6).toLowerCase().replace(/%/g, '*').replace(/^\*|\*$/g, '');
    return String(rowVal ?? '').toLowerCase().includes(pattern);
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

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const txt = msg.text();
      // Игнорируем стандартные ворнинги Service Worker в синтетическом домене http://icase.test
      if (/service worker|sw\.js/i.test(txt)) return;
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
        case 'save_stock_document': {
          const docId = `doc-${Date.now()}`;
          const docNum = `DOC-${Date.now().toString().slice(-4)}`;
          const head = (payload.p_head ?? {}) as Record<string, unknown>;
          const lines = Array.isArray(payload.p_lines)
            ? (payload.p_lines as Array<Record<string, unknown>>)
            : [];
          if (payload.p_post && head.type === 'in') {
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
                    created_at: new Date().toISOString(),
                    updated_at: new Date().toISOString(),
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
          }
          await fulfillJson(route, { id: docId, num: docNum });
          return;
        }
        case 'create_pos_sale_once': {
          const saleId = `sale-${Date.now()}`;
          const saleNum = `S-${Date.now().toString().slice(-4)}`;
          await fulfillJson(route, { id: saleId, sale_id: saleId, num: saleNum });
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
          const rep = {
            id: `rep-${Date.now()}`,
            num: `R-${Date.now().toString().slice(-4)}`,
            point_id: String(payload.p_point_id ?? 'loc-main'),
            customer_id: String(payload.p_customer_id ?? 'cli-1'),
            device: String(payload.p_device ?? 'iPhone'),
            imei: String(payload.p_imei ?? ''),
            problem: String(payload.p_problem ?? 'Диагностика'),
            kit: String(payload.p_kit ?? 'Только устройство'),
            appearance: String(payload.p_appearance ?? ''),
            device_pass: '',
            status: 'new',
            master_id: null,
            master: '',
            diagnosis: '',
            estimate: Number(payload.p_estimate ?? 0),
            approved: false,
            approved_sum: null,
            final_price: 0,
            due_date: String(payload.p_due_date ?? ''),
            ready_at: null,
            closed_at: null,
            warranty_days: 90,
            cancel_reason: null,
            created_at: new Date().toISOString(),
          };
          db.repairs.unshift(rep);
          await fulfillJson(route, rep);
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

      if (method === 'POST') {
        const body = req.postData() ? req.postDataJSON() : {};
        const incomingList = (Array.isArray(body) ? body : [body]) as Array<
          Record<string, unknown>
        >;
        const inserted = incomingList.map((item, index) => {
          const created = {
            id: item.id ?? `${String(tableName)}-${Date.now()}-${index}`,
            created_at: item.created_at ?? new Date().toISOString(),
            ...item,
          };
          rows.unshift(created);
          return created;
        });
        await fulfillJson(route, wantsObject ? inserted[0] : inserted, 201);
        return;
      }

      if (method === 'PATCH') {
        const patch = (req.postData() ? req.postDataJSON() : {}) as Record<string, unknown>;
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
