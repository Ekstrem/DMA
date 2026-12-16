#!/usr/bin/env python3
"""One CI job only: private dtf-test API reads and the non-publishable DMA build."""

import argparse
from dataclasses import dataclass
from functools import partial
from http.client import HTTPConnection, HTTPException
import ipaddress
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import socket
import sys
import threading
from urllib.parse import parse_qsl, urlencode


BIND = ("127.0.0.1", 4173)
HOST = f"{BIND[0]}:{BIND[1]}"
ORIGIN = f"http://{HOST}"
# This address is a fixture only. Server startup requires operator configuration.
UPSTREAM = ("192.0.2.1", 30080)
COLLECTIONS = frozenset((
    "/api/v1/bounded-contexts", "/api/v1/aggregate-designs", "/api/v1/command-apis",
    "/api/v1/query-apis", "/api/v1/materialized-views",
))
BCC = "/api/v1/bounded-contexts"
UUID = re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")
HASH = re.compile(r"[0-9a-f]{64}")
ASSET = re.compile(r"/DMA/assets/([A-Za-z0-9_-][A-Za-z0-9_.-]{0,255})")
MIME = {
    ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css",
    ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg", ".webp": "image/webp", ".avif": "image/avif",
    ".gif": "image/gif", ".ico": "image/x-icon", ".woff": "font/woff", ".woff2": "font/woff2",
}
RESPONSE_HEADERS = (
    "ETag", "Last-Modified", "X-Revision", "X-Model-Edition", "X-Content-Hash", "X-Source-Fields-Hash",
)
MAX_TARGET = 2048
MAX_REQUEST = 128 * 1024
MAX_RESPONSE = 8 * 1024 * 1024
MAX_STATIC = 16 * 1024 * 1024
UPSTREAM_TIMEOUT = 8
CLIENT_TIMEOUT = 12
DRAFT_FIELDS = frozenset((
    "expectedRevision", "expectedSourceFieldsHash", "sourceFields", "name", "purpose",
    "classification", "role", "inbound", "outbound", "language", "decisions", "assumptions",
    "relationships", "subdomain",
))


class Refuse(Exception):
    def __init__(self, status):
        self.status = status


@dataclass(frozen=True)
class Response:
    status: int
    body: bytes
    content_type: str
    headers: tuple = ()


def valid_uuid(value):
    return isinstance(value, str) and UUID.fullmatch(value) and value != "00000000-0000-0000-0000-000000000000"


def read_target(path, separator, query):
    """Return an origin-form target built only from the documented GET shapes."""
    if path not in COLLECTIONS:
        collection, _, document = path.rpartition("/")
        if collection not in COLLECTIONS or not valid_uuid(document) or separator:
            raise Refuse(404)
        return f"{collection}/{document}"
    if not separator:
        return path
    if not query or re.search(r"%(?![0-9a-fA-F]{2})", query):
        raise Refuse(400)
    try:
        pairs = parse_qsl(query, keep_blank_values=True, strict_parsing=True,
                          encoding="utf-8", errors="strict", max_num_fields=3)
    except (ValueError, UnicodeError):
        raise Refuse(400) from None
    seen = set()
    for key, value in pairs:
        if key in seen or key not in ("page", "pageSize", "q"):
            raise Refuse(400)
        seen.add(key)
        if key == "q":
            if len(value.encode("utf-8")) > 512 or any(ord(char) < 32 or ord(char) == 127 for char in value):
                raise Refuse(400)
        elif not re.fullmatch(r"[1-9][0-9]{0,2}", value) or int(value) > (200 if key == "page" else 100):
            raise Refuse(400)
    return f"{path}?{urlencode(pairs)}"


def stop_socket(sock):
    try:
        sock.shutdown(socket.SHUT_RDWR)
    except OSError:
        pass


def deadline(sock, seconds):
    timer = threading.Timer(seconds, stop_socket, (sock,))
    timer.daemon = True
    timer.start()
    return timer


def safe_header(value):
    return value and len(value) <= 1024 and re.fullmatch(r"[\x20-\x7e]+", value)


def upstream_response(response):
    # Never follow/relay redirects, replay challenges, cookies, hop-by-hop fields or CORS.
    if not (200 <= response.status <= 599) or 300 <= response.status < 400:
        raise Refuse(502)
    types = response.headers.get_all("Content-Type", [])
    media = types[0].partition(";")[0].strip().lower() if len(types) == 1 else ""
    content_type = "application/octet-stream"
    if media in ("application/json", "application/problem+json", "text/plain") and safe_header(types[0]):
        content_type = types[0]
    if response.headers.get_all("Content-Encoding", []) not in ([], ["identity"]):
        raise Refuse(502)
    lengths = response.headers.get_all("Content-Length", [])
    if lengths and (len(lengths) != 1 or not re.fullmatch(r"[0-9]{1,10}", lengths[0])
                    or int(lengths[0]) > MAX_RESPONSE or response.headers.get_all("Transfer-Encoding")):
        raise Refuse(502)
    body = response.read(MAX_RESPONSE + 1)
    if len(body) > MAX_RESPONSE or (lengths and response.status != 204 and len(body) != int(lengths[0])):
        raise Refuse(502)
    selected = []
    for name in RESPONSE_HEADERS:
        values = response.headers.get_all(name, [])
        if len(values) == 1 and safe_header(values[0]):
            selected.append((name, values[0]))
    return Response(response.status, body, content_type, tuple(selected))


def lab_endpoint(value):
    ip = ipaddress.IPv4Address(value)
    if not any(ip in ipaddress.IPv4Network(cidr) for cidr in ('10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16')):
        raise ValueError('not an RFC1918 lab address')
    return str(ip), 30080


def send_upstream(method, target, body, *, upstream=UPSTREAM):
    # Numeric LAN address fixed at startup; never supplied by a browser/request.
    # No proxy environment, redirect, auth, cookie, forwarding header or retry.
    connection = HTTPConnection(*upstream, timeout=UPSTREAM_TIMEOUT)
    timer = None
    headers = {"Accept": "application/json", "Accept-Encoding": "identity", "Connection": "close"}
    if method == "POST":
        headers["Content-Type"] = "application/json"
    try:
        connection.connect()
        timer = deadline(connection.sock, UPSTREAM_TIMEOUT)
        connection.request(method, target, body=body, headers=headers)
        with connection.getresponse() as response:
            return upstream_response(response)
    except (OSError, HTTPException):
        raise Refuse(502) from None
    finally:
        if timer is not None:
            timer.cancel()
        connection.close()


def unique_fields(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError
        result[key] = value
    return result


def reject_constant(_):
    raise ValueError


class DraftGate:
    """An independently approved BCC target/revision/hash, spent before the only send."""

    def __init__(self, document, revision, source_hash):
        if (not valid_uuid(document) or not re.fullmatch(r"[1-9][0-9]{0,15}", revision)
                or int(revision) > 2**53 - 1 or not HASH.fullmatch(source_hash)):
            raise ValueError("Invalid or missing independent BCC Save approval")
        self.target = f"{BCC}/{document}/draft"
        self.revision = int(revision)
        self.source_hash = source_hash
        self.spent = False
        self.lock = threading.Lock()

    def validate(self, body):
        try:
            draft = json.loads(body.decode("utf-8"), object_pairs_hook=unique_fields, parse_constant=reject_constant)
        except (ValueError, RecursionError):
            raise Refuse(400) from None
        if (not isinstance(draft, dict) or set(draft) - DRAFT_FIELDS
                or not isinstance(draft.get("name"), str) or not draft["name"].strip()
                or not isinstance(draft.get("purpose"), str) or not draft["purpose"].strip()
                or not isinstance(draft.get("sourceFields"), dict)
                or type(draft.get("expectedRevision")) is not int):
            raise Refuse(400)
        if draft["expectedRevision"] != self.revision or draft.get("expectedSourceFieldsHash") != self.source_hash:
            raise Refuse(409)
        with self.lock:
            if self.spent:
                raise Refuse(409)
            self.spent = True


def dist_root(path):
    candidate = path.absolute()
    resolved = candidate.resolve(strict=True)
    if candidate.name != "dist-functional" or candidate.is_symlink() or resolved != candidate or not resolved.is_dir():
        raise ValueError("Expected the real dist-functional build directory")
    static_file(resolved, "index.html", "text/html; charset=utf-8")
    return resolved


def static_file(root, relative, mime):
    file = root / relative
    try:
        # Reject symlinks/junctions, directories, and files outside the Vite artifact.
        if file.resolve(strict=True) != file or not file.is_file():
            raise Refuse(404)
        with file.open("rb") as stream:
            if os.fstat(stream.fileno()).st_size > MAX_STATIC:
                raise Refuse(413)
            body = stream.read(MAX_STATIC + 1)
        if len(body) > MAX_STATIC:
            raise Refuse(413)
    except (OSError, RuntimeError):
        raise Refuse(404) from None
    return Response(200, body, mime)


class FunctionalProxy:
    def __init__(self, root, sender=send_upstream, draft=None):
        self.root = root
        self.sender = sender
        self.draft = draft

    def request(self, method, target, headers, read_body):
        if headers.get_all("Host", []) != [HOST]:
            raise Refuse(403)
        origins = headers.get_all("Origin", [])
        if origins not in ([], [ORIGIN]):
            raise Refuse(403)
        if headers.get_all("Transfer-Encoding") or headers.get_all("Expect"):
            raise Refuse(400)
        if (not target or len(target) > MAX_TARGET or not re.fullmatch(r"/[!-~]*", target)
                or target.startswith("//") or "#" in target or "\\" in target):
            raise Refuse(400)
        path, separator, query = target.partition("?")
        lengths = headers.get_all("Content-Length", [])
        if method == "POST":
            if self.draft is None:
                raise Refuse(405)
            if origins != [ORIGIN] or headers.get_all("Sec-Fetch-Site", []) not in ([], ["same-origin"]):
                raise Refuse(403)
            if separator or path != self.draft.target:
                raise Refuse(404)
            if headers.get_all("Content-Type", []) != ["application/json"] or headers.get_all("Content-Encoding"):
                raise Refuse(415)
            if len(lengths) != 1 or not re.fullmatch(r"[1-9][0-9]{0,9}", lengths[0]):
                raise Refuse(400)
            length = int(lengths[0])
            if length > MAX_REQUEST:
                raise Refuse(413)
            body = read_body(length)
            if len(body) != length:
                raise Refuse(400)
            self.draft.validate(body)
            return self.sender("POST", self.draft.target, body)
        if method not in ("GET", "HEAD"):
            raise Refuse(405)
        if lengths not in ([], ["0"]):
            raise Refuse(400)
        if not separator:
            if path == "/DMA/":
                return static_file(self.root, "index.html", "text/html; charset=utf-8")
            asset = ASSET.fullmatch(path)
            if asset:
                mime = MIME.get(Path(asset[1]).suffix)
                if mime:
                    return static_file(self.root, f"assets/{asset[1]}", mime)
        if method == "GET" and path.startswith("/api/v1/"):
            if headers.get_all("Sec-Fetch-Site", []) not in ([], ["same-origin"], ["none"]):
                raise Refuse(403)
            return self.sender("GET", read_target(path, separator, query), None)
        raise Refuse(404)


class Handler(BaseHTTPRequestHandler):
    def setup(self):
        self.request.settimeout(CLIENT_TIMEOUT)
        super().setup()

    def handle(self):
        timer = deadline(self.connection, CLIENT_TIMEOUT)
        try:
            super().handle()
        finally:
            timer.cancel()

    def reply(self, response):
        self.close_connection = True
        self.send_response_only(response.status)
        self.send_header("Connection", "close")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("Content-Type", response.content_type)
        if response.status != 204:
            self.send_header("Content-Length", str(len(response.body)))
        for name, value in response.headers:
            self.send_header(name, value)
        self.end_headers()
        if self.command != "HEAD" and response.status != 204:
            self.wfile.write(response.body)

    def send_error(self, code, message=None, explain=None):
        self.reply(Response(code, b"Functional proxy refused the request.\n", "text/plain; charset=utf-8"))

    def log_message(self, *_):
        pass  # Never log user-supplied request line, paths, query, bodies or headers.

    def deny(self):
        self.send_error(405)

    def handle_expect_100(self):
        self.send_error(400)
        return False

    def dispatch(self):
        words = self.requestline.split()
        if len(words) != 3 or words[2] not in ("HTTP/1.0", "HTTP/1.1"):
            self.send_error(400)
            return
        # BaseHTTPRequestHandler normalizes //; use the raw request-target instead.
        try:
            response = self.server.app.request(self.command, words[1], self.headers, self.rfile.read)
        except Refuse as error:
            self.send_error(error.status)
            return
        self.reply(response)

    do_GET = do_HEAD = do_POST = dispatch
    do_OPTIONS = do_PUT = do_PATCH = do_DELETE = do_CONNECT = do_TRACE = deny


class Server(ThreadingHTTPServer):
    allow_reuse_address = False
    request_queue_size = 16

    def __init__(self, app):
        self.app = app
        self.slots = threading.BoundedSemaphore(self.request_queue_size)
        super().__init__(BIND, Handler)

    def process_request(self, request, client_address):
        if not self.slots.acquire(blocking=False):
            self.shutdown_request(request)
            return
        try:
            super().process_request(request, client_address)
        except BaseException:
            self.slots.release()
            raise

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            self.slots.release()

    def handle_error(self, *_):
        pass  # No socket, request data, headers or exception text in CI logs.


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dist-dir", type=Path, required=True)
    parser.add_argument("--allow-bcc-save", action="store_true", help="requires independent DMA_PROXY_BCC_* approval")
    args = parser.parse_args()
    try:
        root = dist_root(args.dist_dir)
    except (OSError, RuntimeError, Refuse, ValueError):
        parser.error("Expected the real dist-functional directory with a readable index.html")
    try:
        upstream = lab_endpoint(os.environ.get('DTF_FUNCTIONAL_API_IP', ''))
    except ValueError:
        parser.error('DTF_FUNCTIONAL_API_IP must be a provisioned numeric private lab address')
    draft = None
    if args.allow_bcc_save:
        try:
            draft = DraftGate(*(os.environ.get(f"DMA_PROXY_BCC_{key}", "") for key in (
                "DRAFT_ID", "EXPECTED_REVISION", "EXPECTED_SOURCE_FIELDS_HASH",
            )))
        except ValueError:
            parser.error("Invalid or missing independent BCC Save approval")
    try:
        with Server(FunctionalProxy(root, sender=partial(send_upstream, upstream=upstream), draft=draft)) as server:
            print(f"dtf-test functional proxy ready: {ORIGIN}/DMA/ ({'one BCC Save' if draft else 'read only'})", flush=True)
            server.serve_forever()
    except KeyboardInterrupt:
        return 0
    except OSError:
        print("Could not bind the functional proxy to its pinned loopback address", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
