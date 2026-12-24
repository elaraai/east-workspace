#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""Path manipulation platform functions for East.

What Node's ``path.posix`` gives, on every platform, as the Node platform
(east-node-std's path.ts) does. ``path_resolve`` alone is the host's: it starts
from the working directory.
"""

import os

from east.runtime.platform import platform_function, platform_functions
from east.types.types import ArrayType, StringType
from east.types.values import EastArray


def _normalize(path: str) -> str:
    """``path`` without empty and ``.`` segments, each ``..`` taking the
    segment before it with it: one with none to take is dropped from an
    absolute path and kept in a relative one. A slash at the end stays, and a
    path of nothing is ``.``."""
    absolute = path.startswith("/")
    kept: list[str] = []
    for part in path.split("/"):
        if part in ("", "."):
            continue
        if part != "..":
            kept.append(part)
        elif kept and kept[-1] != "..":
            kept.pop()
        elif not absolute:
            kept.append(part)
    plain = ("/" if absolute else "") + "/".join(kept)
    if not plain:
        plain = "."
    return plain + "/" if path.endswith("/") and not plain.endswith("/") else plain


def _last_segment(path: str) -> tuple[int, int]:
    """Where the path's last segment starts and ends, the slashes after it left
    out; both 0 when it has none."""
    end = len(path.rstrip("/"))
    return path.rfind("/", 0, end) + 1, end


@platform_function(name="path_join", inputs=[ArrayType(StringType)], output=StringType)
def path_join(segments: EastArray) -> str:
    """Join path segments into a single path using forward slashes.

    Args:
        segments: ``Array<String>`` (``EastArray``) - path segments to join.
            Returns ``"."`` when the array is empty.

    Returns:
        ``String`` (``str``) - joined path using ``/`` separators on every
        platform, its ``.``, ``..`` and empty segments resolved.
    """
    return _normalize("/".join(segment for segment in segments if segment))


@platform_function(name="path_resolve", inputs=[StringType], output=StringType)
def path_resolve(path: str) -> str:
    """Resolve a path to an absolute path relative to the current working directory.

    Args:
        path: ``String`` (``str``) - relative or absolute path to resolve.

    Returns:
        ``String`` (``str``) - absolute path with ``.`` and ``..`` resolved and
        no separator at its end. Symbolic links are not followed.
    """
    if os.name == "nt":
        return os.path.abspath(path)
    whole = path if path.startswith("/") else f"{os.getcwd()}/{path}"
    return _normalize(whole).rstrip("/") or "/"


@platform_function(name="path_dirname", inputs=[StringType], output=StringType)
def path_dirname(path: str) -> str:
    """Extract the directory portion of a path.

    Args:
        path: ``String`` (``str``) - path to extract the directory from.

    Returns:
        ``String`` (``str``) - all path components before the final one, or
        ``"."`` if the path has no directory component.
    """
    start, end = _last_segment(path)
    rooted = path.startswith("/")
    if end == 0 or start == 0:
        return "/" if rooted else "."
    # Before the slash the last segment follows: the root's when there is
    # nothing else, and "//" of a path that starts with two.
    if start == 1:
        return "/"
    return "//" if rooted and start == 2 else path[: start - 1]


@platform_function(name="path_basename", inputs=[StringType], output=StringType)
def path_basename(path: str) -> str:
    """Extract the final component (file name) from a path.

    Args:
        path: ``String`` (``str``) - path to extract the file name from.

    Returns:
        ``String`` (``str``) - final path component including the extension,
        separators after it left out, or an empty string if there is none.
    """
    start, end = _last_segment(path)
    return path[start:end]


@platform_function(name="path_extname", inputs=[StringType], output=StringType)
def path_extname(path: str) -> str:
    """Extract the file extension from a path.

    Args:
        path: ``String`` (``str``) - path to extract the extension from.

    Returns:
        ``String`` (``str``) - file extension including the leading dot
        (e.g., ``".txt"``), or an empty string when the path has no
        extension.
    """
    start, end = _last_segment(path)
    name = path[start:end]
    dot = name.rfind(".")
    # No dot, a hidden file's own, or ".." whole.
    return "" if dot <= 0 or name == ".." else name[dot:]


# Collected from the @platform_function decorations above.
path_impl = platform_functions(__name__)


__all__ = [
    "path_impl",
    "path_join",
    "path_resolve",
    "path_dirname",
    "path_basename",
    "path_extname",
]
