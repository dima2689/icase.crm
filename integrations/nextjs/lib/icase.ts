// Клиент iCase CRM для сайта на Next.js (App Router). Используйте только на сервере:
// в серверных компонентах, route handlers и server actions — ключ API не должен попасть в браузер.
import "server-only";

const BASE = (process.env.ICASE_API_URL || "").replace(/\/+$/, ""); // /functions/v1/site-api
const KEY = process.env.ICASE_API_KEY!;                             // ключ API из CRM: Настройки → Сайт

export type Spec = { name: string; value: string };
export type WarehouseStock = { id: string; name: string; point_id?: string | null; qty: number };
export type Product = {
  id: string;
  product_id?: string;
  unit_id?: string | null;
  woo_id?: number | null;
  sku: string;
  barcode?: string | null;
  slug: string;
  type: "product" | "used_unit";
  name: string;
  price: number;
  old_price?: number | null;
  in_stock: boolean;
  qty: number;
  visible: boolean;
  warehouses?: WarehouseStock[];
  category?: string[];
  specs?: Spec[];
  brand?: string | null;
  model?: string | null;
  memory?: string | null;
  color?: string | null;
  condition?: string | null;
  kit?: string | null;
  diagnostics?: string | null;
  warranty_months?: number | null;
  battery?: number | null;
  description?: string | null;
  photos?: string[];
};
export type Category = { name: string; slug: string; count: number; children: { name: string; slug: string; count: number }[] };
export type CatalogQuery = {
  q?: string;
  category?: string;
  in_stock?: boolean;
  type?: "product" | "used_unit";
  sort?: "price" | "-price" | "name";
  page?: number;
  per_page?: number;
};

/** Тег кэша: по уведомлению CRM сайт сбрасывает его (см. app/api/icase/route.ts). */
export const ICASE_TAG = "icase-catalog";

async function get<T>(path: string, params: Record<string, string | number | boolean | undefined> = {}, cached = true): Promise<T> {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "" && v !== false) qs.set(k, v === true ? "1" : String(v));
  const r = await fetch(`${BASE}/${path}${qs.size ? "?" + qs : ""}`, {
    headers: { "X-Api-Key": KEY },
    ...(cached ? { next: { tags: [ICASE_TAG], revalidate: 300 } } : { cache: "no-store" }),
  });
  if (r.status === 404) return null as T;
  if (!r.ok) throw new Error(`iCase CRM ${r.status}: ${await r.text()}`);
  return r.json();
}

async function post<T>(path: string, payload: unknown): Promise<T> {
  const r = await fetch(`${BASE}/${path}`, {
    method: "POST",
    cache: "no-store",
    headers: { "X-Api-Key": KEY, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await r.json();
  if (!r.ok || data?.ok === false) throw Object.assign(new Error(data?.error || `iCase CRM ${r.status}`), { status: r.status });
  return data as T;
}

/* ---------- каталог и товары ---------- */
export const getCatalog = (q: CatalogQuery = {}) =>
  get<{ total: number; page: number; per_page: number; items: Product[] }>("catalog", { ...q });
export const getProduct = (slug: string) => get<Product | null>("product", { slug });
export const getProductBySku = (sku: string) => get<Product | null>("product", { sku });
export const getProductById = (id: string) => get<Product | null>("product", { id });
export const getCategories = () => get<Category[]>("categories");

/* ---------- заказы и резерв ---------- */
export type TradeInAttachment = {
  brand?: string;
  model?: string;
  device?: string;
  memory?: string;
  color?: string;
  imei?: string;
  battery?: number;
  display_cond?: string;
  body_cond?: string;
  kit?: string | string[];
  estimate?: number;
};

export type OrderInput = {
  id: string | number;
  source?: "site" | "store" | "cms";
  customer: { name: string; phone: string; email?: string };
  items: { sku?: string; product_id?: string; unit_id?: string; qty: number; price: number; name?: string }[];
  delivery?: string;
  address?: string;
  city?: string;
  payment?: string;
  comment?: string;
  paid?: boolean;
  total?: number;
  bonus_used?: number;
  promo_code?: string;
  trade_in?: TradeInAttachment;
};

export type CheckoutLine = { sku?: string; product_id?: string; unit_id?: string; qty: number; price?: number };
export const checkout = (order: Omit<OrderInput, "items"> & {cart: CheckoutLine[]}) =>
  post<{ ok: true; num: string; status: string; total: number }>("order", order);

export const createOrder = (order: OrderInput) =>
  post<{ ok: true; crm_order: string; num: string; status: string; paid: boolean }>("order", order);

export const cancelOrder = (id: string, reason?: string, source: "site" | "store" | "cms" = "site") =>
  post<{ ok: true; id: string; num: string; status: string }>("order-cancel", { id, source, reason });

export const markOrderPaid = (id: string, payment?: string, source: "site" | "store" | "cms" = "site") =>
  post<{ ok: true; id: string; num: string; status: string; paid: boolean }>("order-payment", { id, source, paid: true, payment });

export async function getOrderStatus(num: string, phone4: string) {
  return get<{
    id: string;
    ext_id: string | null;
    num: string;
    status: "new" | "confirmed" | "done" | "cancelled";
    paid: boolean;
    total: number;
    delivery?: string | null;
    payment?: string | null;
    trade_in?: TradeInAttachment | null;
    items: { name: string; sku?: string; qty: number; price: number }[];
  } | null>("order-status", { num, phone: phone4 }, false);
}

/* ---------- заявки: Trade-In, сервис/ремонт, предзаказ, лист ожидания, обратный звонок ---------- */
export type InquiryKind = "trade_in" | "service" | "preorder" | "waitlist" | "callback";

export type InquiryInput = {
  id?: string;
  source?: "site" | "store" | "cms";
  kind?: InquiryKind;
  customer: { name: string; phone: string; email?: string };
  title?: string;
  sku?: string;
  product_id?: string;
  unit_id?: string;
  order_id?: string;
  point_id?: string;
  estimate?: number;
  comment?: string;
  payload?: Record<string, unknown>;
};

export type InquiryResponse = {
  ok: true;
  id: string;
  num: string;
  kind: InquiryKind;
  status: "new" | "in_progress" | "converted" | "done" | "cancelled";
  title: string;
  estimate: number | null;
  final_estimate: number | null;
  created_at: string;
};

export const createInquiry = (inquiry: InquiryInput) => post<InquiryResponse>("inquiry", inquiry);
export const createTradeInRequest = (input: Omit<InquiryInput, "kind"> & TradeInAttachment) => post<InquiryResponse>("tradein", { ...input, kind: "trade_in" });
export const createPreorderRequest = (input: Omit<InquiryInput, "kind">) => post<InquiryResponse>("preorder", { ...input, kind: "preorder" });
export const createServiceRequest = (input: Omit<InquiryInput, "kind"> & { device: string; problem: string; service_name?: string }) =>
  post<InquiryResponse>("inquiry", { ...input, kind: "service" });

export const getInquiryStatus = (num: string, phone4: string) =>
  get<{
    id: string;
    num: string;
    kind: InquiryKind;
    status: string;
    title: string;
    estimate: number | null;
    final_estimate: number | null;
    manager_note: string | null;
    deal_num: string | null;
    repair_num: string | null;
    preorder_num: string | null;
    created_at: string;
    updated_at: string;
  } | null>("inquiry-status", { num, phone: phone4 }, false);

export type TradeInCatalogModel = {
  id: string;
  family: string;
  name: string;
  year: number | null;
  memories: string[];
  colors: string[];
  options: Record<string, unknown>;
  retail_min_price: number | null;
};

export const getTradeInCatalog = () => get<{ models: TradeInCatalogModel[] }>("tradein-catalog");

/* ---------- профиль покупателя и бонусная программа ---------- */
export type CustomerProfile = {
  found: boolean;
  customer?: { id: string; name: string; phone: string; email: string | null; discount: number; bonus_balance: number };
  loyalty?: { on?: boolean; earn_pct?: number; max_pay_pct?: number; welcome?: number };
  orders?: { num: string; status: string; paid: boolean; total: number; created_at: string }[];
  repairs?: { num: string; device: string; status: string; estimate: number; final_price: number; created_at: string }[];
  inquiries?: { num: string; kind: InquiryKind; status: string; title: string; estimate: number | null; final_estimate: number | null; created_at: string }[];
};

export const getCustomerProfile = (phone: string) => get<CustomerProfile>("customer", { phone }, false);

/* ---------- статус и онлайн-согласование ремонта ---------- */
export type RepairQuote = {
  num: string; device: string; status: string; problem: string; diagnosis: string | null;
  works: { name: string; qty: number; price: number }[]; parts: { name: string; qty: number; price: number }[];
  total: number; paid: number; due_date: string | null; can_decide: boolean;
  decision: { decision: "yes" | "no"; at: string; sum: number; comment: string | null } | null;
  shop: { name: string; phone: string | null; address: string | null };
};
export const getRepairQuote = (num: string, t: string) => get<RepairQuote | null>("repair-quote", { num, t }, false);
export const getRepairStatus = (num: string, phone4: string) => get<Record<string, unknown> | null>("repair-status", { num, phone: phone4 }, false);
export const decideRepair = (num: string, t: string, decision: "yes" | "no", comment = "") =>
  post<RepairQuote & { ok: boolean }>("repair-decide", { num, t, decision, comment });