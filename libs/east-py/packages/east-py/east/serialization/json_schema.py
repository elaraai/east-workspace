#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""JSON Schema for East types — backed by east-c's ``east_json_schema_for``.

Like ``JsonReader`` and the binary/CSV codecs, schema emission runs in east-c
via the ``_json_reader_eastc`` Cython bridge so C and Python share one
implementation and agree byte for byte with TypeScript's ``jsonSchemaFor``.
"""

import json
from collections.abc import Mapping
from typing import Any, Literal

from east.serialization._json_reader_eastc import (  # type: ignore[import-untyped]
    json_integer_pattern as _c_json_integer_pattern,
)
from east.serialization._json_reader_eastc import (
    json_schema_text as _c_json_schema_text,
)
from east.types.types import (
    EastType,
    is_null_type,
    is_option_type,
    is_recursive_type,
)

# The releases a contract can be published in. A consumer's validator pins one,
# so the document has to be emitted in the one they can actually read; this
# selects the SPELLING of the schema, never the encoding it describes.
JsonSchemaDraft = Literal["2020-12", "draft-07", "openapi-3.0"]

JsonSchema = dict[str, Any]

# `0x` and an even count of lowercase hex.
_BLOB_PATTERN = "^0x(?:[0-9a-f]{2})*$"

# The non-finite floats JSON cannot hold, as the encoder spells them. Sorted for
# determinism.
_FLOAT_SPECIALS = ["-0.0", "-Infinity", "Infinity", "NaN"]


class _EastJsonPatterns:
    """The exact lexical forms East JSON's scalar encodings take.

    Published so a reader can enforce precisely what :func:`json_schema_for`
    describes -- the contract and the check are then one definition, not two
    that have to be kept in step by hand. A ``DateTime`` has no pattern here:
    its schema is ``format: "date-time"``, the RFC 3339 date-time, whose
    calendar and leap-second rules no regex carries, and every decoder reads
    exactly that.
    """

    @property
    def integer(self) -> str:
        """Decimal i64, no leading zeros, no sign on zero."""
        return str(_c_json_integer_pattern())

    @property
    def blob(self) -> str:
        """``0x`` followed by an even count of lowercase hex digits."""
        return _BLOB_PATTERN

    @property
    def float_specials(self) -> list[str]:
        """The non-finite floats, as strings, in the order the schema lists them."""
        return list(_FLOAT_SPECIALS)


EAST_JSON_PATTERNS = _EastJsonPatterns()


def _is_json_option_type(typ: EastType) -> bool:
    """The exact Option shape -- ``Variant{none: Null, some: T}`` -- as East JSON checks it."""
    return is_option_type(typ) and is_null_type(typ.value[0]["type"])


def _flat_option_payload(
    typ: EastType, scope: Mapping[int, EastType] | None = None
) -> EastType | None:
    """The payload type of an Option that East JSON encodes flat, or ``None``."""
    if not _is_json_option_type(typ):
        return None
    payload = typ.value[1]["type"]
    inner = payload
    entered: set[int] = set()
    while is_recursive_type(inner):
        rec = inner.value
        rec_id = rec.value["id"] if rec.type == "wrapper" else rec.value
        if rec_id in entered:
            break
        entered.add(rec_id)
        if rec.type == "wrapper":
            inner = rec.value["inner"]
        else:
            resolved = scope.get(rec_id) if scope is not None else None
            if resolved is None:
                raise ValueError(f"json_schema_for: unresolved recursive reference {rec_id}")
            inner = resolved
    if is_null_type(inner) or _is_json_option_type(inner):
        return None
    return payload


def json_schema_text(typ: EastType, draft: str = "2020-12") -> str:
    """Emit the compact East JSON Schema string for ``typ`` via east-c.

    Args:
        typ: ``EastType`` - the type to describe.
        draft: Schema release (``"2020-12"``, ``"draft-07"``, or
            ``"openapi-3.0"``; ``""`` defaults to ``"2020-12"``).

    Returns:
        ``str`` - compact deterministic JSON Schema text, byte-identical across
        TypeScript, C, and Python.

    Raises:
        TypeError: If ``typ`` has no JSON form (``Never``, ``Function``, or
            ``AsyncFunction``).
        ValueError: If ``draft`` is not a supported release.
    """
    return str(_c_json_schema_text(typ, draft))


def json_schema_for(typ: EastType, draft: JsonSchemaDraft = "2020-12") -> JsonSchema:
    """Emit a JSON Schema describing the East-JSON encoding of an East type.

    Args:
        typ: ``EastType`` - the type to describe.
        draft: Which release to emit. Defaults to ``"2020-12"``.

    Returns:
        ``dict`` - a JSON Schema document.

    Raises:
        TypeError: If the type has no JSON form -- ``Never``, ``Function`` or
            ``AsyncFunction`` -- naming the offending type.
        ValueError: If ``draft`` is not a supported release.
    """
    doc: JsonSchema = json.loads(json_schema_text(typ, draft=draft))
    return doc


__all__ = [
    "EAST_JSON_PATTERNS",
    "JsonSchema",
    "JsonSchemaDraft",
    "json_schema_for",
    "json_schema_text",
]
