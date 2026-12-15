"""Manual route matrix for the local PWA bundle. Requires only the existing UI fixtures."""
import csv
import os
from pathlib import Path
from tempfile import TemporaryDirectory

from crm_workflows import ROLES, setup, sync_playwright
from startup_assets import stage


def main():
    errors=[]
    with TemporaryDirectory() as tmp, sync_playwright() as pw:
        root=Path(tmp)
        stage(root,"store-matrix")
        browser=pw.chromium.launch(executable_path=os.getenv("CHROMIUM_BIN"))
        rows=[]
        for width in (390,1440,320,810,1024):
            for role in ROLES:
                page=setup(browser,width,role,errors,root=root)
                checks=page.evaluate("""async()=>{
                  const screens=App.NAV.map(([id])=>id).filter(id=>App.workspaceFor(id));
                  const result=[];
                  for(const id of screens){
                    try{
                      const ws=id==='pos'?'pos':id==='repairs'?'service':'crm';
                      const target=App.wsAllowed(ws)&&App.navAllowed(id,ws)?ws:App.workspaceFor(id);
                      await App.changeWorkspace(target,id);
                      await new Promise(requestAnimationFrame);
                      const issues=[];
                      if(App.ui.view!==id||!document.querySelector('#view').innerText.trim())issues.push('blank or redirected');
                      if(document.documentElement.scrollWidth>innerWidth+1)issues.push('page overflow');
                      for(const b of document.querySelectorAll('#main [data-act]')){
                        if(!b.disabled&&b.getClientRects().length&&typeof App.ACT[b.dataset.act]!=='function')
                          issues.push('missing '+b.dataset.act);
                      }
                      result.push([id,location.search+location.hash,App.ui.view,issues.join(', ')]);
                    }catch(e){result.push([id,location.hash,App.ui.view,e.message])}
                  }
                  return result
                }""")
                assert checks
                for section,url,actual,issue in checks:
                    rows.append([section,role,width,url,"Открыть экран","Есть содержимое, нет прокрутки страницы по горизонтали, видимые действия зарегистрированы",
                                 actual,issue or "Без ошибок","не прошёл" if issue else "прошёл"])
                    if issue:
                        errors.append((width,role,section,issue))
                print(width,role,len(checks),flush=True)
                page.close()
        browser.close()
        output=os.getenv("STORE_MATRIX")
        if output:
            with Path(output).open("w",encoding="utf-8-sig",newline="") as file:
                writer=csv.writer(file,delimiter=";")
                writer.writerow(["Раздел","Роль","Ширина","Адрес","Шаг","Ожидание","Открыт","Факт","Статус"])
                writer.writerows(rows)
        print("Total",len(rows))
    assert not errors,errors


if __name__=="__main__":
    main()
