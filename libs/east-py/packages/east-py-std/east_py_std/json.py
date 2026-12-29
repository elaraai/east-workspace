#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""Reading JSON documents that do not fit in memory.

The ingest half of the contract boundary: ``json_schema_for(T)`` publishes what
a producer must send, and these read it back under exactly that contract. One
element is in flight at a time, whatever the document's size, so the natural
home is an ``e3.streamTask`` producer that emits as it reads.
"""

import uuid
from collections.abc import Callable
from typing import Any

from east.runtime.platform import (
    generic_platform_function,
    platform_function,
    platform_functions,
)

# The reader and schema emitter are east-c's, reached through east-py's Cython
# bridge — the same arrangement every other codec here uses. east-py-std stays
# pure python and holds only the handle table.
from east.serialization.json_reader import JsonReader
from east.serialization.json_schema import json_schema_text
from east.types.types import BooleanType, EastType, NullType, StringType

# Open readers, keyed by the opaque handle an East program carries.
_readers: dict[str, JsonReader] = {}


def _hold(reader: JsonReader) -> str:
    handle = str(uuid.uuid4())
    _readers[handle] = reader
    return handle


def _get(handle: str, fn: str) -> JsonReader:
    reader = _readers.get(handle)
    if reader is None:
        raise RuntimeError(f"{fn}: no open JSON reader for this handle")
    return reader


def _read_one(reader: JsonReader, typ: EastType, pointer: str) -> Any:
    """Read the one value a reader was opened in front of, and close the reader.

    A whole document (``""``) holds nothing after its value; past a value
    inside one, nothing is examined.
    """
    try:
        value = reader.read_value(typ)
        if pointer == "":
            reader.expect_end()
        return value
    finally:
        reader.close()


@platform_function(name="json_open", inputs=[StringType, StringType], output=StringType)
def json_open(path: str, pointer: str) -> str:
    """Open a JSON file and position a reader on the container to iterate.

    Opened at ``""``, the container is the whole document, and
    :func:`json_more` refuses anything but white space after it; opened at a
    pointer, what follows the container is not examined.

    Args:
        path: ``String`` (``str``) - the file to read.
        pointer: ``String`` (``str``) - RFC 6901 pointer to the container,
            ``""`` for the whole document.

    Returns:
        ``String`` (``str``) - an opaque handle.

    Raises:
        RuntimeError: If the file cannot be opened, the pointer does not
            resolve, or the node it names is not an array or object.
    """
    try:
        return _hold(JsonReader.open_file(path, pointer))
    except OSError as err:
        raise RuntimeError(f"json_open: {err}") from err
    except Exception as err:
        raise RuntimeError(f"json_open: {err}") from err


@platform_function(name="json_open_text", inputs=[StringType, StringType], output=StringType)
def json_open_text(text: str, pointer: str) -> str:
    """Open an in-memory JSON payload, as :func:`json_open` opens a file.

    What follows the container is refused at ``""``, and not examined at a
    pointer.

    Args:
        text: ``String`` (``str``) - the document.
        pointer: ``String`` (``str``) - RFC 6901 pointer to the container.

    Returns:
        ``String`` (``str``) - an opaque handle.

    Raises:
        RuntimeError: If the pointer does not resolve, or the node it names is
            not an array or object.
    """
    try:
        return _hold(JsonReader.open_text(text, pointer))
    except Exception as err:
        raise RuntimeError(f"json_open_text: {err}") from err


@platform_function(name="json_more", inputs=[StringType], output=BooleanType)
def json_more(handle: str) -> bool:
    """Whether the container being iterated has another element.

    A predicate, not an advance: :func:`json_next` moves the cursor, so the two
    need not alternate and asking twice is harmless.

    False says that the container is done, and at ``""`` that the document has
    ended with it. Of a container at a pointer, what follows is not examined.

    Args:
        handle: ``String`` (``str``) - a handle from :func:`json_open`.

    Returns:
        ``Boolean`` (``bool``) - ``True`` while elements remain.

    Raises:
        RuntimeError: If the handle is not open, the document is malformed, or
            the reader was opened at ``""`` and something other than white space
            follows the container, naming it and the byte it starts at.
    """
    try:
        return _get(handle, "json_more").more()
    except RuntimeError:
        raise
    except Exception as err:
        raise RuntimeError(f"json_more: {err}") from err


@generic_platform_function(
    type_parameters=["T"], name="json_next", inputs=[StringType], output="T"
)
def json_next(_platform_list: Any, T: EastType) -> Callable[[str], Any]:  # noqa: N803
    """Read the next element of the container as ``T``.

    Strict: it accepts exactly what ``json_schema_for(T)`` describes. An
    integer must be a quoted decimal in i64 range — not ``"0x10"``, not
    ``" 7 "``, not ``"007"``; a timestamp is any RFC 3339 date-time
    (``format: "date-time"``) — ``Z`` or an offset, any number of fractional
    digits — read as UTC, truncated to milliseconds, in years 0001–9999; a
    blob's hex must be lowercase.

    When the container is a JSON object, ``T`` must be a ``Struct`` of exactly
    ``key`` and ``value``, in either order, and each member arrives as one of
    those — which is what a ``Dict`` output needs. An error inside an element
    is located by its index in an array and by its member name in an object,
    and reads word for word as it does on east-node and east-c.

    Args:
        _platform_list: The platform list being registered (unused).
        T: ``EastType`` - the element type.

    Returns:
        ``read(handle)`` - takes ``String`` (``str``) and returns the decoded
        element of type ``T``.

    Raises:
        RuntimeError: From ``read(handle)`` when the element does not satisfy
            ``T``, naming the RFC 6901 pointer of the offending node.
    """

    def read(handle: str) -> Any:
        try:
            return _get(handle, "json_next").next(T)
        except RuntimeError:
            raise
        except Exception as err:
            raise RuntimeError(f"json_next: {err}") from err

    return read


@generic_platform_function(
    type_parameters=["T"], name="json_value", inputs=[StringType, StringType], output="T"
)
def json_value(_platform_list: Any, T: EastType) -> Callable[[str, str], Any]:  # noqa: N803
    """Read one whole value from a file, without iterating.

    For the small parts of a document whose large parts are streamed — an
    envelope's metadata beside a ten-million-row array. Everything outside the
    pointer is skipped rather than constructed.

    Args:
        _platform_list: The platform list being registered (unused).
        T: ``EastType`` - the value's type.

    Returns:
        ``read(path, pointer)`` - takes two ``String`` (``str``) values and
        returns the decoded value of type ``T``.

    Raises:
        RuntimeError: From ``read(path, pointer)`` when the file cannot be
            read, the pointer does not resolve, the value does not satisfy
            ``T``, or the pointer is ``""`` and something other than white
            space follows the value.
    """

    def read(path: str, pointer: str) -> Any:
        try:
            reader = JsonReader.open_value_file(path, pointer)
        except Exception as err:
            raise RuntimeError(f"json_value: {err}") from err
        try:
            return _read_one(reader, T, pointer)
        except Exception as err:
            raise RuntimeError(f"json_value: {err}") from err

    return read


@generic_platform_function(
    type_parameters=["T"], name="json_value_text", inputs=[StringType, StringType], output="T"
)
def json_value_text(_platform_list: Any, T: EastType) -> Callable[[str, str], Any]:  # noqa: N803
    """Read one whole value from an in-memory JSON string, without iterating.

    Args:
        _platform_list: The platform list being registered (unused).
        T: ``EastType`` - the value's type.

    Returns:
        ``read(text, pointer)`` - takes two ``String`` (``str``) values and
        returns the decoded value of type ``T``.

    Raises:
        RuntimeError: From ``read(text, pointer)`` when the pointer does not
            resolve, the value does not satisfy ``T``, or the pointer is
            ``""`` and something other than white space follows the value.
    """

    def read(text: str, pointer: str) -> Any:
        try:
            reader = JsonReader.open_value_text(text, pointer)
        except Exception as err:
            raise RuntimeError(f"json_value_text: {err}") from err
        try:
            return _read_one(reader, T, pointer)
        except Exception as err:
            raise RuntimeError(f"json_value_text: {err}") from err

    return read


@generic_platform_function(
    type_parameters=["T"], name="json_schema", inputs=[StringType], output=StringType
)
def json_schema(_platform_list: Any, T: EastType) -> Callable[[str], str]:  # noqa: N803
    """Emit the canonical East JSON Schema for ``T`` as a compact JSON string.

    Args:
        _platform_list: The platform list being registered (unused).
        T: ``EastType`` - the type to describe.

    Returns:
        ``emit(draft)`` - takes a draft name (``"2020-12"``, ``"draft-07"``,
        or ``"openapi-3.0"``) and returns the compact JSON Schema string.

    Raises:
        RuntimeError: From ``emit(draft)`` when ``draft`` is unsupported or
            ``T`` has no JSON form.
    """

    def emit(draft: str) -> str:
        try:
            return json_schema_text(T, draft=draft)
        except Exception as err:
            raise RuntimeError(f"json_schema: {err}") from err

    return emit


@platform_function(name="json_close", inputs=[StringType], output=NullType)
def json_close(handle: str) -> None:
    """Close a reader and release the file it holds.

    Handles are held until closed, as a database connection is.

    Args:
        handle: ``String`` (``str``) - a handle from :func:`json_open`.

    Returns:
        ``Null`` (``None``).

    Raises:
        RuntimeError: If the handle is not open.
    """
    reader = _readers.get(handle)
    if reader is None:
        raise RuntimeError("json_close: no open JSON reader for this handle")
    del _readers[handle]
    reader.close()


# Collected from the @platform_function / @generic_platform_function decorations above.
json_impl = platform_functions(__name__)


__all__ = [
    "json_close",
    "json_impl",
    "json_more",
    "json_next",
    "json_open",
    "json_open_text",
    "json_schema",
    "json_value",
    "json_value_text",
]
