"""Verify the public CRM login shell, without credentials or data requests."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from html.parser import HTMLParser
import re
from urllib.error import URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener


SCRIPT = re.compile(r"js/(?:[\w-]+/)*[\w.-]+\.js(?:\?v=[A-Za-z0-9.-]+)?", re.ASCII)
STYLES = re.compile(r"styles\.css(?:\?v=[A-Za-z0-9.-]+)?", re.ASCII)
JS_MIME = {"text/javascript", "application/javascript", "application/x-javascript"}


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


def request(base, path, mime, method="HEAD"):
    try:
        with build_opener(NoRedirect()).open(
            Request(base + "/" + path, method=method), timeout=8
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


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--origin", default="https://crm.icase-dzr.ru")
    args = parser.parse_args()
    try:
        version, count = check(args.origin)
    except RuntimeError as error:
        parser.exit(1, f"Публичная CRM: {error}\n")
    print(f"Публичная CRM: версия {version}, доступны страница входа и файлы интерфейса ({count}).")
    print("Вход под сотрудником, база и операции кассы не проверялись.")


if __name__ == "__main__":
    main()
