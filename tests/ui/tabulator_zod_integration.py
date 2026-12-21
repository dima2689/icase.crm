"""Playwright E2E test for Tabulator warehouse table integration and Zod POS sale validation."""
import os
from crm_workflows import setup, sync_playwright


def test_tabulator_warehouse(page):
    page.evaluate("location.hash='stock'")
    page.wait_for_selector("#stockTabulator .tabulator-row")

    # 1. Single Tabulator instance & light theme check
    info = page.evaluate("""() => {
      const tables = window.Tabulator.findTable('#stockTabulator');
      const bg = getComputedStyle(document.querySelector('#stockTabulator')).backgroundColor;
      return { count: tables.length, sameRef: tables[0] === App.getStockTable(), bg };
    }""")
    assert info["count"] == 1 and info["sameRef"], info
    assert info["bg"] in ("rgb(255, 255, 255)", "rgba(255, 255, 255, 1)"), info

    # Seed extra products & a second warehouse to verify headerFilter (name, IMEI, warehouse), sort, pagination & replaceData
    page.evaluate("""() => {
      if (!App.byId('warehouses', 'wh2')) {
        App.S.warehouses.push({ id: 'wh2', name: 'Склад Север', pointId: App.me.pointId, active: true });
      }
      const base = App.S.products[0];
      for (let i = 1; i <= 30; i++) {
        App.S.products.push({
          ...base,
          id: 'extra_' + i,
          name: i === 1 ? 'Кабель USB-C Плетёный' : 'Аксессуар Тест #' + i,
          price: 1000 + i * 100,
          cost: 500,
          trackSerial: false,
          stock: i === 1 ? { wh2: 4 } : { [base.stock ? Object.keys(base.stock)[0] || 'wh' : 'wh']: 2 }
        });
      }
      App.S.products.push({
        ...base,
        id: 'imei_phone',
        name: 'iPhone 16 Pro 256GB Natural',
        price: 119990,
        cost: 95000,
        trackSerial: true,
        stock: { wh2: 1 }
      });
      App.S.units.push({
        id: 'u_imei_phone',
        productId: 'imei_phone',
        whId: 'wh2',
        status: 'in_stock',
        imei: '356938035643809',
        cost: 95000,
        price: 119990
      });
      App.ui.stockLimit = 25;
      App.render();
    }""")
    page.wait_for_selector("#stockTabulator .tabulator-row")

    # Verify still 1 Tabulator instance (rebuilt cleanly only when warehouse list changed, no duplicate DOM)
    assert page.evaluate("window.Tabulator.findTable('#stockTabulator').length") == 1
    table_ref_ok = page.evaluate("() => { window.__tabRef = App.getStockTable(); return !!window.__tabRef; }")
    assert table_ref_ok

    # 2. Pagination check (>25 items -> 2 pages)
    max_page = page.evaluate("App.getStockTable().getPageMax()")
    assert max_page >= 2, f"Expected >=2 pages, got {max_page}"
    page.evaluate("App.getStockTable().setPage(2)")
    assert page.evaluate("App.getStockTable().getPage()") == 2
    page.evaluate("App.getStockTable().setPage(1)")

    # 3. HeaderFilter by Name
    name_filter = page.locator('#stockTabulator .tabulator-col[tabulator-field="name"] .tabulator-header-filter input')
    name_filter.fill("Плетёный")
    page.wait_for_function("App.getStockTable().getDataCount('active') === 1")
    assert "Кабель USB-C Плетёный" in page.inner_text("#stockTabulator")
    name_filter.fill("")
    page.wait_for_function("App.getStockTable().getDataCount('active') > 10")

    # 4. HeaderFilter by IMEI / Serial
    imei_filter = page.locator('#stockTabulator .tabulator-col[tabulator-field="imeiSearch"] .tabulator-header-filter input')
    imei_filter.fill("356938035643809")
    page.wait_for_function("App.getStockTable().getDataCount('active') === 1")
    assert "iPhone 16 Pro 256GB Natural" in page.inner_text("#stockTabulator")
    imei_filter.fill("")
    page.wait_for_function("App.getStockTable().getDataCount('active') > 10")

    # 5. HeaderFilter by Warehouse/Point select
    wh_filter = page.locator("#stockTabulator select.tabulator-wh-select")
    wh_filter.select_option("wh2")
    page.wait_for_function("App.getStockTable().getDataCount('active') === 2")
    wh_filter.select_option("")
    page.wait_for_function("App.getStockTable().getDataCount('active') > 10")

    # 6. Column sorting by price
    page.evaluate("App.getStockTable().setSort('priceNum', 'desc')")
    top_price = page.evaluate("App.getStockTable().getData('active')[0].priceNum")
    assert top_price >= 119990, top_price

    # 7. Row action buttons: quickPrice modal & replaceData single-instance preservation
    page.locator('#stockTabulator [data-act="quickPrice"][data-id="imei_phone"]').click()
    page.wait_for_selector("#modal:visible")
    page.keyboard.press("Escape")

    # Simulate stock update after receipt/sale and verify replaceData updates in place without creating a new instance
    same_instance_after_update = page.evaluate("""() => {
      const p = App.byId('products', 'extra_1');
      p.stock.wh2 = 9;
      App.stockFilterInput();
      const rowData = App.getStockTable().getRow('extra_1').getData();
      return {
        sameInstance: App.getStockTable() === window.__tabRef,
        tableCount: window.Tabulator.findTable('#stockTabulator').length,
        updatedFreeQty: rowData.freeQty
      };
    }""")
    assert same_instance_after_update["sameInstance"] is True, same_instance_after_update
    assert same_instance_after_update["tableCount"] == 1, same_instance_after_update
    assert same_instance_after_update["updatedFreeQty"] == 9, same_instance_after_update


def test_zod_pos_validation(page):
    # Switch to POS and add an item to cart
    page.evaluate("""() => {
      App.changeWorkspace('pos', 'pos');
      App.pos.cart = [];
      const item = App.S.products.find(p => !p.trackSerial && App.freeQty(p, App.posWarehouse()) > 0) || App.S.products[0];
      App.posCart.posAdd(item.id);
      App.render();
    }""")
    page.wait_for_selector("#posQ")

    # Verify Zod blocked invalid payload BEFORE server call by wrapping SaleSchema.safeParse input via tampered unit meta
    blocked = page.evaluate("""async () => {
      let rpcCalled = false;
      const origRpc = App.api.rpc;
      const origCheckout = App.localPos.checkout;
      App.api.rpc = async (...a) => { rpcCalled = true; return origRpc(...a); };
      App.localPos.checkout = async (...a) => { rpcCalled = true; return origCheckout(...a); };
      try {
        // Test direct App.SaleSchema validation & POS checkout gate with invalid IMEI on a serialized phone
        const phone = App.byId('products', 'imei_phone');
        const mainWh = App.posWarehouse();
        phone.stock[mainWh] = 1;
        const unit = App.byId('units', 'u_imei_phone');
        unit.whId = mainWh;
        unit.imei = '12345'; // corrupted 5-digit IMEI
        App.pos.cart = [];
        App.posCart.posAdd('imei_phone', 'u_imei_phone');
        App.ACT.posPay('noncash');
        const chk = document.querySelector('#posPayment input[type="checkbox"]');
        if (chk) chk.checked = true;
        document.querySelector('#posPayment').dispatchEvent(new Event('input', { bubbles: true }));
        const btn = document.querySelector('#payOk');
        await App.ACT.posConfirm(null, btn);
        const toastText = document.querySelector('#toast')?.textContent || '';
        const failText = document.querySelector('#payFailure')?.textContent || '';
        return { rpcCalled, toastText, failText };
      } finally {
        App.api.rpc = origRpc;
        App.localPos.checkout = origCheckout;
      }
    }""")
    assert blocked["rpcCalled"] is False, f"RPC should have been blocked by Zod! {blocked}"
    assert "15 цифр" in blocked["toastText"] or "15 цифр" in blocked["failText"], blocked


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_BIN"))
        errors = []
        page = setup(browser, 1440, "owner", errors, "/?ws=crm&openShift#stock")
        test_tabulator_warehouse(page)
        test_zod_pos_validation(page)
        assert not errors, errors
        page.close()
        browser.close()
        print("1440 Tabulator warehouse + Zod POS sale validation E2E: ALL OK", flush=True)
