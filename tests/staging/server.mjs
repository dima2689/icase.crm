import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { request } from 'node:https';

// Only the CI VM's Caddy and CA. No redirects, configurable destinations or service key.
export const pointName = 'QA6 Касса';
export const taskName = 'QA6 Сверить поставку';
export const productName = 'QA6 Кабель';
export const repairName = 'QA6 Телефон';

export async function connect() {
  const ca = readFileSync('/usr/local/share/ca-certificates/icase-ci.crt');
  const anon = process.env.ANON;
  assert.ok(anon && process.env.OWNER_PASSWORD, 'Missing CI fixture credentials');
  async function send(path, data, token) {
    return new Promise((resolve, reject) => {
      const req = request({
        hostname: '127.0.0.1', servername: 'api.icase.localhost', ca, port: 443, path,
        method: data === undefined ? 'GET' : 'POST',
        headers: {
          Host: 'api.icase.localhost', apikey: anon, 'Content-Type': 'application/json',
          ...(token ? { Authorization: 'Bearer ' + token } : {}),
        },
      }, res => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', chunk => { body += chunk; });
        res.on('end', () => {
          const endpoint = path.split('?')[0];
          let result;
          try { result = body.trim() ? JSON.parse(body) : null; }
          catch { reject(new Error(endpoint + ' non-JSON response ' + res.statusCode)); return; }
          if (res.statusCode < 200 || res.statusCode >= 300) {
            const code = String(result?.code ?? '').replace(/[^A-Z0-9_]/gi, '').slice(0, 20);
            reject(new Error(endpoint + ' HTTP ' + res.statusCode + ' ' + code));
          } else resolve(result);
        });
      });
      req.on('error', reject);
      req.setTimeout(15000, () => req.destroy(new Error('Local API timeout')));
      req.end(data === undefined ? undefined : JSON.stringify(data));
    });
  }
  const session = await send('/auth/v1/token?grant_type=password', {
    email: process.env.OWNER_EMAIL, password: process.env.OWNER_PASSWORD,
  });
  assert.ok(session?.access_token && session?.user?.id, 'Missing GoTrue session');
  const rest = (path, data) => send('/rest/v1/' + path, data, session.access_token);
  const rpc = (name, args = {}) => rest('rpc/' + name, args);
  async function one(table, where, columns) {
    const rows = await rest(table + '?select=' + columns + '&' + where);
    assert.equal(rows.length, 1, 'Expected one ' + table + ' row, got ' + rows.length);
    return rows[0];
  }
  const startup = await rpc('pos_startup_context');
  assert.equal(startup.employee.role, 'owner');
  assert.equal(startup.employee.id, session.user.id);
  return { actor: session.user.id, rest, rpc, one };
}

export async function seed({ actor, rest, rpc, one }) {
  const point = randomUUID();
  const product = randomUUID();
  const customer = randomUUID();
  const saleRequest = randomUUID();
  const where = 'point_id=eq.' + point;
  const pointArgs = { p_id: point, p_name: pointName, p_address: null, p_phone: null,
    p_patent_no: null, p_evotor_store_id: null, p_is_active: true };
  assert.equal(await rpc('create_point_with_warehouse', pointArgs), true);
  assert.equal(await rpc('create_point_with_warehouse', pointArgs), false);
  const { cash_wh: wh, service_wh: service } = await one('points', 'id=eq.' + point, 'cash_wh,service_wh');
  assert.ok(wh && service && wh !== service);
  await rpc('pos_shift_operation', { p_request: randomUUID(), p_point: point, p_shift: null,
    p_kind: 'open', p_amount: 0, p_note: 'QA6', p_expected: null });
  const { id: shift } = await one('shifts', where + '&status=eq.open', 'id');
  await rest('products', { id: product, name: productName, price: 123.45, track_serial: false });
  await rest('customers', { id: customer, name: 'QA6 Клиент', phone: '9900000601', source: 'Сервис' });
  await rpc('save_stock_document', {
    p_id: null, p_head: { type: 'in', wh_to: wh, request_id: randomUUID() },
    p_lines: [{ product_id: product, qty: 5, cost: 70 }], p_post: true,
  });
  const stockFilter = 'warehouse_id=eq.' + wh + '&product_id=eq.' + product;
  assert.equal(Number((await one('stock', stockFilter, 'qty')).qty), 5);
  console.log('PASS QA6 point, separate warehouses, shift and five received units');
  const args = { p_request: saleRequest, p_point: point, p_shift: shift, p_bonus: 0, p: {
    p_wh: wh, p_items: [{ product_id: product, price: 123.45, qty: 1 }],
    p_payments: [{ method: 'cash', amount: 100 }, { method: 'card', amount: 23.45 }],
  } };
  const sale = await rpc('create_pos_sale_once', args);
  assert.ok(sale);
  assert.equal(await rpc('create_pos_sale_once', args), sale);
  assert.equal(Number((await one('stock', stockFilter, 'qty')).qty), 4);
  console.log('PASS QA6 mixed payment 100 + 23.45, replay returned same sale, stock 5 -> 4');

  const common = { point_id: point, customer_id: customer };
  const preorder = await rpc('preorder_create', { p: { ...common, product_id: product,
    price: 123.45, deposit: 20, method: 'card' } });
  const repair = await rpc('repair_create', { p: { ...common, request_id: randomUUID(),
    device: repairName, problem: 'QA6 Экран', estimate: 150, prepay: 25, prepay_method: 'card' } });
  assert.ok(preorder && repair);
  console.log('PASS QA6 preorder and service intake with separate advances');
  return { actor, point, wh, service, shift, product, customer, sale, preorder, repair };
}

export async function checkpoint({ actor, rest, one }, ids) {
  assert.equal(actor, ids.actor);
  const { point, wh, service, shift, product, customer, sale, preorder, repair } = ids;
  const pointFilter = 'point_id=eq.' + point;
  const byId = id => 'id=eq.' + id;
  const [location, drawer, stock, receipt, item, payments, order, intake, task, cash] = await Promise.all([
    one('points', byId(point), 'name,cash_wh,service_wh'),
    one('shifts', pointFilter + '&status=eq.open', 'id,num'),
    one('stock', 'warehouse_id=eq.' + wh + '&product_id=eq.' + product, 'qty'),
    one('sales', pointFilter, 'id,num,shift_id,total,status'),
    one('sale_items', 'sale_id=eq.' + sale, 'id,product_id,qty,price'),
    rest('sale_payments?select=id,method,amount&sale_id=eq.' + sale + '&order=id.asc'),
    one('preorders', pointFilter, 'id,num,customer_id,product_id,price,status,sale_id'),
    one('repairs', pointFilter, 'id,num,customer_id,device,estimate,status'),
    one('tasks', pointFilter + '&assignee=eq.' + actor + '&ref_type=eq.manual', 'id,title,status,auto_key,done_by'),
    rest('cash_ops?select=id,ref,type,method,amount&shift_id=eq.' + shift + '&order=id.asc'),
  ]);
  assert.deepEqual(location, { name: pointName, cash_wh: wh, service_wh: service });
  assert.equal(drawer.id, shift);
  assert.equal(Number(stock.qty), 4);
  assert.equal(receipt.id, sale);
  assert.equal(receipt.shift_id, shift);
  assert.equal(Number(receipt.total), 123.45);
  assert.equal(item.product_id, product);
  assert.equal(Number(item.qty), 1);
  assert.equal(payments.length, 2);
  assert.deepEqual(Object.fromEntries(payments.map(p => [p.method, Number(p.amount)])), { cash: 100, card: 23.45 });
  assert.equal(order.id, preorder);
  assert.equal(order.sale_id, null);
  assert.equal(order.product_id, product);
  assert.equal(order.customer_id, customer);
  assert.equal(intake.id, repair);
  assert.equal(intake.customer_id, customer);
  assert.equal(intake.device, repairName);
  assert.equal(Number(intake.estimate), 150);
  for (const [ref, amount] of [[order.num, 20], [intake.num, 25]]) {
    const rows = cash.filter(op => op.ref === ref);
    assert.equal(rows.length, 1, 'Expected a single advance of ' + amount);
    assert.equal(Number(rows[0].amount), amount);
  }
  assert.equal(task.title, taskName);
  assert.equal(task.status, 'done');
  assert.equal(task.done_by, actor);
  assert.ok(task.auto_key.startsWith('center:' + point + ':' + actor + ':manual:'));
  return { location, drawer, stock, receipt, item, payments, order, intake, task, cash };
}
