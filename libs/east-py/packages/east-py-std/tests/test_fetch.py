#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""Fetch takes the URLs the TypeScript runtime's fetch takes: http, https and data.

urllib, which the fetch functions request with, reads ``file:`` and ``ftp:``
URLs too, and follows a redirect to ``ftp:``. Each of the four functions
refuses a URL of another scheme before any request is made, with a
``URLError`` worded as the TypeScript runtime words a failed fetch
(``Failed to fetch <url>: ...``), and follows a redirect only to http or
https. A ``data:`` URL is answered as Node's fetch answers it (the values
below are what it gives). An ``ftp:`` URL here names a listener on 127.0.0.1
that counts the connections it is offered: none is.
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


class Server(ThreadingHTTPServer):
    """An HTTP server whose ``/to/<name>`` redirects to ``targets[name]``, a URL the test names."""

    targets: dict[str, str]


class Handler(BaseHTTPRequestHandler):
    """``/ok`` answers ``ok``; ``/to/<name>`` redirects to the URL the server holds under ``<name>``."""

    @override
    def do_GET(self) -> None:
        assert isinstance(self.server, Server)
        if self.path.startswith("/to/"):
            target = self.server.targets.get(self.path.removeprefix("/to/"))
            if target is None:
                self.send_error(404)
                return
            self.send_response(302)
            self.send_header("Location", target)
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


def redirect_targets(http: str, ftp: Listener) -> dict[str, str]:
    """Where ``/to/<name>`` redirects: the server's own ``/ok``, the FTP listener, and a ``data:`` URL."""
    return {"ok": f"{http}/ok", "ftp": f"ftp://127.0.0.1:{ftp.port}/secret.txt", "data": "data:,secret"}


@pytest.fixture
def http(ftp: Listener) -> Iterator[str]:
    server = Server(("127.0.0.1", 0), Handler)
    url = f"http://127.0.0.1:{server.server_address[1]}"
    server.targets = redirect_targets(url, ftp)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    yield url
    server.shutdown()
    server.server_close()
    thread.join()


def get_config(url: str):
    return coerce_to(
        {"url": url, "method": variant("GET", None), "headers": {}, "body": none},
        FetchRequestConfigType,
    )


def refused(action: str, url: str, scheme: str) -> str:
    return f"{action} {url}: only http, https and data URLs are fetched, not {scheme}"


@pytest.mark.parametrize("scheme", ["file", "ftp"])
async def test_every_fetch_refuses_a_url_that_is_not_http_https_or_data(tmp_path, ftp, scheme):
    secret = tmp_path / "secret.txt"
    secret.write_text("not for fetching")
    url = {
        "file": secret.as_uri(),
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


async def test_a_data_url_is_fetched_as_nodes_fetch_answers_it():
    assert await fetch_get("data:,a%20b") == "a b"
    assert bytes(await fetch_get_bytes("data:text/plain;base64,aGk=")) == b"hi"
    assert await fetch_post("data:,hi", "ignored") == "hi"

    response = await fetch_request(get_config("data:text/html;charset=utf-8,%3Cb%3E"))
    assert response["status"] == 200
    assert response["statusText"] == "OK"
    assert dict(response["headers"].items()) == {"content-type": "text/html;charset=utf-8"}
    assert response["body"] == "<b>"
    assert response["ok"] is True


@pytest.mark.parametrize("scheme", ["ftp", "data"])
async def test_a_redirect_is_followed_only_to_http_or_https(http, ftp, scheme):
    assert await fetch_get(f"{http}/to/ok") == "ok"

    target = redirect_targets(http, ftp)[scheme]
    for call in (
        lambda: fetch_get(f"{http}/to/{scheme}"),
        lambda: fetch_get_bytes(f"{http}/to/{scheme}"),
        lambda: fetch_request(get_config(f"{http}/to/{scheme}")),
    ):
        with pytest.raises(urllib.error.URLError) as raised:
            await call()
        assert raised.value.reason == (
            f"Failed to fetch {http}/to/{scheme}: redirected to {target}, "
            f"and only http and https URLs are fetched, not {scheme}"
        )
    assert ftp.connections == 0
