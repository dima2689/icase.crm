"""Audit the production-style bundle against local, synthetic data only."""
import csv
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from crm_workflows import ROOT, setup, sync_playwright
from startup_assets import stage

AUDIT = (ROOT / "tests/ui/layout-audit.js").read_text()
OUTPUT = Path(os.getenv("APPEARANCE_OUTPUT", "/tmp/icase-appearance"))
OUTPUT.mkdir(parents=True, exist_ok=True)


def preference_check(browser, root, errors):
    p = setup(browser, 390, "owner", errors, root=root)
    p.emulate_media(color_scheme="dark")
    p.evaluate("localStorage.setItem('icase_theme','dark')")
    p.reload()
    p.wait_for_function("window.App?.me?.role")
    assert p.locator("html").get_attribute("data-theme")=="light"
    assert p.locator("html").get_attribute("data-density")=="comfortable"
    assert p.locator('meta[name=color-scheme]').get_attribute('content')=="only light"
    p.click(".menu-btn")
    assert p.locator("#rail .nav-section").count()==5
    p.keyboard.press("Escape")
    p.wait_for_selector("#railDim",state="hidden")
    p.click(".menu-btn")
    p.click("#who [data-act=profile]")
    assert p.locator("#modal").evaluate("""el=>{
        const r=el.getBoundingClientRect();
        return r.height <= innerHeight*.92+1 && Math.abs(innerHeight-r.bottom)<2
    }""")
    assert p.locator("#modal [data-pref=theme]").count()==0
    p.select_option("#modal [data-pref=density]", "compact")
    p.reload()
    p.wait_for_selector("html[data-theme=light][data-density=compact]")
    p.wait_for_function("window.App?.me?.role")
    p.evaluate("App.ACT.settingsTab('shop')")
    p.wait_for_selector("#view [data-pref=density]")
    # The audit must still catch an actual collision inside a floating field.
    field = p.locator('#sLegal')
    field.fill('ИП Иванов И. И.')
    assert not any('overlap' in issue and '#sLegal ' in issue for issue in p.evaluate(AUDIT))
    field.evaluate("el=>el.labels[0].style.transform='translateY(15px)'")
    assert any('overlap' in issue and '#sLegal ' in issue for issue in p.evaluate(AUDIT))
    field.evaluate("el=>el.labels[0].style.removeProperty('transform')")
    assert p.locator("#view [data-pref=theme]").count()==0
    assert p.input_value("#view [data-pref=density]")=="compact"
    p.select_option("#view [data-pref=density]", "comfortable")
    p.wait_for_selector("html[data-density=comfortable]")
    p.emulate_media(color_scheme="light")
    p.wait_for_selector("html[data-theme=light]")
    p.select_option('#settingsSection','data')
    assert p.locator('#view [data-act=reloadAll]').is_visible()
    assert not p.locator('.tab-strip').count()
    p.evaluate("App.ui.authUsers={}; App.ACT.settingsTab('staff')")
    assert p.locator(".permissions tbody tr").count()>=10
    assert p.locator(".permissions thead th").count()==6
    assert p.locator(".permissions tbody tr").first.locator("td.ok").count()==3
    p.close()

    p=setup(browser,1024,"owner",errors,root=root)
    p.click(".menu-btn")
    p.locator("#railDim").click(position={"x":600,"y":250})
    p.wait_for_selector("#railDim",state="hidden")
    p.evaluate("App.changeWorkspace('crm','stock')")
    p.select_option("#stockAvailability","in")
    assert p.evaluate("App.ui.sf.avail==='in'")
    p.click("#stockFilterButton")
    p.wait_for_selector("#sf_group")
    p.keyboard.press("Escape")
    p.click("[data-act=sfQuickReset]")
    assert p.evaluate("App.ui.sf.avail==='all'")
    p.close()


def check_controls(browser, root, errors):
    findings=[]
    for width in (320,390,1366):
        p=setup(browser,width,"owner",errors,root=root)
        p.evaluate("document.fonts.ready")
        if width==1366:
            trigger=p.locator(".menu-btn")
            trigger.hover()
            if p.locator("#rail.rail-peek").count():
                findings.append("menu button covered on hover")
            else:
                trigger.click()
                p.wait_for_selector("#rail.open")
                p.keyboard.press("Escape")
                p.wait_for_selector("#railDim",state="hidden")
            p.mouse.move(500,300)
        else:
            p.evaluate("""()=>{
                App.S.warehouses.push({id:"second",pointId:App.point().id,name:"Второй",active:true});
                App.changeWorkspace("crm","stock");
            }""")
            p.wait_for_selector("#stockQuickWhMob")
            for value in ("all","low","out","in","dead"):
                p.select_option("#stockAvailability",value)
                # The change handler replaces both selects. Measure the current pair
                # in one frame, without retaining handles to the previous DOM.
                sizes=p.evaluate("""async value=>{
                    await document.fonts.ready;
                    await new Promise(requestAnimationFrame);
                    const pen=document.createElement('canvas').getContext('2d');
                    return ["stockQuickWhMob","stockAvailability"].map(key=>{
                        const e=document.getElementById(key), c=getComputedStyle(e);
                        if(key==="stockAvailability" && e.value!==value)throw Error("Filter reset");
                        pen.font=c.fontWeight+" "+c.fontSize+" "+c.fontFamily;
                        return [key,pen.measureText(e.selectedOptions[0].text).width,
                                e.clientWidth-parseFloat(c.paddingLeft)-parseFloat(c.paddingRight)];
                    });
                }""",value)
                for key,needed,available in sizes:
                    if needed>available+1:findings.append((width,key,value,needed,available))
            p.select_option("#stockQuickWhMob","second")
            assert p.evaluate("App.ui.stockWh==='second'")
        p.close()
    print("Control findings",findings,flush=True)
    assert not findings,findings


def audit(browser, root, errors):
    rows=[]
    for width in (390,820,1024,1366):
        p=setup(browser,width,"owner",errors,root=root)
        if os.getenv("AUDIT_DENSITY")=="compact":
            p.evaluate("document.documentElement.dataset.density='compact'")
        for theme in ("light","dark"):
            p.emulate_media(color_scheme=theme)
            if not os.getenv("BASELINE"):
                p.wait_for_selector("html[data-theme=light]")
                p.wait_for_function("document.fonts.check('14px Inter','Товар') && [...document.fonts].some(f=>f.family==='Inter'&&f.status==='loaded')")
            for ws in ("crm","pos","service"):
                routes=p.evaluate("w=>App.NAV.map(([id])=>id).filter(id=>App.navAllowed(id,w))",ws)
                assert len(routes)=={'crm':18,'pos':5,'service':6}[ws],(ws,routes)
                for view in routes:
                    p.evaluate("([w,v])=>App.changeWorkspace(w,v)",[ws,view])
                    p.wait_for_function("id=>App.ui.view===id && !!document.querySelector('#view')?.innerText.trim()",arg=view)
                    p.evaluate("async()=>{await document.fonts.ready;await new Promise(requestAnimationFrame)}")
                    assert p.evaluate("""()=>document.documentElement.dataset.theme==='light'
                        && getComputedStyle(document.documentElement).colorScheme.includes('light')
                        && !document.querySelector('[data-pref=theme]')""")
                    issues=p.evaluate(AUDIT)
                    if width==390:
                        issues.extend(p.evaluate("""()=>[...document.querySelectorAll(
                            '#view button, #view select, #view a.btn, #view input:not([type=checkbox]), #main>.top button'
                        )].filter(el=>el.offsetWidth && el.offsetHeight && (el.offsetWidth<44 || el.offsetHeight<44))
                          .map(el=>'small target '+(el.dataset.act || el.id || el.className)+' '+el.offsetWidth+'x'+el.offsetHeight)"""))
                    if view=="settings":
                        assert p.locator("#settingsSection").is_visible() != p.locator(".settings-nav").is_visible()
                        assert not p.locator(".tabs-scroll").count()
                    if view=="analytics" and width<=1280:
                        assert p.locator("#anReport").is_visible()
                        assert p.locator("#anReport option").count()==13
                        assert not p.locator(".tabs-scroll").first.is_visible()
                    elif view in ("analytics","finance"):
                        assert p.locator(".tabs-scroll").first.evaluate(
                            "el=>getComputedStyle(el).flexWrap==='nowrap' && el.scrollHeight<=el.clientHeight+1")
                    if view=="pos" and width==820:
                        assert p.locator("#pos-panel-cart").is_visible()
                        assert p.locator("#pos-panel-catalog").is_visible()
                    if view=="pos" and width==390:
                        assert p.locator("#pos-step-cart").is_visible()
                    if width in (390,1024,1366) and (ws,view) in [('crm','dashboard'),('crm','pricing'),('crm','settings'),('crm','stock'),('service','repairs'),('pos','pos')]:
                        p.screenshot(path=OUTPUT/f"{theme}-{width}-{view}.png")
                    rows.append([width,theme,ws,view," | ".join(issues)])
        p.close()
        print(width,len(rows),flush=True)
    with (OUTPUT/"audit.csv").open("w",encoding="utf-8-sig",newline="") as f:
        writer=csv.writer(f)
        writer.writerow(["width","system_theme","workspace","view","issues"])
        writer.writerows(rows)
    failed=[r for r in rows if r[-1]]
    print("Checked",len(rows),"with findings",len(failed))
    assert len(rows)==4*2*(18+5+6) and not failed,(len(rows),failed[:3])


if __name__=="__main__":
    with TemporaryDirectory() as tmp, sync_playwright() as pw:
        root=Path(tmp)
        stage(root,"appearance")
        browser=pw.chromium.launch(executable_path=os.getenv("CHROMIUM_BIN"))
        errors=[]
        if not os.getenv("BASELINE"):
            preference_check(browser, root, errors)
            check_controls(browser, root, errors)
        if not os.getenv("PREF_ONLY"):
            audit(browser, root, errors)
        browser.close()
        assert not errors,errors
