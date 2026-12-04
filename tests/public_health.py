import base64
import concurrent.futures
from contextlib import redirect_stdout
import io
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "deploy"))
from check_public import AuthNotChecked, check, check_auth, report


SHELL = b"""<section id="login"></section>
<link rel="stylesheet" href="styles.css?v=test-build">
<link rel="stylesheet" href="https://example.invalid/external.css">
<script src="js/config.js?v=test-build"></script>
<script data-src="js/runtime-1.js?v=test-build"></script>
<script data-src="https://example.invalid/never.js"></script>"""


class Server(BaseHTTPRequestHandler):
    def reply(self):
        self.server.requests.append((self.command, self.path))
        if self.headers.get("apikey"):
            self.server.key_paths.append((self.path, self.headers["apikey"]))
        status, mime, data = self.server.urls.get(self.path, (404, "text/plain", b"missing"))
        self.send_response(status)
        if status == 302:
            self.send_header("Location", "/")
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        if self.command == "GET":
            self.wfile.write(data)

    do_GET = do_HEAD = reply

    def log_message(self, *args):
        pass


class PublicHealth(unittest.TestCase):
    def setUp(self):
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Server)
        self.server.requests = []
        self.server.key_paths = []
        self.server.urls = {
            "/": (200, "text/html", SHELL),
            "/styles.css?v=test-build": (200, "text/css", b"body{}"),
            "/js/config.js?v=test-build": (200, "application/javascript", b"config"),
            "/js/runtime-1.js?v=test-build": (200, "text/javascript", b"runtime"),
        }
        self.executor = concurrent.futures.ThreadPoolExecutor(max_workers=1)
        self.executor.submit(self.server.serve_forever)
        self.origin = f"http://127.0.0.1:{self.server.server_port}"

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.executor.shutdown()

    def auth_fixture(self, *, role="anon", url=None, status=200, data=None):
        token = base64.urlsafe_b64encode(json.dumps({"role": role}).encode()).decode().rstrip("=")
        key = f"not-signature.{token}.fixture"
        self.server.urls["/js/config.js"] = (200, "application/javascript",
            (f'window.ICASE_CONFIG = {{\n  supabaseUrl: "{url or self.origin}",\n'
              f'  supabaseKey: "{key}",\n}};').encode())
        self.server.urls["/auth/v1/health"] = (
            status, "application/json", data or b'{"name":"GoTrue","version":"test-only"}')
        return key

    def test_shell_is_healthy_when_auth_is_unavailable(self):
        key = self.auth_fixture(status=503)
        log = io.StringIO()
        with redirect_stdout(log):
            self.assertEqual(report(self.origin, self.origin), 1)
        self.assertIn("Страница входа и её файлы: доступны", log.getvalue())
        self.assertIn("Служба входа: ошибка. /auth/v1/health: HTTP 503", log.getvalue())
        self.assertNotIn(key, log.getvalue())
        self.assertEqual(self.server.key_paths, [("/auth/v1/health", key)])

    def test_both_public_checks_pass_without_accessing_internal_services(self):
        self.auth_fixture()
        log = io.StringIO()
        with redirect_stdout(log):
            self.assertEqual(report(self.origin, self.origin), 0)
        self.assertIn("Служба входа: отвечает", log.getvalue())
        self.assertIn("внутренние проверки по SSH", log.getvalue())
        self.assertEqual(set(self.server.requests), {("GET", "/"), ("GET", "/js/config.js"),
            ("GET", "/auth/v1/health"), ("HEAD", "/styles.css?v=test-build"),
            ("HEAD", "/js/config.js?v=test-build"), ("HEAD", "/js/runtime-1.js?v=test-build")})

    def test_auth_result_remains_independent_of_shell_failure(self):
        self.auth_fixture()
        self.server.urls["/"] = (503, "text/html", b"Error")
        log = io.StringIO()
        with redirect_stdout(log):
            self.assertEqual(report(self.origin, self.origin), 1)
        self.assertIn("Страница входа и её файлы: ошибка", log.getvalue())
        self.assertIn("Служба входа: отвечает", log.getvalue())

    def test_does_not_send_a_key_to_a_different_origin_or_send_other_roles(self):
        for fixture in ({"role": "service_role"}, {"url": "https://example.invalid"}):
            with self.subTest(fixture=fixture):
                self.auth_fixture(**fixture)
                with self.assertRaises(AuthNotChecked):
                    check_auth(self.origin, self.origin)
        self.assertEqual(self.server.key_paths, [])

    def test_auth_does_not_follow_redirect_or_accept_an_error_document_with_http_200(self):
        self.auth_fixture(status=302)
        with self.assertRaisesRegex(RuntimeError, "HTTP 302"):
            check_auth(self.origin, self.origin)
        self.assertNotIn(("GET", "/"), self.server.requests)
        self.auth_fixture(data=b'{"error":"unavailable"}')
        with self.assertRaisesRegex(RuntimeError, "нет ожидаемого ответа"):
            check_auth(self.origin, self.origin)

    def test_requests_only_public_shell_files_including_deferred_runtime(self):
        self.assertEqual(check(self.origin), ("test-build", 3))
        self.assertEqual(set(self.server.requests), {("GET", "/")} | {
            ("HEAD", path) for path in self.server.urls if path != "/"
        })

    def test_unavailable_deferred_bundle_fails_without_hiding_css_failure(self):
        del self.server.urls["/js/runtime-1.js?v=test-build"]
        self.server.urls["/styles.css?v=test-build"] = (503, "text/plain", b"error")
        with self.assertRaisesRegex(RuntimeError, r"(?s)styles\.css.*HTTP 503.*runtime-1\.js.*HTTP 404"):
            check(self.origin)

    def test_does_not_follow_redirect_to_login_html_for_a_script(self):
        self.server.urls["/js/runtime-1.js?v=test-build"] = (302, "text/html", b"redirect")
        with self.assertRaisesRegex(RuntimeError, r"runtime-1\.js.*HTTP 302"):
            check(self.origin)
        self.assertEqual(self.server.requests.count(("GET", "/")), 1)

    def test_detects_html_fallback_for_a_script(self):
        self.server.urls["/js/runtime-1.js?v=test-build"] = (200, "text/html", SHELL)
        with self.assertRaisesRegex(RuntimeError, r"runtime-1\.js.*Content-Type"):
            check(self.origin)

    def test_does_not_accept_proxy_error_page_returning_http_200(self):
        self.server.urls["/"] = (200, "text/html", b"<html>Proxy unavailable</html>")
        with self.assertRaisesRegex(RuntimeError, "нет ожидаемой формы входа"):
            check(self.origin)


if __name__ == "__main__":
    unittest.main()
