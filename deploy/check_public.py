"""Check the public CRM shell and auth health without signing in."""
import argparse
import base64
import binascii
from concurrent.futures import ThreadPoolExecutor
from html.parser import HTMLParser
import json
import re
from urllib.error import URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener


SCRIPT = re.compile(r"js/(?:[\w-]+/)*[\w.-]+\.js(?:\?v=[A-Za-z0-9.-]+)?", re.ASCII)
STYLES = re.compile(r"styles\.css(?:\?v=[A-Za-z0-9.-]+)?", re.ASCII)
JS_MIME = {"text/javascript", "application/javascript", "application/x-javascript"}
CRM_ORIGIN = "https://crm.icase-dzr.ru"
API_ORIGIN = "https://api.icase-dzr.ru"
CONFIG_URL = re.compile(r'^\s*supabaseUrl:\s*"([^"\r\n]+)"\s*,?\s*$', re.M)
CONFIG_KEY = re.compile(r'^\s*supabaseKey:\s*"([A-Za-z0-9_.-]{1,2048})"\s*,?\s*$', re.M)


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


class LoginShell(HTMLParser):
    def __init__(self):
        super().__init__()
        self.login = False
        self.styles = set()
        self.scripts = set()

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        self.login |= a.get("id") == "login"
        if tag == "link" and a.get("rel") == "stylesheet":
            path = a.get("href") or ""
            if STYLES.fullmatch(path):
                self.styles.add(path)
        if tag == "script":
            for key in ("src", "data-src"):
                path = a.get(key) or ""
                if SCRIPT.fullmatch(path):
                    self.scripts.add(path)


def request(base, path, mime, method="HEAD", headers=None):
    try:
        with build_opener(NoRedirect()).open(
            Request(base + "/" + path, method=method, headers=headers or {}), timeout=8
        ) as response:
            if response.status != 200:
                raise RuntimeError(f"/{path}: HTTP {response.status}")
            kind = response.headers.get_content_type()
            if kind not in mime:
                raise RuntimeError(f"/{path}: неожиданный Content-Type {kind}")
            if method == "GET":
                content = response.read(512001)
                if len(content) > 512000:
                    raise RuntimeError(f"/{path}: страница превысила 512 КБ")
                return content
            if response.headers.get("Content-Length") == "0":
                raise RuntimeError(f"/{path}: пустой файл")
    except URLError as error:
        detail = f"HTTP {error.code}" if hasattr(error, "code") else "нет соединения"
        raise RuntimeError(f"/{path}: {detail}") from None
    except (TimeoutError, OSError):
        raise RuntimeError(f"/{path}: сеть недоступна или истекло время ответа") from None


def check(base):
    url = urlsplit(base)
    if url.scheme != "https" and not (url.scheme == "http" and url.hostname in {"localhost", "127.0.0.1"}):
        raise RuntimeError("Нужен HTTPS-адрес CRM или локальный тестовый сервер")
    if not url.hostname or url.username or url.password or url.path not in ("", "/") or url.query or url.fragment:
        raise RuntimeError("Укажи только адрес CRM")
    base = base.rstrip("/")
    shell = LoginShell()
    shell.feed(request(base, "", {"text/html"}, "GET").decode("utf-8", errors="replace"))
    config = any(p.split("?")[0] == "js/config.js" for p in shell.scripts)
    if not shell.login or not shell.styles or not config or len(shell.scripts) < 2:
        raise RuntimeError("/: нет ожидаемой формы входа и файлов CRM")
    plan = [(path, {"text/css"}) for path in sorted(shell.styles)]
    plan.extend((path, JS_MIME) for path in sorted(shell.scripts))
    with ThreadPoolExecutor(max_workers=5) as pool:
        errors = []
        for future in [pool.submit(request, base, path, mime) for path, mime in plan]:
            try:
                future.result()
            except RuntimeError as error:
                errors.append(str(error))
        if errors:
            raise RuntimeError("\n".join(errors))
    version = next((p.split("?v=")[1] for p in sorted(shell.styles) if "?v=" in p), "не указана")
    return version, len(plan)


class AuthNotChecked(RuntimeError):
    """Public config missing or not safe to use."""


def browser_key(config, api):
    urls = CONFIG_URL.findall(config)
    keys = CONFIG_KEY.findall(config)
    if urls != [api] or len(keys) != 1:
        raise AuthNotChecked("публичная конфигурация не указывает на ожидаемый API")
    key = keys[0]
    if re.fullmatch(r"sb_publishable_[A-Za-z0-9_-]+", key):
        return key
    try:
        _, payload, _ = key.split(".")
        claims = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
        if isinstance(claims, dict) and claims.get("role") == "anon":
            return key
    except (ValueError, binascii.Error):
        pass
    raise AuthNotChecked("в конфигурации нет публичного ключа браузера")


def check_auth(crm, api):
    try:
        config = request(crm, "js/config.js", JS_MIME, "GET").decode("utf-8", errors="replace")
    except RuntimeError as error:
        raise AuthNotChecked(f"конфигурация недоступна ({error})") from None
    key = browser_key(config, api)
    raw = request(api, "auth/v1/health", {"application/json"}, "GET", {"apikey": key})
    try:
        health = json.loads(raw)
    except ValueError:
        raise RuntimeError("auth/v1/health: некорректный ответ службы входа") from None
    if not isinstance(health, dict) or health.get("name") != "GoTrue" or not health.get("version"):
        raise RuntimeError("auth/v1/health: нет ожидаемого ответа службы входа")


def report(origin, api=None):
    failed = False
    try:
        version, count = check(origin)
        print(f"Страница входа и её файлы: доступны ({count}), версия {version}.")
    except RuntimeError as error:
        print(f"Страница входа и её файлы: ошибка. {error}")
        failed = True
    if api is not None:
        try:
            check_auth(origin, api)
            print("Служба входа: отвечает (HTTP 200).")
        except AuthNotChecked as error:
            print(f"Служба входа: не проверена. {error}")
            failed = True
        except RuntimeError as error:
            print(f"Служба входа: ошибка. {error}")
            failed = True
    print("Вход сотрудника, внутренние проверки по SSH, база и операции кассы не проверялись.")
    return int(failed)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--origin", default=CRM_ORIGIN)
    parser.add_argument("--shell-only", action="store_true")
    args = parser.parse_args()
    # Only the default, pinned site may supply a key to the pinned API in CLI use.
    api = API_ORIGIN if args.origin.rstrip("/") == CRM_ORIGIN and not args.shell_only else None
    return report(args.origin, api)


if __name__ == "__main__":
    raise SystemExit(main())
