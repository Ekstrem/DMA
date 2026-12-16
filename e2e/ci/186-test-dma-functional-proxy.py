#!/usr/bin/env python3
"""Fake-only policy/HTTP adapter checks; no listener, no deployment, no real requests."""

from concurrent.futures import ThreadPoolExecutor
from email.message import Message
import importlib.util
import io
import json
from pathlib import Path
import shutil
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch
from uuid import uuid4


spec = importlib.util.spec_from_file_location("dma_functional_proxy", Path(__file__).with_name("186-dma-functional-proxy.py"))
p = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = p
spec.loader.exec_module(p)

DOCUMENT = "bbbbbbbb-1111-2222-3333-444444444444"
OTHER = "cccccccc-1111-2222-3333-444444444444"
SOURCE_HASH = "f" * 64
DRAFT = f"{p.BCC}/{DOCUMENT}/draft"
RESULT = p.Response(200, b'{"fixture":true}', "application/json", (("ETag", '"2"'),))


def headers(*extra):
    result = Message()
    result["Host"] = "127.0.0.1:4173"
    for key, value in extra:
        result[key] = value
    return result


def draft_body(**override):
    values = {"name": "disposable", "purpose": "fake-only new purpose", "sourceFields": {"project": "test"},
              "expectedRevision": 2, "expectedSourceFieldsHash": SOURCE_HASH}
    values.update(override)
    return json.dumps(values).encode()


class MemoryConnection:
    def __init__(self, request):
        self.input = io.BytesIO(request)
        self.output = bytearray()

    def settimeout(self, _):
        pass

    def makefile(self, mode, _):
        assert mode == "rb"
        return self.input

    def sendall(self, value):
        self.output.extend(value)


class PolicyTests(unittest.TestCase):
    def setUp(self):
        # Only synthetic bytes. On Windows inherit the fixture parent's ACL;
        # TemporaryDirectory's owner-only mode can hide it from a confined runner.
        fixture = Path(tempfile.gettempdir()).resolve() / f"dma-proxy-test-{uuid4().hex}"
        fixture.mkdir(mode=0o777 if sys.platform == "win32" else 0o700)
        self.addCleanup(shutil.rmtree, fixture)
        self.root = fixture / "dist-functional"
        self.root.mkdir()
        (self.root / "index.html").write_bytes(b"<!doctype html>functional")
        (self.root / "assets").mkdir()
        (self.root / "assets" / "app-acB359ks.js").write_bytes(b"export const x = 1;")
        (self.root / "assets" / "secret.env").write_bytes(b"fixture-only")
        self.sender = Mock(return_value=RESULT)
        self.app = p.FunctionalProxy(p.dist_root(self.root), self.sender)

    def refuse(self, expected, method, path, request_headers=None, reader=None):
        with self.assertRaises(p.Refuse) as error:
            self.app.request(method, path, headers() if request_headers is None else request_headers, reader or Mock())
        self.assertEqual(error.exception.status, expected)

    def request(self, method, path, request_headers=None):
        reader = Mock(side_effect=AssertionError("GET/HEAD must not read an inbound body"))
        return self.app.request(method, path, request_headers if request_headers is not None else headers(), reader)

    def http(self, message):
        connection = MemoryConnection(message)
        p.Handler(connection, ("127.0.0.1", 49152), SimpleNamespace(app=self.app))
        head, _, body = bytes(connection.output).partition(b"\r\n\r\n")
        return head, body

    def test_exact_static_paths_head_and_security_headers(self):
        get_head, get_body = self.http(b"GET /DMA/ HTTP/1.1\r\nHost: 127.0.0.1:4173\r\n\r\n")
        head, body = self.http(b"HEAD /DMA/ HTTP/1.1\r\nHost: 127.0.0.1:4173\r\n\r\n")
        self.assertEqual(head, get_head)
        self.assertIn(b"HTTP/1.0 200", head)
        self.assertIn(b"Cache-Control: no-store", head)
        self.assertIn(b"X-Content-Type-Options: nosniff", head)
        self.assertIn(b"Cross-Origin-Resource-Policy: same-origin", head)
        self.assertEqual(get_body, b"<!doctype html>functional")
        self.assertEqual(body, b"")
        self.assertEqual(self.request("GET", "/DMA/assets/app-acB359ks.js").body, b"export const x = 1;")
        self.sender.assert_not_called()

    def test_unknown_static_paths_and_traversal_not_served(self):
        cases = ("/", "/DMA", "/DMA/index.html", "/DMA/?q=x", "/DMA/assets/secret.env", "/DMA/assets/app.js.map",
                 "/DMA/assets", "/DMA/assets/../index.html", "/DMA/assets/%2e%2e/index.html", "/DMA/assets/%2fapp-acB359ks.js",
                 "/DMA/assets/app-acB359ks.js?abc", "/DMA/assets/hidden/subpath.js")
        for path in cases:
            with self.subTest(path=path):
                self.refuse(404, "GET", path)
        for path in ("http://foreign.invalid/DMA/", "//DMA/", "/DMA/assets/..\\secret.env", "/DMA/#private"):
            with self.subTest(path=path):
                self.refuse(400, "GET", path)
        self.sender.assert_not_called()

    def test_link_to_non_build_file_not_served(self):
        outside = self.root.parent / "not-in-dist.js"
        outside.write_bytes(b"outside")
        try:
            (self.root / "assets" / "redirect.js").symlink_to(outside)
        except OSError:
            self.skipTest("symlink creation unavailable in this sandbox")
        self.refuse(404, "GET", "/DMA/assets/redirect.js")
        self.sender.assert_not_called()

    def test_wrong_output_and_static_size_fail_closed(self):
        normal = self.root.parent / "dist"
        normal.mkdir()
        (normal / "index.html").write_bytes(b"not-functional")
        with self.assertRaises(ValueError):
            p.dist_root(normal)
        with patch.object(p, "MAX_STATIC", 1):
            self.refuse(413, "HEAD", "/DMA/")
        self.sender.assert_not_called()

    def test_all_five_list_and_exact_reads_keep_contract(self):
        request_headers = headers(("Origin", p.ORIGIN), ("Sec-Fetch-Site", "same-origin"),
                                  ("Authorization", "not-forwarded"), ("Cookie", "not-forwarded"),
                                  ("X-Forwarded-Host", "foreign.invalid"), ("Forwarded", "host=foreign.invalid"))
        for path in sorted(p.COLLECTIONS):
            with self.subTest(path=path):
                target = path + "?page=2&pageSize=50&q=%D0%94%D0%A2%D0%A4+UI"
                self.assertIs(self.request("GET", target, request_headers), RESULT)
                self.sender.assert_called_with("GET", target, None)
                self.assertIs(self.request("GET", f"{path}/{DOCUMENT}"), RESULT)
                self.sender.assert_called_with("GET", f"{path}/{DOCUMENT}", None)
        self.assertEqual(self.sender.call_count, 10)

    def test_unknown_routes_or_unsupported_queries_never_reach_sender(self):
        for path in ("/api/v1/catch-all", "/api/v1/command-apis/_schema", "/api/v1/mv",
                     f"{p.BCC}/{DOCUMENT}?q=x", f"{p.BCC}/{DOCUMENT}/draft", f"{p.BCC}/{DOCUMENT}/openapi",
                     f"{p.BCC}/{DOCUMENT.upper()}", f"{p.BCC}/00000000-0000-0000-0000-000000000000",
                     f"{p.BCC}/%2e%2e", f"{p.BCC}//{DOCUMENT}"):
            with self.subTest(path=path):
                self.refuse(404, "GET", path)
        for query in ("", "q", "next=https://foreign.invalid", "page=0", "page=-1", "page=020", "page=201",
                      "pageSize=101", "page=1&page=2", "q=duplicate&%71=name", "q=%FF", "q=a%0D%0A", "q=%a", "q=" + "a" * 513):
            with self.subTest(query=query):
                self.refuse(400, "GET", f"{p.BCC}?{query}")
        self.refuse(400, "GET", f"{p.BCC}?q=" + "a" * p.MAX_TARGET)
        self.refuse(404, "HEAD", p.BCC)
        self.sender.assert_not_called()

    def test_origin_host_and_framing_are_not_permissive(self):
        for request_headers in (Message(), headers(("Host", p.HOST)), headers(("Origin", "null")),
                                headers(("Origin", "http://127.0.0.1:9999")),
                                headers(("Origin", p.ORIGIN), ("Origin", p.ORIGIN)),
                                headers(("Sec-Fetch-Site", "cross-site"))):
            self.refuse(403, "GET", p.BCC, request_headers)
        for bad in (("Content-Length", "1"), ("Transfer-Encoding", "chunked"), ("Expect", "100-continue")):
            self.refuse(400, "GET", p.BCC, headers(bad))
        head, _ = self.http(b"GET //DMA/ HTTP/1.1\r\nHost: 127.0.0.1:4173\r\n\r\n")
        self.assertIn(b" 400 ", head)
        self.sender.assert_not_called()

    def test_read_only_default_denies_post_even_with_valid_write_payload(self):
        reader = Mock(return_value=draft_body())
        self.refuse(405, "POST", DRAFT, headers(("Origin", p.ORIGIN)), reader)
        self.refuse(405, "OPTIONS", p.BCC)
        self.refuse(405, "PUT", DRAFT)
        self.sender.assert_not_called()
        reader.assert_not_called()

    def enable_draft(self):
        self.app.draft = p.DraftGate(DOCUMENT, "2", SOURCE_HASH)

    def save(self, body, path=DRAFT, **overrides):
        arguments = {"Origin": p.ORIGIN, "Content-Type": "application/json", "Content-Length": str(len(body)), **overrides}
        return self.app.request("POST", path, headers(*arguments.items()), io.BytesIO(body).read)

    def test_write_needs_independent_exact_configuration(self):
        for doc, rev, source_hash in (("", "2", SOURCE_HASH), (DOCUMENT, "0", SOURCE_HASH),
                                      (DOCUMENT, "9007199254740992", SOURCE_HASH), (DOCUMENT, "2", "")):
            with self.assertRaises(ValueError):
                p.DraftGate(doc, rev, source_hash)
        self.enable_draft()
        for path in (p.BCC, f"{p.BCC}/{OTHER}/draft", DRAFT + "?", DRAFT.replace("/draft", "/publish"),
                     DRAFT.replace("bounded-contexts", "aggregate-designs")):
            with self.subTest(path=path), self.assertRaises(p.Refuse) as error:
                self.save(draft_body(), path)
            self.assertEqual(error.exception.status, 404)
        self.refuse(403, "POST", DRAFT)
        for changes in ({"Origin": "null"}, {"Origin": p.ORIGIN + "/"}, {"Sec-Fetch-Site": "same-site"}):
            with self.assertRaises(p.Refuse) as error:
                self.save(draft_body(), **changes)
            self.assertEqual(error.exception.status, 403)
        self.sender.assert_not_called()

    def test_invalid_framing_or_cas_never_spends_write(self):
        self.enable_draft()
        for status, body, overrides in (
            (415, draft_body(), {"Content-Type": "text/plain"}),
            (415, draft_body(), {"Content-Encoding": "gzip"}),
            (413, draft_body(), {"Content-Length": str(p.MAX_REQUEST + 1)}),
            (400, draft_body(), {"Content-Length": str(len(draft_body()) + 1)}),
            (400, draft_body(), {"Content-Length": "0"}),
            (400, b'{"expectedRevision":3,"expectedRevision":2}', {}),
            (400, b"\xff", {}), (400, b"NaN", {}),
            (400, draft_body(expectedRevision=True), {}), (400, draft_body(designId=OTHER), {}),
            (409, draft_body(expectedRevision=3), {}), (409, draft_body(expectedSourceFieldsHash="a" * 64), {}),
        ):
            with self.subTest(status=status, overrides=overrides), self.assertRaises(p.Refuse) as error:
                self.save(body, **overrides)
            self.assertEqual(error.exception.status, status)
        self.sender.assert_not_called()
        body = draft_body()
        self.assertIs(self.save(body), RESULT)
        self.sender.assert_called_once_with("POST", DRAFT, body)

    def test_single_attempt_remains_spent_on_uncertain_upstream_failure(self):
        self.enable_draft()
        self.sender.side_effect = p.Refuse(502)

        def attempt(_):
            with self.assertRaises(p.Refuse) as error:
                self.save(draft_body())
            return error.exception.status

        with ThreadPoolExecutor(max_workers=8) as pool:
            statuses = sorted(pool.map(attempt, range(16)))
        self.assertEqual(statuses, [409] * 15 + [502])
        self.sender.assert_called_once_with("POST", DRAFT, draft_body())


class FakeResponse(io.BytesIO):
    def __init__(self, status, body, *extra):
        super().__init__(body)
        self.status = status
        self.headers = Message()
        for key, value in extra:
            self.headers[key] = value


class TransportTests(unittest.TestCase):
    def test_egress_is_pinned_and_only_safe_response_metadata_survives(self):
        response = FakeResponse(409, b'{"error":"fixture"}', ("Content-Type", "application/problem+json"),
                                ("Set-Cookie", "do-not-forward"), ("Location", "https://foreign.invalid/"),
                                ("Access-Control-Allow-Origin", "*"), ("X-Source-Fields-Hash", SOURCE_HASH),
                                ("ETag", '"1"'), ("X-Revision", "2\r\nLocation: https://foreign.invalid/"))
        with patch.object(p, "HTTPConnection") as connect, patch.object(p, "deadline") as timeout:
            connection = connect.return_value
            connection.getresponse.return_value = response
            result = p.send_upstream("GET", p.BCC, None)
            connect.assert_called_once_with(*p.UPSTREAM, timeout=p.UPSTREAM_TIMEOUT)
            connection.connect.assert_called_once_with()
            connection.request.assert_called_once_with("GET", p.BCC, body=None, headers={
                "Accept": "application/json", "Accept-Encoding": "identity", "Connection": "close",
            })
            connection.getresponse.assert_called_once_with()
            connection.close.assert_called_once_with()
            timeout.return_value.cancel.assert_called_once_with()
        self.assertEqual(result.status, 409)
        self.assertEqual(result.content_type, "application/problem+json")
        self.assertEqual(result.body, b'{"error":"fixture"}')
        self.assertEqual(dict(result.headers), {"ETag": '"1"', "X-Source-Fields-Hash": SOURCE_HASH})

    def test_lab_target_requires_operator_supplied_private_ipv4(self):
        self.assertEqual(p.lab_endpoint('10.2.3.4'), ('10.2.3.4', 30080))
        for invalid in ('','127.0.0.1','169.254.169.254','8.8.8.8','https://10.2.3.4','10.2.3.4:30080','lab.test','::1'):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                p.lab_endpoint(invalid)

    def test_redirect_is_refused_never_retried_or_relayed(self):
        with patch.object(p, "HTTPConnection") as connect, patch.object(p, "deadline"):
            connection = connect.return_value
            connection.getresponse.return_value = FakeResponse(302, b"", ("Location", "https://foreign.invalid/"))
            with self.assertRaises(p.Refuse) as error:
                p.send_upstream("GET", p.BCC, None)
            self.assertEqual(error.exception.status, 502)
            connect.assert_called_once()
            connection.request.assert_called_once()

    def test_upstream_response_bound_and_active_content(self):
        with patch.object(p, "MAX_RESPONSE", 8):
            for response in (
                FakeResponse(200, b"a" * 9), FakeResponse(200, b"", ("Content-Length", "9")),
                FakeResponse(200, b"x", ("Content-Length", "2")),
                FakeResponse(200, b"", ("Content-Encoding", "gzip")),
            ):
                with self.assertRaises(p.Refuse) as error:
                    p.upstream_response(response)
                self.assertEqual(error.exception.status, 502)
        result = p.upstream_response(FakeResponse(500, b"<html>", ("Content-Type", "text/html")))
        self.assertEqual((result.status, result.body, result.content_type), (500, b"<html>", "application/octet-stream"))


if __name__ == "__main__":
    unittest.main(verbosity=2)
