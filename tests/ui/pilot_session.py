"""Real vendored auth SDK with synthetic credentials and an isolated browser origin."""
import os
import time
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
ORIGIN = 'https://session.test'
HTML = """<script>window.ICASE_CONFIG={supabaseUrl:location.origin,supabaseKey:"fixture"}</script>
<script src="/js/vendor/supabase.js"></script>
<script src="/js/core.js"></script>
<script src="/js/db.js"></script>"""


def fixture(route):
    url = route.request.url
    if url == ORIGIN + '/legacy':
        return route.fulfill(content_type='text/html',body="""<script src="/js/vendor/supabase.js"></script>
        <script>const client=supabase.createClient(location.origin,'fixture')</script>""")
    if url == ORIGIN + '/':
        return route.fulfill(body=HTML,content_type='text/html')
    if url.startswith(ORIGIN+'/auth/v1/token?grant_type=password'):
        return route.fulfill(json={
            'access_token':'qa.session.opaque', 'refresh_token':'qa.refresh',
            'token_type':'bearer', 'expires_in':3600, 'expires_at':int(time.time())+3600,
            'user':{'id':'employee','email':'employee@shop.test'},
        })
    if url.startswith(ORIGIN+'/auth/v1/logout'):
        return route.fulfill(status=204)
    for name in ('vendor/supabase.js','core.js','db.js'):
        if url == ORIGIN+'/js/'+name:
            return route.fulfill(path=ROOT/'js'/name,content_type='application/javascript')
    return route.abort()


def main():
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'))
        context=browser.new_context(service_workers='block')
        context.route('**/*',fixture)
        page=context.new_page()
        page.goto(ORIGIN)
        page.evaluate("App.auth.signIn('employee@shop.test','fixture-only')")
        check="async()=> (await App.sb.auth.getSession()).data.session?.user.id || null"
        assert page.evaluate(check)=='employee'
        clean="!JSON.stringify(localStorage).includes('qa.refresh')"
        assert page.evaluate(clean),'SDK persisted an auth token in localStorage'
        page.close()
        page=context.new_page()
        page.goto(ORIGIN)
        assert page.evaluate(check)=='employee'
        page.evaluate("App.sb.auth.signOut()")
        page.reload()
        assert not page.evaluate(check)
        assert page.evaluate(clean)
        page.goto(ORIGIN+'/legacy')
        page.evaluate("""client.auth.signInWithPassword({email:'employee@shop.test',password:'fixture-only'})""")
        assert not page.evaluate(clean),'legacy SDK fixture must reproduce old behavior'
        page.goto(ORIGIN)
        assert page.evaluate(check)=='employee' and page.evaluate(clean)
        page.evaluate("App.sb.auth.signOut()")
        page.reload()
        assert not page.evaluate(check)
        print('PASS existing SDK session migrated, old copy removed, logout persisted')
        browser.close()
        print('PASS SDK sign-in, storage, tab restart and sign-out')


if __name__=='__main__':
    main()
