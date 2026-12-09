#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""SFTP ``sftp_connect`` checks the server's host key.

``hostKey: some(fingerprint)`` connects only to a server whose host key has
that fingerprint, whatever the known hosts say; ``none`` leaves the check to
asyncssh's default, the user's ``~/.ssh/known_hosts``. These run against an
asyncssh SFTP server on 127.0.0.1 with a host key made for the test, in a home
directory made for each test (``HOME``), where a known_hosts file is written
when a test needs one. The exported suites cover the same config against the
SFTP test service.
"""

import re
from collections.abc import AsyncIterator
from dataclasses import dataclass

import asyncssh
import pytest
from east import coerce_to, none, some

from east_py_io.transfer import SftpConfigType, sftp_close, sftp_connect

HOST_KEY = asyncssh.generate_private_key("ssh-ed25519")
OTHER_KEY = asyncssh.generate_private_key("ssh-ed25519")


class Server(asyncssh.SSHServer):
    connections = 0

    def connection_made(self, conn: asyncssh.SSHServerConnection) -> None:
        Server.connections += 1

    def begin_auth(self, username: str) -> bool:
        return True

    def password_auth_supported(self) -> bool:
        return True

    def validate_password(self, username: str, password: str) -> bool:
        return username == "testuser" and password == "testpass"


@dataclass
class Listening:
    port: int

    @property
    def name(self) -> str:
        """The name known_hosts lists the server by."""
        return f"[127.0.0.1]:{self.port}"


@pytest.fixture
async def server() -> AsyncIterator[Listening]:
    listener = await asyncssh.listen(
        "127.0.0.1",
        0,
        server_host_keys=[HOST_KEY],
        server_factory=Server,
        sftp_factory=True,
    )
    yield Listening(listener.sockets[0].getsockname()[1])
    listener.close()
    await listener.wait_closed()


@pytest.fixture
def home(tmp_path, monkeypatch):
    monkeypatch.setenv("HOME", str(tmp_path))
    return tmp_path


def known_hosts(home, *lines: str) -> None:
    (home / ".ssh").mkdir(exist_ok=True)
    (home / ".ssh" / "known_hosts").write_text("".join(f"{line}\n" for line in lines))


def listing(name: str, key: asyncssh.SSHKey) -> str:
    return f"{name} {key.export_public_key('openssh').decode().strip()}"


def config(port: int, host_key):
    return coerce_to(
        {
            "host": "127.0.0.1",
            "port": port,
            "username": "testuser",
            "password": some("testpass"),
            "privateKey": none,
            "hostKey": host_key,
        },
        SftpConfigType,
    )


SERVER_FP = HOST_KEY.get_fingerprint("sha256")
OTHER_FP = OTHER_KEY.get_fingerprint("sha256")


async def test_connects_when_host_key_is_the_fingerprint_of_the_key_the_server_presents(server, home):
    handle = await sftp_connect(config(server.port, some(SERVER_FP)))
    await sftp_close(handle)


async def test_host_key_alone_decides_whatever_known_hosts_lists(server, home):
    # known_hosts lists another key for the server: hostKey still connects
    known_hosts(home, listing(server.name, OTHER_KEY))
    handle = await sftp_connect(config(server.port, some(SERVER_FP)))
    await sftp_close(handle)

    # known_hosts lists the server's key: another hostKey is still refused
    known_hosts(home, listing(server.name, HOST_KEY))
    with pytest.raises(Exception, match=re.escape(f"presented host key {SERVER_FP}, not the hostKey")):
        await sftp_connect(config(server.port, some(OTHER_FP)))


async def test_refuses_a_server_whose_key_has_another_fingerprint_naming_the_one_it_has(server, home):
    with pytest.raises(Exception) as raised:
        await sftp_connect(config(server.port, some(OTHER_FP)))
    assert str(raised.value) == (
        f"SFTP connection failed: 127.0.0.1:{server.port} presented host key {SERVER_FP}, "
        f"not the hostKey {OTHER_FP}"
    )


async def test_refuses_a_host_key_that_is_not_a_sha256_fingerprint_before_connecting(server, home):
    connections = Server.connections
    with pytest.raises(Exception) as raised:
        await sftp_connect(config(server.port, some("ab:cd:ef")))
    assert str(raised.value) == (
        "SFTP connection failed: hostKey must be a host key fingerprint as ssh-keygen -l "
        "prints it, SHA256: and 43 base64 characters, not ab:cd:ef"
    )
    assert Server.connections == connections


async def test_without_host_key_connects_to_a_server_known_hosts_lists(server, home):
    known_hosts(home, listing(server.name, HOST_KEY))
    handle = await sftp_connect(config(server.port, none))
    await sftp_close(handle)


@pytest.mark.parametrize("listed", [False, True])
async def test_without_host_key_refuses_a_server_known_hosts_does_not_list_saying_how_to_set_it(
    server, home, listed
):
    if listed:
        known_hosts(home, listing(server.name, OTHER_KEY))
    with pytest.raises(Exception) as raised:
        await sftp_connect(config(server.port, none))
    assert str(raised.value) == (
        f"SFTP connection failed: 127.0.0.1:{server.port} presented host key {SERVER_FP}, "
        "which the known_hosts file does not list for it; to connect, list it there or set "
        "hostKey to the server's host key fingerprint (SHA256:<base64>, as ssh-keygen -lf "
        "prints it for the server's public host key)"
    )
