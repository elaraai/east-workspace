#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""FTP ``secure: true`` connects over implicit TLS, verified, as the TypeScript runtime does.

basic-ftp, the TypeScript runtime's client, takes ``secure`` to mean implicit
TLS: TLS from the first byte, the server's certificate verified, and, after
login, ``PBSZ 0`` and ``PROT P`` to protect the data connections. These run
``ftp_connect`` against an FTP server on 127.0.0.1 that answers a login and
records what it was sent and how; the TLS server presents a certificate from
an authority made for the test (``certificates.py``), which the client trusts
only where a test says so. The FTP service the exported suites run against
does not speak TLS.
"""

import asyncio
from collections.abc import AsyncIterator
from dataclasses import dataclass, field

import pytest
from east import coerce_to

from east_py_io.transfer import FtpConfigType, ftp_close, ftp_connect

from .certificates import Certificates, issue

REPLIES = {"USER": "331 password", "PASS": "230 in", "PBSZ": "200 ok", "PROT": "200 ok"}


@dataclass
class Seen:
    """What the server saw of its clients."""

    tls: list[bool] = field(default_factory=list)
    """For each client that reached the greeting, whether it came over TLS."""
    commands: list[str] = field(default_factory=list)
    """The commands they sent, as sent."""


async def serve(seen: Seen, reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
    seen.tls.append(writer.get_extra_info("ssl_object") is not None)
    writer.write(b"220 ready\r\n")
    await writer.drain()
    while line := await reader.readline():
        command = line.decode().strip()
        seen.commands.append(command)
        writer.write(f"{REPLIES.get(command.split(' ')[0], '502 no')}\r\n".encode())
        await writer.drain()
    writer.close()


@dataclass
class Server:
    port: int
    seen: Seen


@pytest.fixture
def certificates(tmp_path) -> Certificates:
    return issue(tmp_path)


@pytest.fixture
async def tls_server(certificates) -> AsyncIterator[Server]:
    seen = Seen()
    server = await asyncio.start_server(
        lambda r, w: serve(seen, r, w), "127.0.0.1", 0, ssl=certificates.server
    )
    yield Server(server.sockets[0].getsockname()[1], seen)
    server.close()


@pytest.fixture
async def plain_server() -> AsyncIterator[Server]:
    seen = Seen()
    server = await asyncio.start_server(lambda r, w: serve(seen, r, w), "127.0.0.1", 0)
    yield Server(server.sockets[0].getsockname()[1], seen)
    server.close()


def config(port: int, secure: bool):
    return coerce_to(
        {"host": "127.0.0.1", "port": port, "user": "testuser", "password": "testpass", "secure": secure},
        FtpConfigType,
    )


async def test_secure_connects_over_implicit_tls_and_protects_the_data_connections(
    tls_server, certificates, monkeypatch
):
    monkeypatch.setenv("SSL_CERT_FILE", str(certificates.ca_file))
    handle = await ftp_connect(config(tls_server.port, True))
    ftp_close(handle)
    assert tls_server.seen.tls == [True]
    assert tls_server.seen.commands == ["USER testuser", "PASS testpass", "PBSZ 0", "PROT P"]


async def test_secure_refuses_a_server_whose_certificate_is_not_trusted(tls_server, monkeypatch):
    monkeypatch.delenv("SSL_CERT_FILE", raising=False)
    with pytest.raises(Exception, match=r"^FTP connection failed: .*CERTIFICATE_VERIFY_FAILED"):
        await ftp_connect(config(tls_server.port, True))
    assert tls_server.seen.commands == []


async def test_without_secure_the_connection_is_plain(plain_server):
    handle = await ftp_connect(config(plain_server.port, False))
    ftp_close(handle)
    assert plain_server.seen.tls == [False]
    assert plain_server.seen.commands == ["USER testuser", "PASS testpass"]
