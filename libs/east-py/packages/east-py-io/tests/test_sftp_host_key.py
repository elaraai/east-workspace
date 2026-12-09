#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""SFTP ``sftp_connect`` checks the server's host key.

``hostKey: some(fingerprint)`` connects only to a server one of whose host
keys has that fingerprint, whatever the known hosts say, asking for the types
in east-node-io's order (Ed25519, ECDSA, RSA) and authenticating on no
connection whose key has not passed; ``none`` leaves the check to asyncssh's
default, the user's ``~/.ssh/known_hosts``, asking for the types it lists in
the same order. These run against asyncssh SFTP servers on 127.0.0.1 with
host keys made for the test, in a home directory made for each test
(``HOME``), where a known_hosts file is written when a test needs one.
east-node-io's ``sftp-host-key.spec.ts`` holds the same cases; the exported
suites cover the same config against the SFTP test service.
"""

import re
from collections.abc import AsyncIterator, Awaitable, Callable
from dataclasses import dataclass, field
from typing import Any

import asyncssh
import pytest
from east import coerce_to, none, some

from east_py_io.transfer import SftpConfigType, sftp_close, sftp_connect

ED25519 = asyncssh.generate_private_key("ssh-ed25519")
ECDSA = asyncssh.generate_private_key("ecdsa-sha2-nistp256")
RSA = asyncssh.generate_private_key("ssh-rsa")
# A key no server here holds
OTHER = asyncssh.generate_private_key("ssh-ed25519")


def fingerprint(key: asyncssh.SSHKey) -> str:
    return key.get_fingerprint("sha256")


def named(key: asyncssh.SSHKey) -> str:
    """A host key as a refusal names it: its type and fingerprint."""
    return f"{key.algorithm.decode()} {fingerprint(key)}"


@dataclass
class Listening:
    port: int
    connections: int = 0
    """The connections the server was offered."""
    authenticated: list[int] = field(default_factory=list)
    """The connections, numbered from 1, a client began authenticating on."""

    @property
    def name(self) -> str:
        """The name known_hosts lists the server by."""
        return f"[127.0.0.1]:{self.port}"


async def listening(keys: list[asyncssh.SSHKey]) -> tuple[Listening, Any]:
    """An SFTP server presenting ``keys``, which counts its connections and notes those a client authenticated on."""
    state = Listening(0)

    class Server(asyncssh.SSHServer):
        number = 0

        def connection_made(self, conn: asyncssh.SSHServerConnection) -> None:
            state.connections += 1
            self.number = state.connections

        def begin_auth(self, username: str) -> bool:
            state.authenticated.append(self.number)
            return True

        def password_auth_supported(self) -> bool:
            return True

        def validate_password(self, username: str, password: str) -> bool:
            return username == "testuser" and password == "testpass"

    listener = await asyncssh.listen(
        "127.0.0.1", 0, server_host_keys=keys, server_factory=Server, sftp_factory=True
    )
    state.port = listener.sockets[0].getsockname()[1]
    return state, listener


@pytest.fixture
async def server() -> AsyncIterator[Listening]:
    state, listener = await listening([ED25519, ECDSA])
    yield state
    listener.close()
    await listener.wait_closed()


@pytest.fixture
async def ed25519_and_rsa() -> AsyncIterator[Listening]:
    state, listener = await listening([RSA, ED25519])
    yield state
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


async def connect_and_close(port: int, host_key) -> None:
    handle = await sftp_connect(config(port, host_key))
    await sftp_close(handle)


async def counted(
    state: Listening, connect: Callable[[], Awaitable[None]]
) -> tuple[int, list[int]]:
    """Runs ``connect``: the connections it made, and those, numbered from 1, it authenticated on."""
    connections = state.connections
    authenticated = len(state.authenticated)
    await connect()
    return state.connections - connections, [
        number - connections for number in state.authenticated[authenticated:]
    ]


async def refused(connect: Awaitable[None]) -> str:
    with pytest.raises(Exception) as raised:
        await connect
    return str(raised.value)


async def test_connects_when_host_key_is_the_fingerprint_of_the_key_the_server_presents_first(
    server, home
):
    assert await counted(
        server, lambda: connect_and_close(server.port, some(fingerprint(ED25519)))
    ) == (1, [1])


async def test_connects_when_host_key_is_another_of_the_servers_keys_authenticating_only_where_it_is_presented(
    server, home
):
    assert await counted(
        server, lambda: connect_and_close(server.port, some(fingerprint(ECDSA)))
    ) == (2, [2])


async def test_refuses_a_host_key_that_is_none_of_the_servers_naming_every_key_and_authenticating_on_none(
    server, home
):
    message: list[str] = []

    async def connect() -> None:
        message.append(await refused(connect_and_close(server.port, some(fingerprint(OTHER)))))

    # A connect for every key, and one that finds the server has no other
    assert await counted(server, connect) == (3, [])
    assert message == [
        f"SFTP connection failed: 127.0.0.1:{server.port} presented host keys {named(ED25519)} and "
        f"{named(ECDSA)}, not the hostKey {fingerprint(OTHER)}"
    ]


async def test_host_key_alone_decides_whatever_known_hosts_lists(server, home):
    # known_hosts lists another key for the server: hostKey still connects
    known_hosts(home, listing(server.name, OTHER))
    await connect_and_close(server.port, some(fingerprint(ED25519)))

    # known_hosts lists the server's key: another hostKey is still refused
    known_hosts(home, listing(server.name, ED25519))
    message = await refused(connect_and_close(server.port, some(fingerprint(OTHER))))
    assert re.search(
        re.escape(f"presented host keys {named(ED25519)} and {named(ECDSA)}, not the hostKey"),
        message,
    )


async def test_refuses_a_host_key_that_is_not_a_sha256_fingerprint_before_connecting(server, home):
    connections = server.connections
    assert await refused(connect_and_close(server.port, some("ab:cd:ef"))) == (
        "SFTP connection failed: hostKey must be a host key fingerprint as ssh-keygen -l "
        "prints it, SHA256: and 43 base64 characters, not ab:cd:ef"
    )
    assert server.connections == connections


async def test_without_host_key_connects_to_a_server_known_hosts_lists(server, home):
    known_hosts(home, listing(server.name, ED25519))
    await connect_and_close(server.port, none)


def unlisted(port: int) -> str:
    return (
        f"SFTP connection failed: 127.0.0.1:{port} presented host key {fingerprint(ED25519)}, "
        "which the known_hosts file does not list for it; to connect, list it there or set "
        "hostKey to the server's host key fingerprint (SHA256:<base64>, as ssh-keygen -lf "
        "prints it for the server's public host key)"
    )


@pytest.mark.parametrize("listed", [False, True])
async def test_without_host_key_refuses_a_server_known_hosts_does_not_list_saying_how_to_set_it(
    server, home, listed
):
    if listed:
        known_hosts(home, listing(server.name, OTHER))
    assert await refused(connect_and_close(server.port, none)) == unlisted(server.port)


async def test_without_host_key_asks_for_the_type_of_key_known_hosts_lists_for_the_server(
    server, home
):
    # The server holds an ed25519 key, asked for first, which known_hosts does not list
    known_hosts(home, listing(server.name, ECDSA))
    assert await counted(server, lambda: connect_and_close(server.port, none)) == (1, [1])


async def test_without_host_key_asks_for_the_types_known_hosts_lists_in_the_one_order_ed25519_first(
    server, home
):
    # known_hosts lists the server's ECDSA key, then another ed25519 key: the
    # server is asked for its ed25519 key first, which is not listed
    known_hosts(home, listing(server.name, ECDSA), listing(server.name, OTHER))
    message: list[str] = []

    async def connect() -> None:
        message.append(await refused(connect_and_close(server.port, none)))

    assert await counted(server, connect) == (1, [])
    assert message == [unlisted(server.port)]


async def test_the_ed25519_keys_fingerprint_connects_on_the_first_connect(ed25519_and_rsa, home):
    state = ed25519_and_rsa
    assert await counted(
        state, lambda: connect_and_close(state.port, some(fingerprint(ED25519)))
    ) == (1, [1])


async def test_the_rsa_keys_fingerprint_connects_authenticating_only_on_the_connect_that_presents_it(
    ed25519_and_rsa, home
):
    state = ed25519_and_rsa
    assert await counted(state, lambda: connect_and_close(state.port, some(fingerprint(RSA)))) == (
        2,
        [2],
    )


async def test_the_fingerprint_of_neither_is_refused_naming_both_and_no_connection_is_authenticated_on(
    ed25519_and_rsa, home
):
    state = ed25519_and_rsa
    message: list[str] = []

    async def connect() -> None:
        message.append(await refused(connect_and_close(state.port, some(fingerprint(OTHER)))))

    # RSA is asked for last: no connect is left to make after it
    assert await counted(state, connect) == (2, [])
    assert message == [
        f"SFTP connection failed: 127.0.0.1:{state.port} presented host keys {named(ED25519)} and "
        f"{named(RSA)}, not the hostKey {fingerprint(OTHER)}"
    ]
