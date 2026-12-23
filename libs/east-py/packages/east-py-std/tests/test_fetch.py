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
https, and to another origin without the headers meant for the first. A
``data:`` URL is answered as Node's fetch answers it (the values
below are what it gives). An ``ftp:`` URL here names a listener on 127.0.0.1
that counts the connections it is offered: none is.
"""

import json
import socket
import threading
import urllib.error
from collections.abc import Iterator
from contextlib import contextmanager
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
    """``/ok`` answers ``ok``, ``/headers`` the request's own headers as JSON, their names in lower
    case; ``/to/<name>`` redirects to the URL the server holds under ``<name>``."""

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
            asked = {name.lower(): value for name, value in self.headers.items()}
            body = json.dumps(asked).encode() if self.path == "/headers" else b"ok"
            self.send_response(200)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    @override
    def log_message(self, format: str, *args: object) -> None:
        pass


def redirect_targets(http: str, ftp: Listener) -> dict[str, str]:
    """Where ``/to/<name>`` redirects: the server's own ``/ok``, the FTP listener, and a ``data:`` URL."""
    return {"ok": f"{http}/ok", "ftp": f"ftp://127.0.0.1:{ftp.port}/secret.txt", "data": "data:,secret"}


@contextmanager
def serving() -> Iterator[tuple[Server, str]]:
    """A server on 127.0.0.1, on a port and so an origin of its own, and its URL."""
    server = Server(("127.0.0.1", 0), Handler)
    server.targets = {}
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield server, f"http://127.0.0.1:{server.server_address[1]}"
    finally:
        server.shutdown()
        server.server_close()
        thread.join()


@pytest.fixture
def http(ftp: Listener) -> Iterator[str]:
    with serving() as (server, url):
        server.targets = redirect_targets(url, ftp)
        yield url


def get_config(url: str, headers: dict[str, str] | None = None):
    return coerce_to(
        {"url": url, "method": variant("GET", None), "headers": headers or {}, "body": none},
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


async def test_a_redirect_to_another_origin_is_followed_without_the_headers_meant_for_the_first():
    meant = {
        "authorization": "Bearer t",
        "proxy-authorization": "Basic cDpw",
        "cookie": "a=1",
        "host": "named.example",
    }
    sent = {"Authorization": "Bearer t", "PROXY-AUTHORIZATION": "Basic cDpw", "cookie": "a=1"}
    config_headers = {**sent, "Host": "named.example", "X-Kept": "yes"}
    with serving() as (first, first_url), serving() as (second, second_url):
        first.targets = {
            "same": f"{first_url}/headers",
            "other": f"{second_url}/headers",
            "back": f"{second_url}/to/first",
        }
        second.targets = {"first": f"{first_url}/headers"}

        async def asked(name: str) -> dict[str, str]:
            """The headers the last request of ``/to/<name>`` carried, of those meant for the first origin or kept."""
            response = await fetch_request(get_config(f"{first_url}/to/{name}", config_headers))
            headers = json.loads(response["body"])
            return {k: v for k, v in headers.items() if k in meant or k == "x-kept"}

        assert await asked("same") == {**meant, "x-kept": "yes"}
        assert await asked("other") == {"host": second_url.removeprefix("http://"), "x-kept": "yes"}
        # Dropped once, they stay dropped, whoever the next redirect names
        assert await asked("back") == {"host": first_url.removeprefix("http://"), "x-kept": "yes"}
