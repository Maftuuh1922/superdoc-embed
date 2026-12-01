#!/usr/bin/env python3
"""superdoc-embed reference backend — Python 3 standard library only.

Run:  python3 app.py
Then open http://localhost:8000

Implements the same contract as every other example:
  GET  /                 -> demo HTML page
  GET  /doc              -> a .docx file
  POST /save             -> accept the edited .docx (multipart field "file")
  GET  /superdoc-embed.js -> the widget
"""

import json
import re
import sys
from datetime import datetime
from email.parser import BytesParser
from email.policy import default as email_policy
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SAMPLE = ROOT.parent / "shared" / "sample.docx"
SAVE_DIR = ROOT / "saved"
DOCX_CT = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"


def parse_multipart(body: bytes, content_type: str) -> dict:
    """Extract the first file part from a multipart/form-data body.

    Uses the stdlib email parser: it handles arbitrary binary payloads and
    quoted boundary parameters without a third-party dependency.
    """
    header = f"Content-Type: {content_type}\r\nMIME-Version: 1.0\r\n\r\n".encode()
    msg = BytesParser(policy=email_policy).parsebytes(header + body)
    if not msg.is_multipart():
        return {}
    for part in msg.iter_parts():
        if part.get_content_disposition() != "form-data":
            continue
        name = part.get_param("name", header="content-disposition")
        if name != "file":
            continue
        filename = part.get_filename() or "document.docx"
        payload = part.get_payload(decode=True) or b""
        return {"name": filename, "data": payload}
    return {}


class Handler(BaseHTTPRequestHandler):
    server_version = "superdoc-embed/1.0"

    def _send(self, code: int, body: bytes, ctype: str, extra: dict | None = None) -> None:
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for key, value in (extra or {}).items():
            self.send_header(key, value)
        self.end_headers()
        self.wfile.write(body)

    def _json(self, code: int, payload: dict) -> None:
        self._send(code, json.dumps(payload).encode(), "application/json; charset=utf-8")

    def do_GET(self) -> None:  # noqa: N802 (http.server API)
        path = self.path.split("?", 1)[0]
        if path in ("/", "/index.html"):
            self._send(200, (ROOT.parent / "index.html").read_bytes(), "text/html; charset=utf-8")
        elif path == "/superdoc-embed.js":
            self._send(200, (ROOT.parent.parent / "superdoc-embed.js").read_bytes(),
                       "application/javascript; charset=utf-8")
        elif path == "/doc":
            if not SAMPLE.is_file():
                self._json(404, {"ok": False, "error": "sample.docx not found"})
                return
            self._send(200, SAMPLE.read_bytes(), DOCX_CT,
                       {"Content-Disposition": 'inline; filename="sample.docx"'})
        else:
            self._json(404, {"ok": False, "error": f"not found: {path}"})

    def do_POST(self) -> None:  # noqa: N802
        path = self.path.split("?", 1)[0]
        if path != "/save":
            self._json(404, {"ok": False, "error": f"not found: {path}"})
            return

        content_type = self.headers.get("Content-Type", "")
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > 50 * 1024 * 1024:
            self._json(400, {"ok": False, "error": "empty or oversized body"})
            return
        body = self.rfile.read(length)

        if "multipart/form-data" in content_type:
            part = parse_multipart(body, content_type)
            if not part:
                self._json(400, {"ok": False, "error": 'missing multipart field "file"'})
                return
            filename, data = part["name"], part["data"]
        else:
            # Also accept a raw body (some fetch() integrations post the blob directly).
            filename = self.headers.get("X-Filename", "document.docx")
            data = body

        if not data.startswith(b"PK\x03\x04"):
            self._json(415, {"ok": False, "error": "not a DOCX (zip) file"})
            return

        SAVE_DIR.mkdir(exist_ok=True)
        safe = re.sub(r"[^A-Za-z0-9._-]", "_", Path(filename).name)
        target = SAVE_DIR / f"{datetime.now().strftime('%Y%m%d-%H%M%S')}-{safe}"
        target.write_bytes(data)
        self._json(200, {"ok": True, "saved": target.name, "bytes": len(data)})

    def log_message(self, fmt: str, *args) -> None:
        sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))


def main() -> None:
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    print(f"superdoc-embed python backend: http://127.0.0.1:{port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
