"""Playwright E2E проверка интеграции GlitchTip / @sentry/browser в собранной CRM (с пустым и с заданным DSN)."""
import json
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from cashier_checkout import ORIGIN, serve_fixture
import startup_assets
from crm_workflows import SAMPLE

ROOT = Path(__file__).resolve().parents[2]
TRACKER_ORIGIN = "https://errors.icase.test"


def build_stage(tmp_dir: Path, dsn: str) -> Path:
    stage = tmp_dir / ("crm-dsn" if dsn else "crm-nodsn")
    stage.mkdir(parents=True, exist_ok=True)
    for item in [
        "index.html",
        "styles.css",
        "sw.js",
        "manifest.webmanifest",
        "manifest-pos.webmanifest",
        "manifest-service.webmanifest",
    ]:
        shutil.copy2(ROOT / item, stage / item)
    shutil.copytree(ROOT / "icons", stage / "icons")
    shutil.copytree(ROOT / "js", stage / "js")

    mock_db = startup_assets.MOCK_DB.replace("  const data={", "  const data=window.fixture={" + SAMPLE)
    (stage / "js" / "vendor" / "supabase.js").write_text(mock_db, encoding="utf-8")
    (stage / "js" / "config.js").write_text(
        f'window.ICASE_CONFIG = {{\n'
        f'  supabaseUrl: "{ORIGIN}",\n'
        f'  supabaseKey: "anon-test-key",\n'
        f'  allowSignup: false,\n'
        f'  emailRecovery: false,\n'
        f'  version: "e2e-v234",\n'
        f'  glitchtipDsn: {json.dumps(dsn)}\n'
        f'}};\n',
        encoding="utf-8",
    )
    subprocess.run(
        ["python3", str(ROOT / "deploy" / "bundle-web.py"), str(stage), "e2e-v234"],
        check=True,
    )
    # Проверка инвариантов бандлинга startup_assets.py
    html = (stage / "index.html").read_text(encoding="utf-8")
    scripts = startup_assets.SCRIPTS.findall(html)
    assert 0 < len(scripts) <= 12, f"Стартовых скриптов должно быть <= 12, получено: {len(scripts)}"
    assert len(re.findall(r'<script src="js/', html)) == 3, "Ожидалось ровно 3 синхронных startup-скрипта"
    return stage


def attach_routes(context, stage_dir: Path, envelopes: list):
    def route(r):
        url = urlsplit(r.request.url)
        full_origin = f"{url.scheme}://{url.netloc}"
        if full_origin == TRACKER_ORIGIN:
            envelopes.append({
                "method": r.request.method,
                "path": url.path + (f"?{url.query}" if url.query else ""),
                "body": r.request.post_data or "",
            })
            return r.fulfill(
                status=200,
                headers={"Access-Control-Allow-Origin": "*", "Content-Type": "application/json"},
                body='{"id":"e2e-event-1"}',
            )
        if r.request.method != "GET" or full_origin != ORIGIN:
            return r.abort()
        if url.path == "/":
            return r.fulfill(body=(stage_dir / "index.html").read_text(encoding="utf-8"), content_type="text/html; charset=utf-8")
        return serve_fixture(r, stage_dir)

    context.route("**/*", route)


def main():
    with tempfile.TemporaryDirectory(prefix="icase_glitchtip_e2e_") as tmp:
        tmp_path = Path(tmp)
        stage_nodsn = build_stage(tmp_path, "")
        stage_dsn = build_stage(tmp_path, f"{TRACKER_ORIGIN.replace('https://', 'https://0123456789abcdef0123456789abcdef@')}/1")

        with sync_playwright() as pw:
            browser = pw.chromium.launch()

            # 1. Пустой GLITCHTIP_DSN: 0 ошибок консоли, 0 ошибок страницы, касса стартует чисто (no-op)
            envelopes_a = []
            ctx_a = browser.new_context(viewport={"width": 1280, "height": 800}, service_workers="block")
            attach_routes(ctx_a, stage_nodsn, envelopes_a)
            page_a = ctx_a.new_page()
            page_errors_a = []
            console_errors_a = []
            page_a.on("pageerror", lambda err: page_errors_a.append(str(err)))
            page_a.on("console", lambda msg: console_errors_a.append(msg.text) if msg.type == "error" else None)

            page_a.goto(f"{ORIGIN}/?ws=crm&openShift#dashboard")
            expect(page_a.locator(".app")).to_be_visible(timeout=15000)
            page_a.wait_for_function("window.App?.posStartup === null && Boolean(window.App?.me?.role)")

            state_a = page_a.evaluate("""() => ({
                enabled: window.App.errorTracker.isTrackerEnabled(),
                captured: window.App.captureError(new Error("No-op test"), { password: "secret" }),
                ctx: window.App.errorTracker.getTrackerContext()
            })""")
            assert state_a["enabled"] is False, state_a
            assert state_a["captured"] is None, state_a
            assert state_a["ctx"]["userId"] == "owner", state_a
            assert state_a["ctx"]["role"] == "owner", state_a
            assert state_a["ctx"]["storeId"] == "69cd3890-5578-4228-bde5-6428708b4f48", state_a
            assert envelopes_a == [], envelopes_a
            assert page_errors_a == [], f"Ошибки страницы без DSN: {page_errors_a}"
            assert console_errors_a == [], f"Ошибки консоли без DSN: {console_errors_a}"
            ctx_a.close()

            # 2. Заданный GLITCHTIP_DSN: отправка Sentry Envelope, привязка контекста кассира и фильтрация секретов
            envelopes_b = []
            ctx_b = browser.new_context(viewport={"width": 1280, "height": 800}, service_workers="block")
            attach_routes(ctx_b, stage_dsn, envelopes_b)
            page_b = ctx_b.new_page()
            page_errors_b = []
            page_b.on("pageerror", lambda err: page_errors_b.append(str(err)))

            page_b.goto(f"{ORIGIN}/?ws=crm&openShift#dashboard")
            expect(page_b.locator(".app")).to_be_visible(timeout=15000)
            page_b.wait_for_function("window.App?.posStartup === null && Boolean(window.App?.me?.role)")

            sent_id = page_b.evaluate("""async () => {
                const id = window.App.captureError(new Error("Тестовый сбой оплаты POS"), {
                    flow: "pos_checkout",
                    receiptDraft: "Ч-900",
                    password: "cashier_password_leak",
                    token: "supabase_jwt_leak",
                    authorization: "Bearer super_secret_bearer",
                    cookie: "auth_cookie=secret123"
                });
                await window.Sentry.flush(3000);
                return id;
            }""")
            assert sent_id, "Ожидался идентификатор события от Sentry SDK"
            assert page_errors_b == [], f"Ошибки страницы с DSN: {page_errors_b}"
            assert len(envelopes_b) >= 1, "GlitchTip не получил ни одного envelope"

            error_env = next((e for e in envelopes_b if "Тестовый сбой оплаты POS" in e["body"]), None)
            assert error_env is not None, envelopes_b
            assert error_env["path"].startswith("/api/1/envelope/"), error_env["path"]

            raw_body = error_env["body"]
            for secret in ["cashier_password_leak", "supabase_jwt_leak", "super_secret_bearer", "secret123"]:
                assert secret not in raw_body, f"Секрет {secret} попал в GlitchTip envelope!"

            event_json = json.loads(raw_body.strip().splitlines()[-1])
            assert event_json["user"] == {"id": "owner"}, event_json.get("user")
            assert event_json["tags"]["user_role"] == "owner", event_json.get("tags")
            assert event_json["tags"]["store_id"] == "69cd3890-5578-4228-bde5-6428708b4f48", event_json.get("tags")
            assert event_json["extra"]["flow"] == "pos_checkout", event_json.get("extra")
            assert event_json["extra"]["receiptDraft"] == "Ч-900", event_json.get("extra")

            ctx_b.close()
            browser.close()

    print("PLAYWRIGHT GLITCHTIP E2E (EMPTY DSN + ACTIVE DSN + BUNDLE INVARIANTS + SCRUBBING): PASS")


if __name__ == "__main__":
    main()
