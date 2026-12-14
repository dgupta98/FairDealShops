"""Local preview server that applies netlify.toml headers and redirects.

Used by tests/browser.check.mjs to verify the CSP and blocked paths the way
Netlify would serve them. Supports the rule shapes this site uses:
"/*", "/prefix/*", "/*.ext" and exact paths; redirects with status 200
(rewrite) or 404 (with force = true).

Usage: python3 tools/serve_netlify.py [port]
"""
import fnmatch
import http.server
import sys
import tomllib
from pathlib import Path
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parent.parent
CONFIG = tomllib.loads((ROOT / "netlify.toml").read_text())


def matches(pattern: str, path: str) -> bool:
    return path == pattern or fnmatch.fnmatchcase(path, pattern)


class NetlifyHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def _route(self):
        """Return (status, file path to serve) after applying redirects."""
        path = unquote(urlsplit(self.path).path)
        for rule in CONFIG.get("redirects", []):
            if not matches(rule["from"], path):
                continue
            exists = (ROOT / path.lstrip("/")).is_file()
            if exists and not rule.get("force", False):
                break
            return rule.get("status", 301), rule["to"]
        return 200, path

    def send_head(self):
        status, target = self._route()
        self.path = target
        if status == 404:
            self._override_status = 404
        return super().send_head()

    def send_response(self, code, message=None):
        super().send_response(getattr(self, "_override_status", code), message)

    def end_headers(self):
        path = unquote(urlsplit(self.path).path)
        for rule in CONFIG.get("headers", []):
            if matches(rule["for"], path):
                for name, value in rule["values"].items():
                    self.send_header(name, value)
        super().end_headers()

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8888
    http.server.ThreadingHTTPServer(("127.0.0.1", port), NetlifyHandler).serve_forever()
