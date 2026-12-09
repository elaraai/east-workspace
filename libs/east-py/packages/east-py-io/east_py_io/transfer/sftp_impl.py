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
import re
import uuid
from typing import Any

from east.runtime.platform import platform_function, platform_functions

_HAS_SFTP_SUPPORT = importlib.util.find_spec("asyncssh") is not None

# A host key fingerprint as ``ssh-keygen -l`` prints it
_FINGERPRINT = re.compile(r"SHA256:[A-Za-z0-9+/]{43}")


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
    to password authentication otherwise.  The server's host key is checked
    first: with ``hostKey`` ``some(fingerprint)`` it must have that
    fingerprint (OpenSSH's ``SHA256:<base64>``); with ``none`` asyncssh's
    default check applies - the key must be in the user's known hosts
    (``~/.ssh/known_hosts``).  A key that is not is refused with an error
    naming the fingerprint the server presented.

    Args:
        config: ``SftpConfigType`` (``EastStruct``) with fields:

            - ``host`` (``String``): server hostname or IP.
            - ``port`` (``Integer``): server port (typically 22).
            - ``username`` (``String``): login username.
            - ``password`` (``Option<String>``): password; used when
              ``privateKey`` is absent.
            - ``privateKey`` (``Option<String>``): PEM-encoded private key;
              preferred over password when both are present.
            - ``hostKey`` (``Option<String>``): the server's host key
              fingerprint, as ``ssh-keygen -lf`` prints it; ``none`` checks
              the key against the user's known hosts.

    Returns:
        ``ConnectionHandleType`` (``String``) - opaque UUID identifying the
        live session; pass to all subsequent ``sftp_*`` calls.

    Raises:
        NotImplementedError: the ``sftp`` extra (asyncssh) is not installed.
        Exception: ``hostKey`` is not a ``SHA256:`` fingerprint, the server's
            host key is not the one ``hostKey`` names or the known hosts
            list, or connection or authentication failure.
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

        # The fingerprints of the host keys the server presented that were
        # not already trusted, which asyncssh asks the client about
        presented: list[str] = []

        class HostKeyCheck(asyncssh.SSHClient):
            def validate_host_public_key(
                self, _host: str, _addr: str, _port: int, key: Any
            ) -> bool:
                fingerprint = key.get_fingerprint("sha256")
                presented.append(fingerprint)
                return expected is not None and bool(fingerprint == expected)

        options: dict[str, Any] = {"client_factory": HostKeyCheck}
        if expected is not None:
            # No key is trusted beforehand: the one the server presents is
            # compared with hostKey alone, not with the known hosts
            options["known_hosts"] = lambda _host, _addr, _port: ([], [], [])
        if private_key:
            options["client_keys"] = [private_key]
        else:
            options["password"] = password

        try:
            conn = await asyncssh.connect(host, port=port, username=username, **options)
        except asyncssh.HostKeyNotVerifiable as e:
            if not presented:
                raise
            if expected is not None:
                raise Exception(
                    f"{host}:{port} presented host key {presented[-1]}, not the hostKey {expected}"
                ) from e
            raise Exception(
                f"{host}:{port} presented host key {presented[-1]}, which the known_hosts file "
                "does not list for it; to connect, list it there or set hostKey to the server's "
                "host key fingerprint (SHA256:<base64>, as ssh-keygen -lf prints it for the "
                "server's public host key)"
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
