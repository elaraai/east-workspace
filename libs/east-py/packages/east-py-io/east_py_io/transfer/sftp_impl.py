#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""SFTP platform functions for East.

Provides SFTP file transfer operations for East programs.  The ``*_impl``
functions are plain Python callables taking and returning East values - import
them directly from a project's own ``@platform_function`` to reuse the
implementations without an IR round-trip.
"""

import importlib.util
import os
import re
import uuid
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any

from east.runtime.platform import platform_function, platform_functions

_HAS_SFTP_SUPPORT = importlib.util.find_spec("asyncssh") is not None

# A host key fingerprint as ``ssh-keygen -l`` prints it
_FINGERPRINT = re.compile(r"SHA256:[A-Za-z0-9+/]{43}")

# The host key types sftp_connect asks a server for, in the order it asks for
# them, and the algorithms it asks for each by: OpenSSH's client order -
# Ed25519, then ECDSA, then RSA signed with SHA-2 - which east-node-io asks in
# too, so that a server presents the same key to both.
_HOST_KEY_TYPES: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("ssh-ed25519", ("ssh-ed25519",)),
    ("ecdsa-sha2-nistp256", ("ecdsa-sha2-nistp256",)),
    ("ecdsa-sha2-nistp384", ("ecdsa-sha2-nistp384",)),
    ("ecdsa-sha2-nistp521", ("ecdsa-sha2-nistp521",)),
    ("ssh-rsa", ("rsa-sha2-512", "rsa-sha2-256")),
)

# Every host key type sftp_connect asks for, in the order it asks
_ALL_HOST_KEY_TYPES: tuple[str, ...] = tuple(key_type for key_type, _ in _HOST_KEY_TYPES)


def _algorithms_for(types: Sequence[str]) -> list[str]:
    """The algorithms that ask for a host key of one of ``types``, in the order of _HOST_KEY_TYPES."""
    return [
        algorithm
        for key_type, algorithms in _HOST_KEY_TYPES
        if key_type in types
        for algorithm in algorithms
    ]


def _presented_host_keys(keys: Sequence[Any]) -> str:
    """The host keys a server presented, as a refusal names them.

    Each one's type and fingerprint, in the order presented (``host key
    ssh-ed25519 SHA256:...``, ``host keys ssh-ed25519 SHA256:... and ssh-rsa
    SHA256:...``).
    """
    named = [f"{key.algorithm.decode()} {key.get_fingerprint('sha256')}" for key in keys]
    if len(named) == 1:
        return f"host key {named[0]}"
    return f"host keys {', '.join(named[:-1])} and {named[-1]}"


def _known_hosts_algorithms(host: str, port: int) -> list[str]:
    """The host key algorithms to ask for when ``~/.ssh/known_hosts`` decides.

    Those of the types it lists for the server, as asyncssh matches it, in
    the order of _HOST_KEY_TYPES (every type, when it lists none); after
    every type's certificate when it lists a certificate authority for the
    server.
    """
    import asyncssh

    path = Path("~", ".ssh", "known_hosts").expanduser()
    if not (path.is_file() and os.access(path, os.R_OK)):
        return _algorithms_for(_ALL_HOST_KEY_TYPES)
    trusted, authorities, *_ = asyncssh.match_known_hosts(
        str(path), host, "", None if port == 22 else port
    )
    listed = [
        key_type
        for key_type in _ALL_HOST_KEY_TYPES
        if any(key.algorithm.decode() == key_type for key in trusted)
    ]
    algorithms = _algorithms_for(listed or _ALL_HOST_KEY_TYPES)
    if authorities:
        return [
            f"{algorithm}-cert-v01@openssh.com"
            for algorithm in _algorithms_for(_ALL_HOST_KEY_TYPES)
        ] + algorithms
    return algorithms


async def _connect(
    host: str,
    port: int,
    username: str,
    algorithms: Sequence[str],
    accept: Callable[[Any], bool],
    seen: list[Any],
    options: dict[str, Any],
) -> Any:
    """One connect, asking for host keys by ``algorithms``.

    Each key the server presents that nothing else trusts is added to
    ``seen``, and passes only if ``accept`` passes it; no authentication is
    sent before a key passes.
    """
    import asyncssh

    class HostKeyCheck(asyncssh.SSHClient):
        def validate_host_public_key(self, _host: str, _addr: str, _port: int, key: Any) -> bool:
            seen.append(key)
            return accept(key)

    return await asyncssh.connect(
        host,
        port=port,
        username=username,
        client_factory=HostKeyCheck,
        server_host_key_algs=list(algorithms),
        **options,
    )


async def _connect_to_host_key(
    host: str, port: int, username: str, expected: str, options: dict[str, Any]
) -> Any:
    """Connect to the server whose host keys include the one ``expected`` names.

    A connect asking for every type, and, while the key presented is not the
    one, another asking only for the types after it - one per further key the
    server holds - until the server presents it or has none left. The known
    hosts trust no key beforehand.

    Raises:
        Exception: the server presented no key with the fingerprint
            ``expected``, naming every key it presented.
    """
    import asyncssh

    options = {**options, "known_hosts": lambda _host, _addr, _port: ([], [], [])}
    presented: list[Any] = []
    types: Sequence[str] = _ALL_HOST_KEY_TYPES
    while types:
        seen: list[Any] = []
        try:
            return await _connect(
                host,
                port,
                username,
                _algorithms_for(types),
                lambda key: bool(key.get_fingerprint("sha256") == expected),
                seen,
                options,
            )
        except asyncssh.HostKeyNotVerifiable:
            if not seen:
                raise
            presented.append(seen[-1])
        except (asyncssh.ConnectionLost, asyncssh.KeyExchangeFailed):
            # Ended in the key exchange, before a key was presented: the
            # server holds no host key of the types asked for
            if seen or not presented:
                raise
            break
        key_type = presented[-1].algorithm.decode()
        types = types[types.index(key_type) + 1 :] if key_type in types else ()
    raise Exception(
        f"{host}:{port} presented {_presented_host_keys(presented)}, not the hostKey {expected}"
    )


def _check_sftp_support() -> None:
    """Raise if the sftp extra (asyncssh) isn't installed."""
    if not _HAS_SFTP_SUPPORT:
        raise NotImplementedError(
            "SFTP support requires the 'sftp' extra. "
            "Add east-py-io[sftp] to your pyproject.toml dependencies."
        )


from east.types.types import BlobType, NullType, StringType
from east.types.values import EastArray, EastBlob, EastStruct

from .types import ConnectionHandleType, FileEntryType, FileListType, SftpConfigType

# Connection storage
_connections: dict[str, tuple[Any, Any]] = {}


@platform_function(
    name="sftp_connect",
    inputs=[SftpConfigType],
    output=ConnectionHandleType,
)
async def sftp_connect(config: EastStruct) -> str:
    """Open a connection to an SFTP server and return a session handle.

    Connects with a private key when ``privateKey`` is present; falls back
    to password authentication otherwise.  The server is asked for a host
    key of these types, in this order: Ed25519, ECDSA (P-256, P-384, P-521),
    RSA signed with SHA-256 or SHA-512 - as OpenSSH's client and east-node-io
    do.  The key is checked before authenticating, and no connection whose
    key has not passed is authenticated on: with ``hostKey``
    ``some(fingerprint)`` it must have that fingerprint (OpenSSH's
    ``SHA256:<base64>``), which may be the fingerprint of any of the server's
    host keys - a key presented that is not is followed by a connect asking
    only for the types after it, until the server presents the ``hostKey`` or
    has none left, and the connect is then refused with an error naming every
    key it presented, type and fingerprint.  With ``none`` asyncssh's default
    check applies - the key must be in the user's known hosts
    (``~/.ssh/known_hosts``), which the connect asks for the types of (all of
    them, when it lists none for the server); a key that is not is refused
    with an error naming the fingerprint the server presented.

    Args:
        config: ``SftpConfigType`` (``EastStruct``) with fields:

            - ``host`` (``String``): server hostname or IP.
            - ``port`` (``Integer``): server port (typically 22).
            - ``username`` (``String``): login username.
            - ``password`` (``Option<String>``): password; used when
              ``privateKey`` is absent.
            - ``privateKey`` (``Option<String>``): PEM-encoded private key;
              preferred over password when both are present.
            - ``hostKey`` (``Option<String>``): the fingerprint of any of
              the server's host keys, as ``ssh-keygen -lf`` prints it;
              ``none`` checks the key against the user's known hosts.

    Returns:
        ``ConnectionHandleType`` (``String``) - opaque UUID identifying the
        live session; pass to all subsequent ``sftp_*`` calls.

    Raises:
        NotImplementedError: the ``sftp`` extra (asyncssh) is not installed.
        Exception: ``hostKey`` is not a ``SHA256:`` fingerprint, none of the
            server's host keys is the one ``hostKey`` names, the server's
            host key is not one the known hosts list, or connection or
            authentication failure.
    """
    _check_sftp_support()
    import asyncssh

    try:
        host = config["host"]
        port = int(config["port"])
        username = config["username"]

        password_opt = config["password"]
        password = password_opt.value if password_opt.type == "some" else None

        private_key_opt = config["privateKey"]
        private_key = private_key_opt.value if private_key_opt.type == "some" else None

        host_key_opt = config["hostKey"]
        expected = host_key_opt.value if host_key_opt.type == "some" else None
        if expected is not None and not _FINGERPRINT.fullmatch(expected):
            raise Exception(
                "hostKey must be a host key fingerprint as ssh-keygen -l prints it, "
                f"SHA256: and 43 base64 characters, not {expected}"
            )

        options: dict[str, Any] = (
            {"client_keys": [private_key]} if private_key else {"password": password}
        )

        if expected is not None:
            conn = await _connect_to_host_key(host, port, username, expected, options)
        else:
            # The known hosts decide, as asyncssh reads them; a key they do
            # not trust is refused
            seen: list[Any] = []
            try:
                conn = await _connect(
                    host,
                    port,
                    username,
                    _known_hosts_algorithms(host, port),
                    lambda _key: False,
                    seen,
                    options,
                )
            except asyncssh.HostKeyNotVerifiable as e:
                if not seen:
                    raise
                raise Exception(
                    f"{host}:{port} presented host key {seen[-1].get_fingerprint('sha256')}, which the "
                    "known_hosts file does not list for it; to connect, list it there or set hostKey to "
                    "the server's host key fingerprint (SHA256:<base64>, as ssh-keygen -lf prints it for "
                    "the server's public host key)"
                ) from e

        sftp = await conn.start_sftp_client()

        handle = str(uuid.uuid4())
        _connections[handle] = (conn, sftp)

        return handle
    except Exception as e:
        raise Exception(f"SFTP connection failed: {e}") from e


@platform_function(
    name="sftp_put",
    inputs=[ConnectionHandleType, StringType, BlobType],
    output=NullType,
)
async def sftp_put(handle: str, remote_path: str, data: EastBlob) -> None:
    """Upload a file to an SFTP server.

    Args:
        handle: ``ConnectionHandleType`` (``String``) - session handle from
            :func:`sftp_connect`.
        remote_path: ``String`` - destination path on the server.
        data: ``Blob`` (``EastBlob``) - binary content to upload.

    Returns:
        ``Null`` on success.

    Raises:
        Exception: invalid handle, or upload failure.
    """
    try:
        if handle not in _connections:
            raise Exception(f"Invalid connection handle: {handle}")

        _, sftp = _connections[handle]

        async with sftp.open(remote_path, "wb") as f:
            await f.write(bytes(data))
    except Exception as e:
        raise Exception(f"SFTP put failed: {e}") from e


@platform_function(
    name="sftp_get",
    inputs=[ConnectionHandleType, StringType],
    output=BlobType,
)
async def sftp_get(handle: str, remote_path: str) -> EastBlob:
    """Download a file from an SFTP server.

    Args:
        handle: ``ConnectionHandleType`` (``String``) - session handle from
            :func:`sftp_connect`.
        remote_path: ``String`` - source path on the server.

    Returns:
        ``Blob`` (``EastBlob``) - raw file content.

    Raises:
        Exception: invalid handle, or download failure.
    """
    try:
        if handle not in _connections:
            raise Exception(f"Invalid connection handle: {handle}")

        _, sftp = _connections[handle]

        async with sftp.open(remote_path, "rb") as f:
            data = await f.read()
            return EastBlob(data if isinstance(data, bytes) else data.encode())
    except Exception as e:
        raise Exception(f"SFTP get failed: {e}") from e


@platform_function(
    name="sftp_list",
    inputs=[ConnectionHandleType, StringType],
    output=FileListType,
)
async def sftp_list(handle: str, remote_path: str) -> EastArray:
    """List entries in a directory on an SFTP server.

    Args:
        handle: ``ConnectionHandleType`` (``String``) - session handle from
            :func:`sftp_connect`.
        remote_path: ``String`` - directory path to list.

    Returns:
        ``Array<FileEntryType>`` (``EastArray``) - one ``FileEntryType``
        struct per entry: ``name`` (``String``), ``path`` (``String``),
        ``size`` (``Integer``), ``isDirectory`` (``Boolean``),
        ``modifiedTime`` (``String`` - mtime as a numeric string, or empty).

    Raises:
        Exception: invalid handle, or listing failure.
    """
    import asyncssh

    try:
        if handle not in _connections:
            raise Exception(f"Invalid connection handle: {handle}")

        _, sftp = _connections[handle]

        entries: EastArray = EastArray(FileEntryType, [])
        async for entry in sftp.scandir(remote_path):
            entries.push_last(
                EastStruct(
                    {
                        "name": entry.filename,
                        "path": f"{remote_path}/{entry.filename}",
                        "size": entry.attrs.size or 0,
                        "isDirectory": entry.attrs.type == asyncssh.FILEXFER_TYPE_DIRECTORY,
                        "modifiedTime": str(entry.attrs.mtime or ""),
                    }
                )
            )

        return entries
    except Exception as e:
        raise Exception(f"SFTP list failed: {e}") from e


@platform_function(
    name="sftp_delete",
    inputs=[ConnectionHandleType, StringType],
    output=NullType,
)
async def sftp_delete(handle: str, remote_path: str) -> None:
    """Delete a file on an SFTP server.

    Args:
        handle: ``ConnectionHandleType`` (``String``) - session handle from
            :func:`sftp_connect`.
        remote_path: ``String`` - path of the file to delete.

    Returns:
        ``Null`` on success.

    Raises:
        Exception: invalid handle, or deletion failure.
    """
    try:
        if handle not in _connections:
            raise Exception(f"Invalid connection handle: {handle}")

        _, sftp = _connections[handle]
        await sftp.remove(remote_path)
    except Exception as e:
        raise Exception(f"SFTP delete failed: {e}") from e


@platform_function(
    name="sftp_close",
    inputs=[ConnectionHandleType],
    output=NullType,
)
async def sftp_close(handle: str) -> None:
    """Close a single SFTP session gracefully.

    Exits the SFTP subsystem then closes the underlying SSH connection.

    Args:
        handle: ``ConnectionHandleType`` (``String``) - session handle from
            :func:`sftp_connect`.

    Returns:
        ``Null`` on success.

    Raises:
        Exception: invalid handle, or close failure.
    """
    try:
        if handle not in _connections:
            raise Exception(f"Invalid connection handle: {handle}")

        conn, sftp = _connections[handle]
        sftp.exit()
        conn.close()
        del _connections[handle]
    except Exception as e:
        raise Exception(f"SFTP close failed: {e}") from e


@platform_function(
    name="sftp_close_all",
    inputs=[],
    output=NullType,
)
async def sftp_close_all() -> None:
    """Close all open SFTP sessions.

    Exits each SFTP subsystem and closes its SSH connection.  Errors on
    individual sessions are suppressed.

    Returns:
        ``Null`` on success.
    """
    for conn, sftp in _connections.values():
        try:
            sftp.exit()
            conn.close()
        except Exception:
            pass
    _connections.clear()


# Collected from the @platform_function decorations above.
sftp_impl = platform_functions(__name__)

__all__ = [
    "sftp_impl",
    "sftp_connect",
    "sftp_put",
    "sftp_get",
    "sftp_list",
    "sftp_delete",
    "sftp_close",
    "sftp_close_all",
]
