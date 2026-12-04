"""Inventory CRM controls on the bundled local fixture and emit a JSON report.

Run with the same Playwright Python and CHROMIUM_BIN as startup_assets.py.
The audit opens controls without submitting forms or using a live database.
"""

import argparse
import asyncio
from collections import Counter
from functools import partial
from http.server import ThreadingHTTPServer
import json
import os
from pathlib import Path
import sys
import tempfile
from threading import Thread

from playwright.async_api import async_playwright

from startup_assets import Handler, MOCK_DB, stage


ROLES = ("owner", "manager", "seller", "master", "storekeeper")
FIXTURES = """
    Object.assign(data.settings[0], {shop_name:'CRM — проверка', site_orders:true});
    data.staff.id=active.user.id;
    data.staff.role=params.get('role')||'owner';
    data.staff.must_change_password=params.has('forcePassword');
    const today=new Date().toISOString();
    data.points.push({id:'point-2',name:'Вторая точка',is_active:true,cash_wh:'wh-2',service_wh:'wh-2'});
    data.warehouses.push({id:'wh-2',name:'Второй склад',point_id:'point-2',is_active:true});
    data.categories.push({id:'device',name:'Телефоны',is_device:true});
    data.products.push({id:'phone',name:'Телефон',category_id:'device',condition:'used',price:20000,track_serial:true});
    data.units.push({id:'serial',product_id:'phone',warehouse_id:'wh',status:'in_stock',serial_no:'AUDIT-012'});
    data.stock.push({product_id:'phone',warehouse_id:'wh',qty:1});
    Object.assign(data, {
      suppliers:[{id:'supplier',name:'Поставщик'}],
      services:[{id:'service',name:'Диагностика',price:500}],
      apple_models:[{id:'model',name:'iPhone 16',family:'iPhone',is_active:true,memories:['128 ГБ'],colors:['Белый']}],
      repairs:['work','ready','approve'].map(status=>({id:'repair-'+status,num:'Р-'+status,status,
        device:'Тестовый телефон',customer_id:'client',point_id:point,created_at:today,
        repair_services:[{id:1,name:'Диагностика',price:500,qty:1}]})),
      stock_docs:[{id:'doc',num:'П-1',type:'in',status:'draft',wh_to:'wh',supplier_id:'supplier',created_at:today,
        stock_doc_lines:[{id:1,product_id:'product',qty:1,cost:100}]}],
      shifts:params.has('closed')?[]:[{id:'shift',num:'С-1',point_id:point,status:'open',opened_at:today,open_cash:5000}],
      sales:[{id:'sale',num:'Ч-1',point_id:point,warehouse_id:'wh',shift_id:'shift',customer_id:'client',
        channel:'store',status:'done',total:500,created_at:today,
        sale_items:[{id:1,product_id:'product',name:'Чехол',qty:1,price:500}],
        sale_payments:[{method:'cash',amount:500}]}],
      preorders:[{id:'preorder',num:'З-1',point_id:point,customer_id:'client',product_id:'phone',
        status:'arrived',price:20000,paid:500,created_at:today}],
      site_orders:[{id:'order',num:'С-1',status:'new',name:'Клиент для теста',created_at:today}],
      fin_accounts:[{id:'bank',name:'Банк',kind:'bank'},{id:'cash',name:'Касса',kind:'drawer',point_id:point}],
      fin_categories:[{id:'income',name:'Доход',kind:'in'},{id:'expense',name:'Расход',kind:'out'}],
      debts:[{id:'debt',num:'Д-1',direction:'out',kind:'supplier',counterparty:'Поставщик',amount:500,status:'open',created_at:today}],
      fin_plans:[{id:'plan',name:'Квартплата',kind:'out',amount:1000,is_active:true,next_date:today.slice(0,10)}],
      purchase_orders:[{id:'purchase',num:'ЗП-1',supplier_id:'supplier',wh_id:'wh',status:'draft',created_at:today,
        purchase_order_lines:[{id:1,product_id:'product',qty:1,cost:100}]}]
    });
  """

OPENERS = """
  accForm bankImport bonusHist cashMove catEditToggle catForm catMergeDlg
  catMoveDlg catTreeDlg catalogNew closeShift cpFamily dealNew dealOpen dealsList
  debtDir debtNew debtOpen debtPay docType dpFamily dpOther editClient evLinkDlg
  exportDlg fcatForm finAcc finDebts finOp finOpOpen finPlan finTab importDlg
  lostNew mergeDlg modelForm mpFam mpOpen msDlg newClient newProduct newRepair
  openClient openDoc openProduct openRepair openSO openSale openShift
  openShiftDlg openUnit patOpen planPay poNew poOpen pointForm posAskParkDel
  posAskResume posCustPick posCustom posListT posPay posPickL posStep posTodayT printTab
  prodReqDel profile pzCancel pzEdit pzFamily pzMode pzMove pzNew pzOpen pzPay
  pzSell pzTab rcvNewItem rcvSupNew repCancel repCheck repIssue repMsg repPay
  repView returnDlg rqNew salesTab settingsTab sfFilters sfMode showDups soPay
  spImport spOpen staffEmail staffNew staffOpen staffTmpPass subCatNew supForm
  supTab svcForm taskNew taskNewFor taskOpen tkTab unitChosen unitHist unitPrep waitNew
  waitOpen whBoxT whForm whOpen whStock
""".split()

SCAN = r"""async ({view, openers, maxDepth, maxStates}) => {
  const visible = el => el.getClientRects().length && getComputedStyle(el).visibility === 'visible'
    && !el.closest('[hidden], [inert]');
  const text = value => (value || '').trim().replace(/\s+/g,' ');
  const pause = async () => { await Promise.resolve(); await Promise.resolve(); };
  const modal = () => document.querySelector('#scrim:not([hidden]) #modal');
  const root = () => modal() || (view === 'login' ? document.querySelector('#login') : document.querySelector('.app'));
  const selector = 'input:not([type=hidden]):not([type=button]):not([type=submit]):not([type=reset]), select, textarea, [contenteditable]:not([contenteditable=false]), [role=combobox], [role=switch], [role=spinbutton]';
  const capture = () => {
    const surface = root();
    const actions = [...new Set([...surface.querySelectorAll('[data-act]')].map(el=>el.dataset.act))];
    const title = text(surface.querySelector(modal() ? '.m-h h2' : (view === 'login' ? 'h1' : 'h1, #view-title'))?.textContent);
    const fields = [...surface.querySelectorAll(selector)].filter(visible).map(el => {
      const labelledby = text(el.getAttribute('aria-labelledby'));
      const references = labelledby.split(/\s+/).filter(Boolean).map(id=>document.getElementById(id));
      const associated = text([...(el.labels||[])].map(label=>label.textContent).join(' '));
      const directName = text(el.getAttribute('aria-label'));
      const titleName = text(el.title);
      const placeholder = text(el.placeholder);
      const name = text(references.map(label=>label?.textContent).join(' ')) || directName || associated || titleName;
      const data = [...el.attributes].map(attr=>attr.name).filter(attr=>attr.startsWith('data-'));
      const disabled = el.matches(':disabled,[aria-disabled=true]');
      const id = el.id;
      const rules = Object.fromEntries(actions.flatMap(action=>{
        const rule = App.FORM_RULES?.[action]?.[id];
        return rule ? [[action,rule]] : [];
      }));
      const flags = [];
      if (!name) flags.push(placeholder ? 'placeholder-only' : 'missing-name-source');
      if (references.some(label=>!label)) flags.push('broken-aria-labelledby');
      if (id && document.querySelectorAll('#'+CSS.escape(id)).length>1) flags.push('duplicate-id');
      if (el.validity?.badInput || el.validity?.rangeOverflow || el.validity?.rangeUnderflow) flags.push('invalid-initial-number');
      if (el.tagName==='SELECT' && !el.options.length) flags.push('select-without-options');
      return {id, name, placeholder, type:el.type || el.getAttribute('role') || el.tagName.toLowerCase(),
        data, disabled, required:!!el.required||el.getAttribute('aria-required')==='true'||
          Object.values(rules).some(rule=>rule.split(' ').includes('req')), rules,
        readOnly:!!el.readOnly, tabIndex:el.tabIndex, flags};
    });
    return {title, modal:!!modal(), fields};
  };
  const allowed = new Set(openers);
  const controls = () => {
    const nodes = [...root().querySelectorAll('[data-act], details:not([open]) > summary, #lgSwitch, #lgForgot')].filter(visible);
    const keys = new Map();
    return nodes.flatMap(el=>{
      if (el.matches('summary')) {
        const label = text(el.textContent);
        if (!label) return [];
        const key = JSON.stringify(['details', label]);
        if (keys.has(key)) return [];
        keys.set(key, true);
        return [{action:'details', id:label, el}];
      }
      if ((!allowed.has(el.dataset.act) && !(view==='login' && ['lgSwitch','lgForgot'].includes(el.id)))
          || el.matches(':disabled, [aria-disabled=true]')) return [];
      const action = el.dataset.act || el.id;
      const key = JSON.stringify([action, el.dataset.id || '']);
      if (keys.has(key)) return [];
      keys.set(key, true);
      return [{action, id:el.dataset.id || '', el}];
    });
  };
  const initialUi = structuredClone(App.ui);
  const initialCart = App.pos && structuredClone(App.pos);
  const states = [], skipped = [], seen = new Set(), todo = [[]];
  let attempted = 0;
  while (todo.length && attempted++ < maxStates) {
    const path = todo.shift();
    if (path.length) {
      App.closeModal();
      if (view === 'login') App.showLogin();
      else {
        for (const key of Object.keys(App.ui)) delete App.ui[key];
        Object.assign(App.ui, structuredClone(initialUi));
        if (initialCart) Object.assign(App.pos, structuredClone(initialCart));
        history.replaceState(null, '', '#'+view);
        await App.route();
      }
      let missing;
      for (const step of path) {
        const node = controls().find(c=>c.action===step.action && c.id===step.id)?.el;
        if (!node) { missing=step; break; }
        node.click();
        await pause();
      }
      if (missing) { skipped.push({path, reason:'control no longer visible'}); continue; }
    }
    const state = capture();
    const edges = controls().map(({action,id})=>({action,id}));
    const signature = JSON.stringify([App.ui.view,state,edges]);
    if (seen.has(signature)) continue;
    seen.add(signature);
    states.push({path, ...state});
    if (path.length<maxDepth) {
      for (const edge of edges) {
        if (!path.some(p=>p.action===edge.action && p.id===edge.id)) todo.push([...path,edge]);
      }
    } else if (edges.length) skipped.push({path, reason:'depth limit', edges});
  }
  return {states, skipped, queued:todo.length};
}"""


async def audit(browser, origin, roles):
    scenarios = []
    options = {"openers": OPENERS, "maxDepth": 3, "maxStates": 90}
    for layout, workspaces in [("classic", ("crm", "pos", "service")),
                              ("pilot", ("crm", "pos", "service", "inventory"))]:
        for role in roles:
            context = await browser.new_context(service_workers="block")
            await context.route("**/*", lambda route: route.continue_()
                                if route.request.url.startswith(origin + "/")
                                and route.request.method in {"GET", "HEAD"} else route.abort())
            page = await context.new_page()
            errors = []
            page.on("pageerror", lambda error: errors.append(str(error)))
            if layout == "classic" and role == roles[0]:
                for login, parameter in [("sign-in", "signedOut"), ("forced-password", "forcePassword")]:
                    await page.goto(f"{origin}/?ws=crm&{parameter}")
                    await page.locator("#login h1").wait_for()
                    result = await page.evaluate(SCAN, {"view": "login", **options})
                    scenarios.append({"layout": layout, "role": "auth", "workspace": "crm",
                                      "view": login, **result})
            for workspace in workspaces:
                mode = "&classic=1" if layout == "classic" else ""
                suffix = f"/?ws={workspace}&role={role}{mode}"
                await page.goto(origin + suffix)
                await page.wait_for_function("window.App?.ui?.view && document.querySelector('#main').children.length")
                views = await page.evaluate("App.wsList().includes(App.ws) && App.NAV.filter(n=>App.navAllowed(n[0])).map(n=>n[0])")
                if await page.evaluate("App.ws") != workspace:
                    continue
                print(f"{layout} {role} {workspace}: {len(views)} screens", file=sys.stderr)
                for view in views:
                    await page.evaluate("""async view=>{
                      App.closeModal();
                      history.replaceState(null,'','#'+view);
                      await App.route();
                    }""", view)
                    result = await page.evaluate(SCAN, {"view": view, **options})
                    scenarios.append({"layout": layout, "role": role, "workspace": workspace,
                                      "view": view, **result})
            if errors:
                scenarios.append({"layout": layout, "role": role, "pageErrors": errors})
            await context.close()
    return scenarios


def summarize(scenarios):
    scanned = [item for item in scenarios if "states" in item]
    states = [state for item in scanned for state in item["states"]]
    fields = [field for state in states for field in state["fields"]]
    return {"screens": sorted({item["view"] for item in scanned}),
            "screenVisits": len(scanned), "states": len(states),
            "modalStates": sum(state["modal"] for state in states), "controlObservations": len(fields),
            "distinctLiteralIDs": len({field["id"] for field in fields if field["id"]}),
            "observationsWithoutID": sum(not field["id"] for field in fields),
            "flags": Counter(flag for field in fields for flag in field["flags"]),
            "skips": Counter(skip["reason"] for item in scanned for skip in item["skipped"]),
            "queuedAtStateLimit": sum(item["queued"] for item in scanned),
            "pageErrors": sum(len(item.get("pageErrors", [])) for item in scenarios)}


async def run(origin, roles):
    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(executable_path=os.environ.get("CHROMIUM_BIN"))
        return await audit(browser, origin, roles)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, help="Write the full inventory as JSON")
    parser.add_argument("--role", choices=ROLES, action="append", help="Limit to one or more staff roles")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as tmp:
        directory = Path(tmp)
        stage(directory, "crm-fields-audit")
        mock = MOCK_DB.replace("id:'owner'}}", "id:params.get('role')||'owner'}}", 1)
        assert mock != MOCK_DB and "window.changeStock" in mock
        mock = mock.replace("  window.changeStock", FIXTURES + "  window.changeStock", 1)
        (directory / "js/vendor/supabase.js").write_text(mock, encoding="utf-8")
        handler = partial(Handler, directory=directory)
        with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
            server.requests = Counter()
            server.unavailable = set()
            server.fail_once = set()
            Thread(target=server.serve_forever, daemon=True).start()
            try:
                scenarios = asyncio.run(run(f"http://127.0.0.1:{server.server_port}", args.role or ROLES))
            finally:
                server.shutdown()
    summary = summarize(scenarios)
    if args.output:
        args.output.write_text(json.dumps({"summary": summary, "scenarios": scenarios},
                                          ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(summary, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
