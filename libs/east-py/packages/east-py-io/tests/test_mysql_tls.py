#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""MySQL ``ssl: some(true)`` connects over TLS, verified, or not at all.

These run ``mysql_connect`` against a MySQL server on 127.0.0.1 that offers
TLS in its greeting (or, where a test says so, does not), takes it up when the
client asks (an SSLRequest), and accepts any login, recording what it was sent
and whether the login came over TLS. It presents a certificate from an
authority made for the test (``certificates.py``), which the client trusts
only where a test says so. The exported suites cover the same flag against the
MySQL test service.
"""

import socket
import ssl
import struct
import threading
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field

import pytest
from east import coerce_to, none, some

from east_py_io.sql import MySqlConfigType, mysql_close, mysql_connect

from .certificates import Certificates, issue

CLIENT_SSL = 0x800
# LONG_PASSWORD, LONG_FLAG, CONNECT_WITH_DB, PROTOCOL_41, SSL, TRANSACTIONS,
# SECURE_CONNECTION, PLUGIN_AUTH
CAPABILITIES = 0x1 | 0x4 | 0x8 | 0x200 | CLIENT_SSL | 0x2000 | 0x8000 | 0x80000
SALT = b"abcdefghijklmnopqrst"


def packet(sequence: int, payload: bytes) -> bytes:
    return len(payload).to_bytes(3, "little") + bytes([sequence]) + payload


def greeting(offers_tls: bool) -> bytes:
    capabilities = CAPABILITIES if offers_tls else CAPABILITIES & ~CLIENT_SSL
    return (
        b"\x0a8.0.0-test\x00"
        + struct.pack("<I", 1)
        + SALT[:8]
        + b"\x00"
        + struct.pack("<HBHHB", capabilities & 0xFFFF, 33, 0x0002, capabilities >> 16, 21)
        + b"\x00" * 10
        + SALT[8:]
        + b"\x00mysql_native_password\x00"
    )


# OK: no rows affected, no insert id, autocommit on, no warnings
OK = b"\x00\x00\x00\x02\x00\x00\x00"


@dataclass
class Seen:
    """What the server saw of its clients."""

    packets: int = 0
    """How many packets clients sent it."""
    tls_requests: int = 0
    """How many asked for TLS (an SSLRequest)."""
    logins: list[bool] = field(default_factory=list)
    """For each login (a handshake response) the server received, whether it came over TLS."""


def read_packet(seen: Seen, conn: socket.socket) -> tuple[int, bytes]:
    header = read_exactly(conn, 4)
    payload = read_exactly(conn, int.from_bytes(header[:3], "little"))
    seen.packets += 1
    return header[3], payload


def read_exactly(conn: socket.socket, size: int) -> bytes:
    data = b""
    while len(data) < size:
        chunk = conn.recv(size - len(data))
        if not chunk:
            raise ConnectionError("closed")
        data += chunk
    return data


def serve(seen: Seen, server_tls: ssl.SSLContext, offers_tls: bool, conn: socket.socket) -> None:
    try:
        conn.sendall(packet(0, greeting(offers_tls)))
        sequence, payload = read_packet(seen, conn)
        tls = False
        if struct.unpack("<I", payload[:4])[0] & CLIENT_SSL and len(payload) == 32:
            seen.tls_requests += 1
            conn = server_tls.wrap_socket(conn, server_side=True)
            tls = True
            sequence, payload = read_packet(seen, conn)
        seen.logins.append(tls)
        conn.sendall(packet(sequence + 1, OK))
        while True:
            sequence, payload = read_packet(seen, conn)
            if payload[:1] == b"\x01":  # COM_QUIT
                break
            conn.sendall(packet(sequence + 1, OK))
    except (ConnectionError, OSError):
        pass
    finally:
        conn.close()


@dataclass
class Server:
    port: int
    seen: Seen


@pytest.fixture
def certificates(tmp_path) -> Certificates:
    return issue(tmp_path)


@contextmanager
def running(certificates: Certificates, offers_tls: bool) -> Iterator[Server]:
    """The server, in a thread: it serves one client at a time."""
    seen = Seen()
    listening = socket.create_server(("127.0.0.1", 0))
    listening.settimeout(0.05)
    stop = threading.Event()

    def accept() -> None:
        # A blocked accept() is not woken by close(): it waits a moment at a time
        while not stop.is_set():
            try:
                conn, _ = listening.accept()
            except TimeoutError:
                continue
            conn.settimeout(10)
            serve(seen, certificates.server, offers_tls, conn)

    thread = threading.Thread(target=accept, daemon=True)
    thread.start()
    yield Server(listening.getsockname()[1], seen)
    stop.set()
    thread.join()
    listening.close()


@pytest.fixture
def server(certificates) -> Iterator[Server]:
    with running(certificates, offers_tls=True) as server:
        yield server


@pytest.fixture
def plain_server(certificates) -> Iterator[Server]:
    """A server whose greeting does not offer TLS."""
    with running(certificates, offers_tls=False) as server:
        yield server


def config(port: int, ssl):
    return coerce_to(
        {
            "host": "127.0.0.1",
            "port": port,
            "database": "testdb",
            "user": "testuser",
            "password": "testpass",
            "ssl": ssl,
            "maxConnections": none,
        },
        MySqlConfigType,
    )


async def test_ssl_logs_in_over_tls_to_a_server_whose_certificate_is_trusted(
    server, certificates, monkeypatch
):
    monkeypatch.setenv("SSL_CERT_FILE", str(certificates.ca_file))
    handle = await mysql_connect(config(server.port, some(True)))
    await mysql_close(handle)
    assert server.seen.logins == [True]


async def test_ssl_refuses_a_server_whose_certificate_is_not_trusted_before_logging_in(
    server, monkeypatch
):
    monkeypatch.delenv("SSL_CERT_FILE", raising=False)
    with pytest.raises(Exception, match=r"^MySQL connection failed: .*CERTIFICATE_VERIFY_FAILED"):
        await mysql_connect(config(server.port, some(True)))
    # It asked for TLS, and went no further than the handshake
    assert server.seen.tls_requests == 1
    assert server.seen.logins == []


async def test_ssl_refuses_a_server_that_does_not_offer_tls_sending_it_nothing(plain_server):
    with pytest.raises(Exception) as raised:
        await mysql_connect(config(plain_server.port, some(True)))
    assert str(raised.value) == (
        "MySQL connection failed: (2026, 'Server does not support secure connection')"
    )
    assert plain_server.seen.packets == 0
    assert plain_server.seen.logins == []


@pytest.mark.parametrize("ssl", [none, some(False)])
async def test_without_ssl_the_login_is_plain(server, ssl):
    handle = await mysql_connect(config(server.port, ssl))
    await mysql_close(handle)
    assert server.seen.logins == [False]
