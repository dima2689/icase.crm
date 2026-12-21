"""Playwright E2E tests for IMask, Fuse.js, tinykeys, Compressor.js, and @pdfme PDF documents."""
import base64
import io
import os
from pypdf import PdfReader
from crm_workflows import setup, sync_playwright


def test_imask_inputs_and_clean_payload(page):
    # 1. Phone mask (+7 (000) 000-00-00) & clean 10-digit unmasked save in Clients modal
    page.evaluate("location.hash='clients'")
    page.wait_for_selector("#clientQ")
    page.click('[data-act="newClient"]')
    page.wait_for_selector("#cPhone")

    page.fill("#cName", "Тестовый Покупатель")
    page.click("#cPhone")
    page.keyboard.type("89001234567")
    masked_phone = page.input_value("#cPhone")
    assert masked_phone == "+7 (900) 123-45-67", f"Unexpected masked phone: {masked_phone}"

    captured_insert = page.evaluate("""async () => {
      let savedRow = null;
      const origInsert = App.api.insert;
      App.api.insert = async (table, data) => {
        if (table === 'customers') savedRow = data;
        return { id: 'cust_masked_1', ...data };
      };
      try {
        await App.ACT.saveClient('', document.querySelector('[data-act="saveClient"]'));
      } finally {
        App.api.insert = origInsert;
      }
      return savedRow;
    }""")
    assert captured_insert is not None
    assert captured_insert["phone"] == "9001234567", f"Expected clean unmasked phone, got {captured_insert}"

    # 2. Strict 15-digit IMEI mask & space-separated non-negative money mask on POS Trade-In
    page.evaluate("location.hash='pos'")
    page.wait_for_selector("#posQ")
    page.evaluate("App.ACT.tSection('trade')")
    page.wait_for_selector("#posTiI", state="visible")

    page.click("#posTiI")
    page.keyboard.type("356938035643809999")
    imei_val = page.input_value("#posTiI")
    assert imei_val == "356938035643809", f"IMEI should be capped at 15 digits, got: {imei_val}"

    page.click("#posTiA")
    page.keyboard.type("-25000")
    price_val = page.input_value("#posTiA")
    assert price_val == "25 000", f"Money mask should strip '-' and group thousands, got: {price_val}"
    ti_state = page.evaluate("({ tiAmt: App.pos.tiAmt, cleanImei: App.masks.unmaskImei(App.pos.tiImei) })")
    assert ti_state["tiAmt"] == 25000 and typeof_num(ti_state["tiAmt"]), ti_state
    assert ti_state["cleanImei"] == "356938035643809", ti_state

    # Clear Trade-In fields for subsequent tests
    page.evaluate("""() => {
      App.pos.tiImei = '';
      App.pos.tiAmt = 0;
      App.pos.tiDev = '';
      App.render();
    }""")


def typeof_num(val):
    return isinstance(val, (int, float))


def test_fuse_fuzzy_and_layout_search(page):
    page.evaluate("""() => {
      const whId = App.cashWh();
      if (!App.byId('products', 'fuse_ip15')) {
        App.S.products.push({
          id: 'fuse_ip15',
          name: 'Apple iPhone 15 Pro Max 256GB Natural',
          sku: 'IP15PM-NAT',
          brand: 'Apple',
          price: 119990,
          cost: 95000,
          trackSerial: false,
          stock: { [whId]: 3 }
        });
      }
      if (!App.byId('customers', 'fuse_c1')) {
        App.S.customers.push({
          id: 'fuse_c1',
          name: 'Владимир Захаров',
          phone: '9157778899',
          discount: 5
        });
      }
      App.render();
    }""")
    page.wait_for_selector("#posQ")

    # Wrong RU layout ("шзрщту 15" -> "iphone 15") in POS search
    page.fill("#posQ", "шзрщту 15")
    page.wait_for_selector("#posPick:not([hidden]) button")
    assert "iPhone 15 Pro Max" in page.inner_text("#posPick")

    # Typo query ("iphne 15 prm") in POS search
    page.fill("#posQ", "iphne 15 prm")
    page.wait_for_selector("#posPick:not([hidden]) button")
    assert "iPhone 15 Pro Max" in page.inner_text("#posPick")
    page.fill("#posQ", "")

    # Customer search with wrong EN layout ("dkflbvbh" -> "владимир") in Clients view
    page.evaluate("location.hash='clients'")
    page.wait_for_selector("#clientQ")
    page.fill("#clientQ", "dkflbvbh")
    page.wait_for_timeout(150)
    assert "Владимир Захаров" in page.inner_text("#view")
    page.fill("#clientQ", "")


def test_tinykeys_pos_hotkeys(page):
    page.evaluate("location.hash='pos'")
    page.wait_for_selector("#posQ")
    page.evaluate("document.activeElement?.blur()")

    # F2 focuses product search #posQ
    page.keyboard.press("F2")
    assert page.evaluate("document.activeElement?.id") == "posQ"

    # Add item to cart and press F4 (even while focus is inside #posQ) to open payment modal
    page.evaluate("""() => {
      App.pos.cart = [{
        line: 'hk_1',
        productId: 'fuse_ip15',
        name: 'Apple iPhone 15 Pro Max 256GB Natural',
        qty: 1,
        price: 119990,
        disc: 0,
        cost: 95000,
        warranty: 12
      }];
      App.render();
      document.getElementById('posQ')?.focus();
    }""")
    page.keyboard.press("F4")
    page.wait_for_selector("#scrim:not([hidden]) #posPayment")

    # Escape closes the open payment modal even when focus is inside an input (#payGot)
    if page.is_visible("#payGot"):
        page.focus("#payGot")
    page.keyboard.press("Escape")
    page.wait_for_function("document.getElementById('scrim').hidden === true")

    # Clean cart
    page.evaluate("App.ACT.posClear()")


def test_compressorjs_photo_shrink(page):
    ratio = page.evaluate("""async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 2600;
      canvas.height = 1950;
      const ctx = canvas.getContext('2d');
      const grad = ctx.createLinearGradient(0, 0, 2600, 1950);
      grad.addColorStop(0, '#1e3a8a');
      grad.addColorStop(0.5, '#f59e0b');
      grad.addColorStop(1, '#10b981');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 2600, 1950);
      for (let i = 0; i < 120; i++) {
        ctx.fillStyle = i % 2 ? '#ffffff' : '#0f172a';
        ctx.fillRect((i * 73) % 2500, (i * 59) % 1850, 90, 60);
      }
      const rawBlob = await new Promise(r => canvas.toBlob(r, 'image/png'));
      const rawFile = new File([rawBlob], 'intake-huge.png', { type: 'image/png' });
      const compressed = await App.compressImage(rawFile);

      const img = await new Promise((ok, err) => {
        const i = new Image();
        const u = URL.createObjectURL(compressed);
        i.onload = () => { URL.revokeObjectURL(u); ok(i); };
        i.onerror = err;
        i.src = u;
      });
      return {
        rawSize: rawFile.size,
        compressedSize: compressed.size,
        mime: compressed.type,
        width: img.width,
        height: img.height
      };
    }""")
    assert ratio["mime"] == "image/jpeg", ratio
    assert ratio["width"] <= 1600 and ratio["height"] <= 1600, ratio
    assert ratio["compressedSize"] < ratio["rawSize"], ratio


def test_pdfme_cyrillic_documents_and_buttons(page):
    # Seed a sale, a repair, and a buyout deal, verify "Печать PDF" buttons exist in UI and generate crisp Cyrillic PDFs
    pdf_payloads = page.evaluate("""async () => {
      const openedUrls = [];
      const origOpen = window.open;
      window.open = (url) => { openedUrls.push(url); return { focus(){} }; };

      const whId = App.cashWh();
      const ptId = App.point()?.id;
      App.S.sales.unshift({
        id: 'sale_pdf_1',
        num: 'ПР-777',
        pointId: ptId,
        whId,
        customerId: 'fuse_c1',
        total: 119990,
        discount: 0,
        payments: [{ method: 'card', amount: 119990 }],
        createdAt: '2026-12-21T10:00:00Z',
        by: App.me.id,
        items: [{
          line: 'l1',
          productId: 'fuse_ip15',
          name: 'Apple iPhone 15 Pro Max 256GB',
          serial: '356938035643809',
          qty: 1,
          price: 119990,
          disc: 0,
          warranty: 12
        }]
      });

      App.S.repairs.unshift({
        id: 'rep_pdf_1',
        num: 'Р-888',
        pointId: ptId,
        customerId: 'fuse_c1',
        device: 'iPhone 14 Pro 256GB',
        imei: '351234567890123',
        problem: 'Замена дисплейного модуля',
        kit: 'Силиконовый чехол',
        appearance: 'Царапины на корпусе',
        estimate: 19500,
        status: 'new',
        createdAt: '2026-12-21T11:00:00Z',
        by: App.me.id
      });

      App.S.deals.unshift({
        id: 'deal_pdf_1',
        num: 'ВК-999',
        kind: 'buyout',
        status: 'open',
        customerId: 'fuse_c1',
        device: 'iPhone 13 Pro 128GB Sierra Blue',
        imei: '359998887776665',
        amount: 42000,
        payMethod: 'cash',
        createdAt: '2026-12-21T12:00:00Z',
        by: App.me.id,
        person: {
          name: 'Владимир Захаров',
          doc: '2214 987654',
          issued: 'УМВД России',
          issued_date: '2019-04-12'
        }
      });

      // Check UI buttons exist in Sale modal, Repair modal, and Buyout Deal modal
      App.ACT.openSale('sale_pdf_1');
      const hasSaleBtn = !!document.querySelector('#modal [data-act="pdfWarranty"][data-id="sale_pdf_1"]');
      App.closeModal();

      App.ACT.openRepair('rep_pdf_1');
      const hasRepairBtn = !!document.querySelector('#modal [data-act="pdfRepairAct"][data-id="rep_pdf_1"]');
      App.closeModal();

      App.ACT.dealOpen('deal_pdf_1');
      const hasBuyoutBtn = !!document.querySelector('#modal [data-act="pdfBuyout"][data-id="deal_pdf_1"]');
      App.closeModal();

      const toB64 = (u8) => {
        let bin = '';
        for (let i = 0; i < u8.length; i++) bin += String.fromCharCode(u8[i]);
        return btoa(bin);
      };

      const w = await App.pdfDocs.generateWarrantyPdf('sale_pdf_1');
      const r = await App.pdfDocs.generateRepairActPdf('rep_pdf_1');
      const b = await App.pdfDocs.generateBuyoutPdf('deal_pdf_1');
      window.open = origOpen;

      return {
        hasSaleBtn,
        hasRepairBtn,
        hasBuyoutBtn,
        openedCount: openedUrls.length,
        warrantyB64: toB64(w.bytes),
        repairB64: toB64(r.bytes),
        buyoutB64: toB64(b.bytes)
      };
    }""")

    assert pdf_payloads["hasSaleBtn"] is True
    assert pdf_payloads["hasRepairBtn"] is True
    assert pdf_payloads["hasBuyoutBtn"] is True
    assert pdf_payloads["openedCount"] == 3

    def extract_pdf_text(b64_str):
        raw = base64.b64decode(b64_str)
        assert raw.startswith(b"%PDF-")
        reader = PdfReader(io.BytesIO(raw))
        return "\n".join(pg.extract_text() or "" for pg in reader.pages)

    w_text = extract_pdf_text(pdf_payloads["warrantyB64"])
    assert "ГАРАНТИЙНЫЙ ТАЛОН" in w_text, w_text
    assert "Apple iPhone 15 Pro Max 256GB" in w_text, w_text
    assert "356938035643809" in w_text, w_text
    assert "12 мес." in w_text, w_text

    r_text = extract_pdf_text(pdf_payloads["repairB64"])
    assert "АКТ ПРИЁМА В РЕМОНТ" in r_text, r_text
    assert "Р-888" in r_text, r_text
    assert "Замена дисплейного модуля" in r_text, r_text

    b_text = extract_pdf_text(pdf_payloads["buyoutB64"])
    assert "ДОГОВОР КУПЛИ-ПРОДАЖИ" in b_text, b_text
    assert "ВК-999" in b_text, b_text
    assert "Владимир Захаров" in b_text, b_text
    assert "359998887776665" in b_text, b_text


def main():
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_BIN") or None)
        errors = []
        page = setup(browser, 1440, "owner", errors, "/?ws=crm&openShift#pos")
        test_imask_inputs_and_clean_payload(page)
        test_fuse_fuzzy_and_layout_search(page)
        test_tinykeys_pos_hotkeys(page)
        test_compressorjs_photo_shrink(page)
        test_pdfme_cyrillic_documents_and_buttons(page)
        assert not errors, errors
        page.close()
        browser.close()
    print("pos_ux_libraries.py: ALL E2E TESTS PASSED", flush=True)


if __name__ == "__main__":
    main()
