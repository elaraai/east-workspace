#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""MySQL ``ssl: some(true)`` connects over TLS, verified.

These run ``mysql_connect`` against a MySQL server on 127.0.0.1 that offers
TLS in its greeting, takes it up when the client asks (an SSLRequest), and
accepts any login, recording whether the login came over TLS. It presents a
certificate from an authority made for the test (``certificates.py``), which
the client trusts only where a test says so. The exported suites cover the
same flag against the MySQL test service.
"""

import socket
import ssl
import struct
import threading
from collections.abc import Iterator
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


def greeting() -> bytes:
    return (
        b"\x0a8.0.0-test\x00"
        + struct.pack("<I", 1)
        + SALT[:8]
        + b"\x00"
        + struct.pack("<HBHHB", CAPABILITIES & 0xFFFF, 33, 0x0002, CAPABILITIES >> 16, 21)
        + b"\x00" * 10
        + SALT[8:]
        + b"\x00mysql_native_password\x00"
    )


# OK: no rows affected, no insert id, autocommit on, no warnings
OK = b"\x00\x00\x00\x02\x00\x00\x00"


@dataclass
class Seen:
    """What the server saw of its clients."""

    logins: list[bool] = field(default_factory=list)
    """For each login (a handshake response) the server received, whether it came over TLS."""


def read_packet(conn: socket.socket) -> tuple[int, bytes]:
    header = read_exactly(conn, 4)
    return header[3], read_exactly(conn, int.from_bytes(header[:3], "little"))


def read_exactly(conn: socket.socket, size: int) -> bytes:
    data = b""
    while len(data) < size:
        chunk = conn.recv(size - len(data))
        if not chunk:
            raise ConnectionError("closed")
        data += chunk
    return data


def serve(seen: Seen, server_tls: ssl.SSLContext, conn: socket.socket) -> None:
    try:
        conn.sendall(packet(0, greeting()))
        sequence, payload = read_packet(conn)
        tls = False
        if struct.unpack("<I", payload[:4])[0] & CLIENT_SSL and len(payload) == 32:
            conn = server_tls.wrap_socket(conn, server_side=True)
            tls = True
            sequence, payload = read_packet(conn)
        seen.logins.append(tls)
        conn.sendall(packet(sequence + 1, OK))
        while True:
            sequence, payload = read_packet(conn)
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


@pytest.fixture
def server(certificates) -> Iterator[Server]:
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
            serve(seen, certificates.server, conn)

    thread = threading.Thread(target=accept, daemon=True)
    thread.start()
    yield Server(listening.getsockname()[1], seen)
    stop.set()
    thread.join()
    listening.close()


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
    assert server.seen.logins == []


@pytest.mark.parametrize("ssl", [none, some(False)])
async def test_without_ssl_the_login_is_plain(server, ssl):
    handle = await mysql_connect(config(server.port, ssl))
    await mysql_close(handle)
    assert server.seen.logins == [False]
