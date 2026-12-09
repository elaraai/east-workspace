#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""Fetch takes http and https URLs alone, as the TypeScript runtime does.

urllib, which the fetch functions request with, reads ``file:``, ``ftp:`` and
``data:`` URLs too, and follows a redirect to ``ftp:``. Each of the four
functions refuses a URL of another scheme before any request is made, with a
``URLError`` worded as the TypeScript runtime words a failed fetch
(``Failed to fetch <url>: ...``), and follows a redirect only to http or https.
An ``ftp:`` URL here names a listener on 127.0.0.1 that counts the
connections it is offered: none is.
"""

import socket
import threading
import urllib.error
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import override

import pytest
from east import coerce_to, none, variant

from east_py_std.fetch import (
    FetchRequestConfigType,
    fetch_get,
    fetch_get_bytes,
    fetch_post,
    fetch_request,
)


class Listener:
    """A TCP listener on 127.0.0.1 that accepts, counts and closes connections."""

    def __init__(self) -> None:
        self.sock = socket.create_server(("127.0.0.1", 0))
        self.sock.settimeout(0.05)
        self.port = self.sock.getsockname()[1]
        self.connections = 0
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._accept, daemon=True)
        self._thread.start()

    def _accept(self) -> None:
        # A blocked accept() is not woken by close(): it waits a moment at a time
        while not self._stop.is_set():
            try:
                conn, _ = self.sock.accept()
            except TimeoutError:
                continue
            self.connections += 1
            conn.close()

    def close(self) -> None:
        self._stop.set()
        self._thread.join()
        self.sock.close()


@pytest.fixture
def ftp() -> Iterator[Listener]:
    listener = Listener()
    yield listener
    listener.close()


class Handler(BaseHTTPRequestHandler):
    """``/ok`` answers ``ok``; ``/redirect?<url>`` redirects to ``<url>``."""

    @override
    def do_GET(self) -> None:
        if self.path.startswith("/redirect?"):
            self.send_response(302)
            self.send_header("Location", self.path.split("?", 1)[1])
            self.send_header("Content-Length", "0")
            self.end_headers()
        else:
            self.send_response(200)
            self.send_header("Content-Length", "2")
            self.end_headers()
            self.wfile.write(b"ok")

    @override
    def log_message(self, format: str, *args: object) -> None:
        pass


@pytest.fixture
def http() -> Iterator[str]:
    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    yield f"http://127.0.0.1:{server.server_address[1]}"
    server.shutdown()
    server.server_close()
    thread.join()


def get_config(url: str):
    return coerce_to(
        {"url": url, "method": variant("GET", None), "headers": {}, "body": none},
        FetchRequestConfigType,
    )


def refused(action: str, url: str, scheme: str) -> str:
    return f"{action} {url}: only http and https URLs are fetched, not {scheme}"


@pytest.mark.parametrize("scheme", ["file", "data", "ftp"])
async def test_every_fetch_refuses_a_url_that_is_not_http_or_https(tmp_path, ftp, scheme):
    secret = tmp_path / "secret.txt"
    secret.write_text("not for fetching")
    url = {
        "file": secret.as_uri(),
        "data": "data:text/plain,not%20for%20fetching",
        "ftp": f"ftp://127.0.0.1:{ftp.port}/secret.txt",
    }[scheme]

    calls = [
        ("Failed to fetch", lambda: fetch_get(url)),
        ("Failed to fetch", lambda: fetch_get_bytes(url)),
        ("Failed to post to", lambda: fetch_post(url, "body")),
        ("Failed to fetch", lambda: fetch_request(get_config(url))),
    ]
    for action, call in calls:
        with pytest.raises(urllib.error.URLError) as raised:
            await call()
        assert raised.value.reason == refused(action, url, scheme)
    assert ftp.connections == 0


async def test_an_http_url_is_fetched(http):
    assert await fetch_get(f"{http}/ok") == "ok"
    assert bytes(await fetch_get_bytes(f"{http}/ok")) == b"ok"
    response = await fetch_request(get_config(f"{http}/ok"))
    assert response["status"] == 200
    assert response["body"] == "ok"


async def test_a_redirect_is_followed_only_to_http_or_https(http, ftp):
    assert await fetch_get(f"{http}/redirect?{http}/ok") == "ok"

    target = f"ftp://127.0.0.1:{ftp.port}/secret.txt"
    for call in (
        lambda: fetch_get(f"{http}/redirect?{target}"),
        lambda: fetch_get_bytes(f"{http}/redirect?{target}"),
        lambda: fetch_request(get_config(f"{http}/redirect?{target}")),
    ):
        with pytest.raises(urllib.error.URLError) as raised:
            await call()
        assert raised.value.reason == (
            f"Failed to fetch {http}/redirect?{target}: redirected to {target}, "
            "and only http and https URLs are fetched, not ftp"
        )
    assert ftp.connections == 0
