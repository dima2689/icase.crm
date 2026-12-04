import concurrent.futures
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "deploy"))
from check_public import check


SHELL = b"""<section id="login"></section>
<link rel="stylesheet" href="styles.css?v=test-build">
<link rel="stylesheet" href="https://example.invalid/external.css">
<script src="js/config.js?v=test-build"></script>
<script data-src="js/runtime-1.js?v=test-build"></script>
<script data-src="https://example.invalid/never.js"></script>"""


class Server(BaseHTTPRequestHandler):
    def reply(self):
        self.server.requests.append((self.command, self.path))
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
