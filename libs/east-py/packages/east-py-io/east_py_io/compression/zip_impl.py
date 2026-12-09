#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""ZIP archive platform functions for East.

The ``*_impl`` functions are plain Python callables taking and returning East
values - import them directly from a project's own ``@platform_function`` to
reuse the implementations without an IR round-trip. The East type definitions
are re-exported from ``east_py_io.compression``.

They store, refuse and word what east-node-io's ``Compression.Zip`` does: an
entry's name is stored as a relative path, and an archive is refused whole
when an entry's name is outside it, an entry is encrypted, or an entry's
bytes do not match their CRC-32.
"""

import io
import re
import time
import zipfile

from east.runtime.platform import platform_function, platform_functions
from east.types.types import BlobType, StringType
from east.types.values import EastArray, EastBlob, EastDict, EastStruct

from .types import ZipEntriesType, ZipExtractedType, ZipOptionsType

# Unix permissions a file entry is stored with: a regular file, rw-r--r--
_FILE_ATTRS = 0o100644 << 16

# Unix permissions a directory entry is stored with, and the MS-DOS
# directory flag
_DIRECTORY_ATTRS = (0o040755 << 16) | 0x10

# The operating system the entries' attributes are given for: Unix
_UNIX = 3

# A name that starts with a drive letter, as C: does
_DRIVE = re.compile(r"[A-Za-z]:")

# The separators an entry's name is split at
_SEPARATORS = re.compile(r"[\\/]")


class _RefusalError(Exception):
    """An archive or entry refused, worded as it is raised, with no prefix."""


def _is_directory_name(name: str) -> bool:
    """Whether an entry's name names a directory: it ends with ``/`` or ``\\``."""
    return name.endswith("/") or name.endswith("\\")


def _entry_name(name: str) -> str:
    """The name an entry given ``name`` is stored under.

    A relative path: ``\\`` read as ``/``, ``.`` and ``..`` steps resolved
    (none climbs above the archive's root), a leading ``/`` dropped and a
    trailing one kept; a name with no step left is ``./``.
    """
    path = "/" + name.replace("\\", "/")
    parts: list[str] = []
    for part in path.split("/"):
        if part == "..":
            if parts:
                parts.pop()
        elif part not in ("", "."):
            parts.append(part)
    if not parts:
        return "./"
    return "/".join(parts) + ("/" if path.endswith("/") else "")


def _refuse_outside(name: str) -> None:
    """Refuse an entry whose name lands outside the directory the archive is
    extracted into: an absolute name (``/x``, ``\\x``, ``C:x``), or one whose
    ``..`` steps climb above the archive's root (``../x``, ``a/../../x``).

    Raises:
        _RefusalError: the name is absolute or climbs out with ``..``.
    """
    absolute = name.startswith("/") or name.startswith("\\") or _DRIVE.match(name) is not None
    depth = 0
    climbs = False
    for part in _SEPARATORS.split(name):
        if part == "..":
            depth -= 1
            if depth < 0:
                climbs = True
                break
        elif part not in ("", "."):
            depth += 1
    if absolute or climbs:
        why = "is absolute" if absolute else "climbs out with .."
        raise _RefusalError(f'ZIP entry "{name}" is outside the archive: its name {why}')


@platform_function(
    name="zip_compress",
    inputs=[ZipEntriesType, ZipOptionsType],
    output=BlobType,
)
def zip_compress(
    entries: EastArray,
    options: EastStruct,
) -> EastBlob:
    """Compress an array of named files into a ZIP archive.

    Each name is stored as a relative path: ``\\`` read as ``/``, ``.`` and
    ``..`` steps resolved, a leading ``/`` dropped; a later entry of the same
    name replaces an earlier one, at the earlier one's place. Entries are
    stored in the order of their names compared without case, files as
    ``rw-r--r--`` and directories (names ending in ``/``) as ``rwxr-xr-x``,
    for Unix.

    Args:
        entries: ``Array<ZipEntryType>`` (``EastArray``) - each element
            is an ``EastStruct`` with fields:

            - ``name`` (``String``): path/filename stored inside the
              archive; must not be empty.
            - ``data`` (``Blob``): uncompressed file content.

        options: ``ZipOptionsType`` (``EastStruct``) with fields:

            - ``level`` (``Option<Integer>``): compression level 0-9;
              0 = store only (``ZIP_STORED``), 1-9 = deflate with the
              given level (default 6).

    Returns:
        ``Blob`` (``EastBlob``) - the ZIP archive bytes.

    Raises:
        Exception: ``level`` is outside 0-9 (``Invalid compression level:
            <level>. Must be 0-9.``), an entry has an empty ``name``
            (``File name cannot be empty``), or the archive cannot be
            written (``ZIP compression failed: ...``).
    """
    try:
        level_opt = options["level"]
        level = int(level_opt.value) if level_opt.type == "some" else 6

        if level < 0 or level > 9:
            raise _RefusalError(f"Invalid compression level: {level}. Must be 0-9.")

        # Each stored name once, at its first place, with its last data
        files: dict[str, bytes] = {}
        for entry in entries:
            name = entry["name"]
            if not name:
                raise _RefusalError("File name cannot be empty")
            files[_entry_name(name)] = bytes(entry["data"])

        output = io.BytesIO()
        compression = zipfile.ZIP_DEFLATED if level > 0 else zipfile.ZIP_STORED
        now = time.localtime(time.time())[:6]

        # The archive keeps its entries in the order of their names compared
        # without case, and names that compare equal in the order given; this
        # is the archive's own layout, not an order of East values.
        with zipfile.ZipFile(output, "w") as zf:
            for name in sorted(files, key=str.lower):
                info = zipfile.ZipInfo(name, date_time=now)
                info.create_system = _UNIX
                info.external_attr = _DIRECTORY_ATTRS if _is_directory_name(name) else _FILE_ATTRS
                zf.writestr(info, files[name], compress_type=compression, compresslevel=level)

        return EastBlob(output.getvalue())
    except _RefusalError:
        raise
    except Exception as e:
        raise Exception(f"ZIP compression failed: {e}") from e


@platform_function(
    name="zip_decompress",
    inputs=[BlobType],
    output=ZipExtractedType,
)
def zip_decompress(data: EastBlob) -> EastDict:
    """Extract all files from a ZIP archive.

    The entries are read in the order the archive's central directory lists
    them, each by the name stored for it, read as UTF-8. The whole archive is
    refused when an entry's name is outside it (absolute, ``/x``, ``\\x``,
    ``C:x``, or climbing above its root with ``..``, ``../x``, ``a/../../x``),
    when an entry is encrypted, or when an entry's bytes do not match their
    CRC-32. Of several entries of one name, the last is kept.

    Args:
        data: ``Blob`` (``EastBlob``) - the ZIP archive to extract.

    Returns:
        ``Dict<String, Blob>`` (``EastDict``) mapping each filename (as
        stored in the archive) to its uncompressed content. Directory
        entries (names ending in ``/`` or ``\\``) are omitted.

    Raises:
        Exception: ``ZIP entry "<name>" is outside the archive: its name is
            absolute`` (or ``climbs out with ..``), ``ZIP entry "<name>" is
            encrypted``, ``ZIP entry "<name>" is corrupted: its CRC-32 does
            not match``, or ``ZIP decompression failed: ...`` when ``data``
            is not a ZIP archive this reads (an entry compressed other than
            stored or deflated among them: ``unknown compression type
            <n>``).
    """
    try:
        # Each file's bytes, or None when they do not match their CRC-32,
        # which is refused once every entry's name has been checked
        files: dict[str, bytes | None] = {}

        with zipfile.ZipFile(io.BytesIO(bytes(data)), "r", metadata_encoding="utf-8") as zf:
            for info in zf.infolist():
                name = info.orig_filename
                _refuse_outside(name)
                if _is_directory_name(name):
                    continue
                if info.flag_bits & 0x1:
                    raise _RefusalError(f'ZIP entry "{name}" is encrypted')
                if info.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED):
                    raise Exception(f"unknown compression type {info.compress_type}")
                with zf.open(info) as entry:
                    try:
                        files[name] = entry.read()
                    except zipfile.BadZipFile:
                        # The one failure reading an entry to its end raises:
                        # its bytes do not match its CRC-32
                        files[name] = None

        result: EastDict = EastDict(StringType, BlobType)
        for name, content in files.items():
            if content is None:
                raise _RefusalError(f'ZIP entry "{name}" is corrupted: its CRC-32 does not match')
            result[name] = EastBlob(content)
        return result
    except _RefusalError:
        raise
    except Exception as e:
        raise Exception(f"ZIP decompression failed: {e}") from e


# Collected from the @platform_function decorations above.
zip_impl = platform_functions(__name__)

__all__ = [
    "zip_impl",
    "zip_compress",
    "zip_decompress",
]
