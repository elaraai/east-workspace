#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""Incremental JSON Schema prefix constraint and strict East ``JsonReader`` decoder.

Drives ``llm_generate_typed<T>`` and ``llm_generate_batch_typed<T>`` on the
Python runtime directly from ``east.serialization.json_schema.json_schema_for(T)``
and decodes the completed JSON strictly via ``JsonReader.open_value_text``.
"""

from __future__ import annotations

import itertools
import json
import math
import re
from collections import deque
from enum import IntEnum
from typing import Any

from east.serialization.json_reader import JsonReader, JsonReadError
from east.serialization.json_schema import EAST_JSON_PATTERNS, json_schema_for
from east.types.types import BlobType, DateTimeType, EastType, IntegerType, StringType


class ParseState(IntEnum):
    INVALID = 0
    PREFIX = 1
    COMPLETE = 2


_HEX_CHARS = set("0123456789abcdefABCDEF")
_LOWER_HEX_CHARS = set("0123456789abcdef")
_ASCII_DIGITS = set("0123456789")
_WS = set(" \t\r\n")
_ESCAPES = set('"\\/bfnrtu')
_DAYS_IN_MONTH = (0, 31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31)
# How deep a document may nest, well inside python's own recursion limit
_MAX_DEPTH = 400


def _is_leap_year(year: int) -> bool:
    return (year % 4 == 0 and year % 100 != 0) or (year % 400 == 0)


def _valid_east_scalar_json(raw_slice: str, scalar_type: EastType) -> bool:
    """Validate a completed JSON scalar token strictly with East's ``JsonReader``."""
    try:
        reader = JsonReader.open_value_text(raw_slice, "")
        try:
            reader.read_value(scalar_type)
            return True
        finally:
            reader.close()
    except Exception:
        return False


def _literal(value: Any) -> str:
    """The one JSON text the validator takes for a constant, a member of an enum or a field's name."""
    return json.dumps(value, separators=(",", ":"), ensure_ascii=False)


def _canonical(text: str) -> str:
    """A JSON value's text with its keys in order and one spelling to a number, to tell two apart by."""
    return json.dumps(
        json.loads(text, parse_int=float), sort_keys=True, separators=(",", ":"), ensure_ascii=False
    )


def _may_go_on(s: str, end: int) -> bool:
    """Whether a value that is whole at ``end`` is a number the text stops in, which more digits may follow."""
    return end >= len(s) and s[end - 1] in _ASCII_DIGITS


def _skip_ws(s: str, i: int) -> int:
    n = len(s)
    start = i
    while i < n and s[i] in _WS:
        i += 1
    # Bound consecutive inter-token whitespace to 1 char (prevents infinite \n\n... loops,
    # matching llama.cpp's bounded-whitespace JSON grammar rule).
    if i - start > 1:
        return -1
    return i


def _is_valid_incomplete_utf8_tail(tail: bytes) -> bool:
    """Return True iff ``tail`` (1..3 bytes) is a valid strict RFC 3629 UTF-8 character prefix."""
    n = len(tail)
    if n < 1 or n > 3:
        return False
    b0 = tail[0]
    if 0xC2 <= b0 <= 0xDF:
        return n == 1
    if 0xE0 <= b0 <= 0xEF:
        if n == 1:
            return True
        if n == 2:
            b1 = tail[1]
            if b0 == 0xE0:
                return 0xA0 <= b1 <= 0xBF
            if b0 == 0xED:
                return 0x80 <= b1 <= 0x9F
            return 0x80 <= b1 <= 0xBF
        return False
    if 0xF0 <= b0 <= 0xF4:
        if n == 1:
            return True
        b1 = tail[1]
        if b0 == 0xF0:
            if not (0x90 <= b1 <= 0xBF):
                return False
        elif b0 == 0xF4:
            if not (0x80 <= b1 <= 0x8F):
                return False
        elif not (0x80 <= b1 <= 0xBF):
            return False
        if n == 2:
            return True
        return 0x80 <= tail[2] <= 0xBF
    return False


def _split_utf8_prefix(data: bytes) -> tuple[str, bytes] | None:
    """Split ``data`` into ``(valid_utf8_str, incomplete_trailing_bytes)``, or ``None`` if invalid."""
    try:
        return data.decode("utf-8"), b""
    except UnicodeDecodeError as err:
        if err.end == len(data):
            tail = data[err.start :]
            if _is_valid_incomplete_utf8_tail(tail):
                return data[: err.start].decode("utf-8"), tail
        return None


def _match_literal(
    s: str, i: int, lit: str, *, utf8_tail: bytes = b""
) -> tuple[ParseState, int]:
    rem = s[i:]
    if len(rem) < len(lit):
        if utf8_tail:
            cand = rem.encode("utf-8") + utf8_tail
            return (
                (ParseState.PREFIX, len(s))
                if lit.encode("utf-8").startswith(cand)
                else (ParseState.INVALID, i)
            )
        return (ParseState.PREFIX, len(s)) if lit.startswith(rem) else (ParseState.INVALID, i)
    if s.startswith(lit, i):
        return ParseState.COMPLETE, i + len(lit)
    return ParseState.INVALID, i


def _parse_json_string(
    s: str, i: int, *, utf8_tail: bytes = b""
) -> tuple[ParseState, int, str]:
    """Parse a JSON string starting at ``i`` returning ``(state, end_idx, raw_slice)``."""
    n = len(s)
    if i >= n:
        return (ParseState.INVALID, i, "") if utf8_tail else (ParseState.PREFIX, i, "")
    if s[i] != '"':
        return ParseState.INVALID, i, ""
    j = i + 1
    while j < n:
        ch = s[j]
        if ch == '"':
            return ParseState.COMPLETE, j + 1, s[i : j + 1]
        if ord(ch) < 0x20:
            return ParseState.INVALID, j, ""
        if ch == "\\":
            j += 1
            if j >= n:
                return (
                    (ParseState.INVALID, j, "")
                    if utf8_tail
                    else (ParseState.PREFIX, j, s[i:j])
                )
            esc = s[j]
            if esc not in _ESCAPES:
                return ParseState.INVALID, j, ""
            if esc == "u":
                for _ in range(4):
                    j += 1
                    if j >= n:
                        return (
                            (ParseState.INVALID, j, "")
                            if utf8_tail
                            else (ParseState.PREFIX, j, s[i:j])
                        )
                    if s[j] not in _HEX_CHARS:
                        return ParseState.INVALID, j, ""
        j += 1
    return ParseState.PREFIX, n, s[i:n]


def _parse_json_number(
    s: str, i: int, *, integer_only: bool = False, utf8_tail: bytes = b""
) -> tuple[ParseState, int]:
    """Incremental JSON number recognizer (RFC 8259)."""
    n = len(s)
    if i >= n:
        return (ParseState.INVALID, i) if utf8_tail else (ParseState.PREFIX, i)
    j = i
    if s[j] == "-":
        j += 1
        if j >= n:
            return (ParseState.INVALID, j) if utf8_tail else (ParseState.PREFIX, j)
    if s[j] == "0":
        j += 1
    elif "1" <= s[j] <= "9":
        j += 1
        while j < n and "0" <= s[j] <= "9":
            j += 1
    else:
        return ParseState.INVALID, i

    if not integer_only and j < n and s[j] == ".":
        j += 1
        if j >= n:
            return (ParseState.INVALID, j) if utf8_tail else (ParseState.PREFIX, j)
        if not ("0" <= s[j] <= "9"):
            return ParseState.INVALID, i
        while j < n and "0" <= s[j] <= "9":
            j += 1

    if not integer_only and j < n and s[j] in ("e", "E"):
        j += 1
        if j >= n:
            return (ParseState.INVALID, j) if utf8_tail else (ParseState.PREFIX, j)
        if s[j] in ("+", "-"):
            j += 1
            if j >= n:
                return (ParseState.INVALID, j) if utf8_tail else (ParseState.PREFIX, j)
        if not ("0" <= s[j] <= "9"):
            return ParseState.INVALID, i
        while j < n and "0" <= s[j] <= "9":
            j += 1

    if j >= n and utf8_tail:
        return ParseState.INVALID, j
    return ParseState.COMPLETE, j


def _two_digits_ok(digits: str, low: int, high: int) -> bool:
    """Whether two digits, or the first of them, are or can become a number from ``low`` to ``high``."""
    if len(digits) == 1:
        return low // 10 <= int(digits) <= high // 10
    return low <= int(digits) <= high


def _datetime_prefix_ok(text: str) -> bool:
    """Whether a partial RFC 3339 date-time can be finished as one East reads.

    A completed one goes through ``JsonReader``. Second 60 is left out: East reads
    it at the end of a UTC day alone, which the offset still to come decides.
    """
    n = len(text)
    for idx in range(min(n, 19)):
        ch = text[idx]
        if idx in (4, 7):
            if ch != "-":
                return False
        elif idx == 10:
            if ch not in ("T", "t"):
                return False
        elif idx in (13, 16):
            if ch != ":":
                return False
        elif ch not in _ASCII_DIGITS:
            return False
    if text[:4] == "0000":  # East's first year is 1
        return False
    if n >= 6 and not _two_digits_ok(text[5:7], 1, 12):
        return False
    if n >= 9:
        year, month = int(text[0:4]), int(text[5:7])
        max_day = 28 if (month == 2 and not _is_leap_year(year)) else _DAYS_IN_MONTH[month]
        if not _two_digits_ok(text[8:10], 1, max_day):
            return False
    for at, high in ((11, 23), (14, 59), (17, 59)):
        if n > at and not _two_digits_ok(text[at : at + 2], 0, high):
            return False
    if n <= 19:
        return True

    pos = 19
    if text[pos] == ".":
        pos += 1
        frac_start = pos
        while pos < n and text[pos] in _ASCII_DIGITS:
            pos += 1
        if pos - frac_start > 3:  # East keeps milliseconds: more digits say nothing, without end
            return False
        if pos == n:
            return True
        if pos == frac_start:
            return False

    tz = text[pos:]
    if tz in ("Z", "z"):
        return True
    if tz[0] not in ("+", "-") or len(tz) > 6:
        return False
    for k, ch in enumerate(tz[1:], start=1):
        if ch != ":" if k == 3 else ch not in _ASCII_DIGITS:
            return False
    if len(tz) >= 2 and not _two_digits_ok(tz[1:3], 0, 23):
        return False
    if len(tz) >= 5 and not _two_digits_ok(tz[4:6], 0, 59):
        return False
    # An offset does not reach past East's first day, or its last: the least it can become, in minutes
    least = tz + "+00:00"[len(tz) :]
    offset, minute = (int(hm[0:2]) * 60 + int(hm[3:5]) for hm in (least[1:], text[11:16]))
    if tz[0] == "+":
        return text[:10] != "0001-01-01" or offset <= minute
    return text[:10] != "9999-12-31" or offset <= 24 * 60 - 1 - minute


class JsonSchemaPrefixValidator:
    """Prefix-validates partial JSON strings against an East JSON Schema.

    A prefix is accepted only where it can still be finished: a set takes no comma
    once it holds every value it can, nor an element that could only repeat one.
    """

    def __init__(self, schema: dict[str, Any]) -> None:
        self.root_schema = schema
        self.defs: dict[str, Any] = {}
        if isinstance(schema.get("$defs"), dict):
            self.defs.update(schema["$defs"])
        if isinstance(schema.get("definitions"), dict):
            self.defs.update(schema["definitions"])
        self._compiled_patterns: dict[str, re.Pattern[str]] = {}

    def _resolve(self, node: dict[str, Any]) -> dict[str, Any]:
        seen = 0
        cur = node
        while "$ref" in cur and seen < 16:
            ref = str(cur["$ref"])
            if ref.startswith("#/$defs/"):
                key = ref[len("#/$defs/") :]
            elif ref.startswith("#/definitions/"):
                key = ref[len("#/definitions/") :]
            elif ref == "#":
                cur = self.root_schema
                seen += 1
                continue
            else:
                break
            target = self.defs.get(key)
            if not isinstance(target, dict):
                break
            cur = target
            seen += 1
        return cur

    def _pattern_prefix_ok(self, text: str, pattern: str, *, east_type: str | None = None) -> bool:
        """Validate a partial string prefix against East ``Integer`` / ``Blob`` lexical rules."""
        if east_type == "Integer" or pattern == EAST_JSON_PATTERNS.integer:
            if text == "" or text == "-":
                return True
            if text.startswith("-0") or (text.startswith("0") and len(text) > 1):
                return False
            body = text[1:] if text.startswith("-") else text
            if not all(c in _ASCII_DIGITS for c in body) or len(body) > 19:
                return False
            if len(body) == 19:
                val = int(text)
                return -9223372036854775808 <= val <= 9223372036854775807
            return True
        if east_type == "Blob" or pattern == EAST_JSON_PATTERNS.blob:
            if text == "" or text == "0":
                return True
            if not text.startswith("0x"):
                return False
            return all(c in _LOWER_HEX_CHARS for c in text[2:])
        return True

    def _pattern_complete_ok(
        self, raw_slice: str, pattern: str, *, east_type: str | None = None
    ) -> bool:
        """Validate a completed JSON string scalar via ``JsonReader`` (or regex for custom schemas)."""
        if east_type == "Integer" or pattern == EAST_JSON_PATTERNS.integer:
            return _valid_east_scalar_json(raw_slice, IntegerType)
        if east_type == "Blob" or pattern == EAST_JSON_PATTERNS.blob:
            return _valid_east_scalar_json(raw_slice, BlobType)
        if not _valid_east_scalar_json(raw_slice, StringType):
            return False
        if not pattern:
            return True
        try:
            decoded = json.loads(raw_slice)
        except json.JSONDecodeError:
            return False
        comp = self._compiled_patterns.get(pattern)
        if comp is None:
            comp = re.compile(pattern)
            self._compiled_patterns[pattern] = comp
        return comp.search(str(decoded)) is not None

    def check(self, text: str) -> ParseState:
        """Return whether ``text`` is INVALID, a valid PREFIX, or a COMPLETE root value."""
        return self._check_with_tail(text, b"")

    def check_bytes(self, data: bytes) -> ParseState:
        """Prefix-validate raw UTF-8 bytes, permitting an incomplete trailing UTF-8 sequence
        inside an open JSON string so byte-fallback vocabularies can emit multi-byte characters.
        """
        if not data:
            return ParseState.PREFIX
        split = _split_utf8_prefix(data)
        if split is None:
            return ParseState.INVALID
        text, tail = split
        return self._check_with_tail(text, tail)

    def _check_with_tail(self, text: str, utf8_tail: bytes) -> ParseState:
        if not text and not utf8_tail:
            return ParseState.PREFIX
        st, pos = self._parse_node(self.root_schema, text, 0, 0, utf8_tail=utf8_tail)
        if st == ParseState.INVALID:
            return ParseState.INVALID
        if st == ParseState.PREFIX:
            return ParseState.PREFIX
        if utf8_tail:
            return ParseState.INVALID
        pos = _skip_ws(text, pos)
        if pos < 0:
            return ParseState.INVALID
        return ParseState.COMPLETE if pos == len(text) else ParseState.INVALID

    def _parse_node(
        self,
        raw_schema: dict[str, Any],
        s: str,
        i: int,
        depth: int,
        *,
        utf8_tail: bytes = b"",
    ) -> tuple[ParseState, int]:
        if depth > _MAX_DEPTH:
            return ParseState.INVALID, i
        schema = self._resolve(raw_schema)
        i = _skip_ws(s, i)
        if i < 0:
            return ParseState.INVALID, 0
        if i >= len(s):
            return (ParseState.INVALID, i) if utf8_tail else (ParseState.PREFIX, i)

        def _finish_union(
            best_complete: int | None, best_prefix: int | None
        ) -> tuple[ParseState, int]:
            if best_complete is not None:
                if best_prefix is not None and (
                    (best_complete < len(s) and best_prefix >= len(s))
                    or (utf8_tail and best_prefix >= len(s))
                ):
                    return ParseState.PREFIX, best_prefix
                return ParseState.COMPLETE, best_complete
            if best_prefix is not None:
                return ParseState.PREFIX, best_prefix
            return ParseState.INVALID, i

        # Union branches (`oneOf` / `anyOf`)
        branches = schema.get("oneOf") or schema.get("anyOf")
        if isinstance(branches, list) and branches:
            best_complete: int | None = None
            best_prefix: int | None = None
            for br in branches:
                if not isinstance(br, dict):
                    continue
                st, end = self._parse_node(br, s, i, depth + 1, utf8_tail=utf8_tail)
                if st == ParseState.COMPLETE and (best_complete is None or end > best_complete):
                    best_complete = end
                elif st == ParseState.PREFIX and (best_prefix is None or end > best_prefix):
                    best_prefix = end
            return _finish_union(best_complete, best_prefix)

        if "const" in schema:
            return _match_literal(s, i, _literal(schema["const"]), utf8_tail=utf8_tail)

        if "enum" in schema and isinstance(schema["enum"], list):
            best_complete = None
            best_prefix = None
            for val in schema["enum"]:
                st, end = _match_literal(s, i, _literal(val), utf8_tail=utf8_tail)
                if st == ParseState.COMPLETE and (best_complete is None or end > best_complete):
                    best_complete = end
                elif st == ParseState.PREFIX and (best_prefix is None or end > best_prefix):
                    best_prefix = end
            return _finish_union(best_complete, best_prefix)

        stype = schema.get("type")
        if isinstance(stype, list):
            best_complete = None
            best_prefix = None
            for t in stype:
                sub = dict(schema)
                sub["type"] = t
                st, end = self._parse_node(sub, s, i, depth + 1, utf8_tail=utf8_tail)
                if st == ParseState.COMPLETE and (best_complete is None or end > best_complete):
                    best_complete = end
                elif st == ParseState.PREFIX and (best_prefix is None or end > best_prefix):
                    best_prefix = end
            return _finish_union(best_complete, best_prefix)

        if stype == "null":
            return _match_literal(s, i, "null", utf8_tail=utf8_tail)
        if stype == "boolean":
            for lit in ("true", "false"):
                st, end = _match_literal(s, i, lit, utf8_tail=utf8_tail)
                if st != ParseState.INVALID:
                    return st, end
            return ParseState.INVALID, i
        if stype in ("number", "integer"):
            return _parse_json_number(s, i, integer_only=(stype == "integer"), utf8_tail=utf8_tail)
        if stype == "string":
            st, end, raw_slice = _parse_json_string(s, i, utf8_tail=utf8_tail)
            if st == ParseState.INVALID:
                return ParseState.INVALID, i
            pat = schema.get("pattern")
            fmt = schema.get("format")
            east_type_raw = schema.get("x-east-type")
            east_type = str(east_type_raw) if isinstance(east_type_raw, str) else None
            is_datetime = fmt == "date-time" or east_type == "DateTime"
            if is_datetime:
                if st == ParseState.COMPLETE:
                    if not _valid_east_scalar_json(raw_slice, DateTimeType):
                        return ParseState.INVALID, i
                else:
                    if utf8_tail or "\\" in raw_slice:
                        return ParseState.INVALID, i
                    if len(raw_slice) > 1 and not _datetime_prefix_ok(raw_slice[1:]):
                        return ParseState.INVALID, i
            elif isinstance(pat, str) or east_type in ("Integer", "Blob"):
                pat_str = pat if isinstance(pat, str) else ""
                if st == ParseState.COMPLETE:
                    if not self._pattern_complete_ok(raw_slice, pat_str, east_type=east_type):
                        return ParseState.INVALID, i
                else:
                    is_ascii_east_pat = east_type in ("Integer", "Blob") or pat_str in (
                        EAST_JSON_PATTERNS.integer,
                        EAST_JSON_PATTERNS.blob,
                    )
                    if is_ascii_east_pat and utf8_tail:
                        return ParseState.INVALID, i
                    if "\\" in raw_slice:
                        return ParseState.INVALID, i
                    if len(raw_slice) > 1 and not self._pattern_prefix_ok(
                        raw_slice[1:], pat_str, east_type=east_type
                    ):
                        return ParseState.INVALID, i
            elif st == ParseState.COMPLETE and not _valid_east_scalar_json(raw_slice, StringType):
                return ParseState.INVALID, i
            return st, end
        if stype == "array":
            return self._parse_array(schema, s, i, depth + 1, utf8_tail=utf8_tail)
        if stype == "object":
            return self._parse_object(schema, s, i, depth + 1, utf8_tail=utf8_tail)

        # Fallback: accept any valid JSON value if schema leaves type unconstrained
        return self._parse_any_json(s, i, depth + 1, utf8_tail=utf8_tail)

    def _parse_array(
        self,
        schema: dict[str, Any],
        s: str,
        i: int,
        depth: int,
        *,
        utf8_tail: bytes = b"",
    ) -> tuple[ParseState, int]:
        n = len(s)
        if s[i] != "[":
            return ParseState.INVALID, i
        j = _skip_ws(s, i + 1)
        if j < 0:
            return ParseState.INVALID, i
        if j >= n:
            return (ParseState.INVALID, j) if utf8_tail else (ParseState.PREFIX, j)

        prefix_items = schema.get("prefixItems")
        item_schema = schema.get("items")
        min_items = int(schema.get("minItems", 0))
        max_items = schema.get("maxItems")
        # A Dict's entries differ by key, a Set's elements whole
        by_key = schema.get("x-east-type") == "Dict" and "key" in (self._ordered_keys(item_schema or {}) or ())
        unique = by_key or bool(schema.get("uniqueItems", False))
        seen: set[str] = set()

        if s[j] == "]":
            return (ParseState.COMPLETE, j + 1) if min_items == 0 else (ParseState.INVALID, j)

        idx = 0
        while True:
            if max_items is not None and idx >= int(max_items):
                return ParseState.INVALID, j
            if isinstance(prefix_items, list) and idx < len(prefix_items):
                sub = prefix_items[idx]
            elif isinstance(item_schema, dict):
                sub = item_schema
            else:
                sub = {}
            elem_start = j
            st, j = self._parse_node(sub, s, j, depth + 1, utf8_tail=utf8_tail)
            if st == ParseState.INVALID:
                return st, j
            if st == ParseState.PREFIX or _may_go_on(s, j):
                # Bytes of an unfinished character are in a string, which has no end of values
                if unique and not utf8_tail and self._only_repeats(sub, s, elem_start, seen, by_key=by_key):
                    return ParseState.INVALID, elem_start
                return ParseState.PREFIX, j
            if unique:
                element = s[elem_start:j]
                value = _canonical(_literal(json.loads(element)["key"]) if by_key else element)
                if value in seen:
                    return ParseState.INVALID, elem_start
                seen.add(value)
            idx += 1
            j = _skip_ws(s, j)
            if j < 0:
                return ParseState.INVALID, i
            if j >= n:
                return (ParseState.INVALID, j) if utf8_tail else (ParseState.PREFIX, j)
            if s[j] == "]":
                return (ParseState.COMPLETE, j + 1) if idx >= min_items else (ParseState.INVALID, j)
            if s[j] != ",":
                return ParseState.INVALID, j
            if max_items is not None and idx >= int(max_items):
                return ParseState.INVALID, j
            j = _skip_ws(s, j + 1)
            if j < 0:
                return ParseState.INVALID, i
            if j >= n:
                if utf8_tail or (
                    unique
                    and isinstance(item_schema, dict)
                    and self._only_repeats(item_schema, s, n, seen, by_key=by_key)
                ):
                    return ParseState.INVALID, j
                return ParseState.PREFIX, j

    def _only_repeats(
        self, item: dict[str, Any], s: str, i: int, seen: set[str], *, by_key: bool
    ) -> bool:
        """Whether every element that finishes the one started at ``s[i:]`` is one ``seen`` already."""
        if not seen:
            return False
        if by_key:
            fields = self._fields_finishing(item, s, i, len(seen))
            values = fields["key"] if fields is not None else None
        else:
            values = self._finishing(item, s, i, len(seen))
        return values is not None and values <= seen

    def _finishing(
        self, schema: dict[str, Any], s: str, i: int, limit: int
    ) -> set[str] | None:
        """The values that finish the one started at ``s[i:]``, or every value of the type at the
        end of ``s``: their canonical texts, or ``None`` for more than ``limit``.

        East keeps to immutable types in a set and in a dict's keys, so an array here is none of
        its own. A recursive type (``$ref``) has no end of values.
        """
        i = _skip_ws(s, i)
        rest = s[i:]
        branches = schema.get("oneOf") or schema.get("anyOf")
        found: set[str] = set()
        if isinstance(branches, list):
            for branch in branches:
                if rest and self._parse_node(branch, s, i, 0)[0] == ParseState.INVALID:
                    continue
                values = self._finishing(branch, s, i, limit)
                if values is None:
                    return None
                found |= values
        elif "const" in schema or "enum" in schema or schema.get("type") in ("null", "boolean"):
            members = (
                [schema["const"]]
                if "const" in schema
                else schema.get("enum", [None] if schema.get("type") == "null" else [True, False])
            )
            found = {_canonical(text) for text in map(_literal, members) if text.startswith(rest)}
        elif schema.get("x-east-type") == "Integer":
            digits = deque([rest[1:]])
            while digits and len(found) <= limit:
                text = digits.popleft()
                if text not in ("", "-"):
                    found.add(f'"{text}"')
                digits.extend(
                    text + ch
                    for ch in "-0123456789"
                    if self._pattern_prefix_ok(text + ch, "", east_type="Integer")
                )
        elif schema.get("x-east-type") == "DateTime":
            if not re.search(r"(?:[Zz]|[+-]\d\d:\d\d)$", rest):
                return None
            found = {f'{rest}"'}
        else:
            fields = self._fields_finishing(schema, s, i, limit)
            if fields is None or any(values is None for values in fields.values()):
                return None
            each = [(name, sorted(values or ())) for name, values in sorted(fields.items())]
            if math.prod(len(values) for _, values in each) > limit:
                return None
            for row in itertools.product(*(values for _, values in each)):
                found.add(
                    "{" + ",".join(f"{_literal(name)}:{v}" for (name, _), v in zip(each, row, strict=True)) + "}"
                )
        return found if len(found) <= limit else None

    def _fields_finishing(
        self, schema: dict[str, Any], s: str, i: int, limit: int
    ) -> dict[str, set[str] | None] | None:
        """What :meth:`_finishing` gives of each field of the struct started at ``s[i:]``.

        ``None`` where the schema is not a struct's, whose fields are all there and in order.
        """
        props = schema.get("properties")
        if not isinstance(props, dict) or self._ordered_keys(schema) is None:
            return None
        n = len(s)
        j = _skip_ws(s, i)
        j = _skip_ws(s, j + 1) if j < n else n
        out: dict[str, set[str] | None] = {}
        for at, (name, sub) in enumerate(props.items()):
            # Past the comma, the name and the colon, as far as the text has them
            for part in ([","] if at else []) + [_literal(name), ":"]:
                j = _skip_ws(s, j + len(part)) if s.startswith(part, j) else n
            if j < n:
                st, end = self._parse_node(sub, s, j, 0)
                if st == ParseState.COMPLETE and not _may_go_on(s, end):
                    out[name] = {_canonical(s[j:end])}
                    j = _skip_ws(s, end)
                    continue
            out[name] = self._finishing(sub, s, j, limit)
            j = n
        return out

    @staticmethod
    def _ordered_keys(schema: dict[str, Any]) -> list[str] | None:
        """A struct's field names, which come in order and all of them; ``None`` for another object."""
        props = schema.get("properties")
        required = schema.get("required")
        if schema.get("additionalProperties") is not False or not isinstance(props, dict):
            return None
        return list(props) if isinstance(required, list) and set(required) == set(props) else None

    def _parse_object(
        self,
        schema: dict[str, Any],
        s: str,
        i: int,
        depth: int,
        *,
        utf8_tail: bytes = b"",
    ) -> tuple[ParseState, int]:
        n = len(s)
        if s[i] != "{":
            return ParseState.INVALID, i
        j = _skip_ws(s, i + 1)
        if j < 0:
            return ParseState.INVALID, i
        if j >= n:
            return (ParseState.INVALID, j) if utf8_tail else (ParseState.PREFIX, j)

        raw_props = schema.get("properties")
        props: dict[str, Any] = raw_props if isinstance(raw_props, dict) else {}
        required = set(schema.get("required", [])) if isinstance(schema.get("required"), list) else set()
        add_props = schema.get("additionalProperties", True)
        ordered_keys = self._ordered_keys(schema)
        seen_keys: set[str] = set()

        if s[j] == "}":
            return (ParseState.COMPLETE, j + 1) if not required else (ParseState.INVALID, j)

        while True:
            if add_props is False:
                # One of the names there are: the next of a struct's, or any not used yet
                left = [k for k in props if k not in seen_keys]
                key, kst, kend = "", ParseState.INVALID, j
                for name in left[:1] if ordered_keys is not None else left:
                    st, end = _match_literal(s, j, _literal(name), utf8_tail=utf8_tail)
                    if st != ParseState.INVALID:
                        key, kst, kend = name, st, end
                        if st == ParseState.COMPLETE:
                            break
                if kst != ParseState.COMPLETE:
                    return kst, kend
                val_schema = props[key]
            else:
                kst, kend, kraw = _parse_json_string(s, j, utf8_tail=utf8_tail)
                if kst != ParseState.COMPLETE:
                    return kst, kend if kst == ParseState.PREFIX else j
                key = str(json.loads(kraw))
                if key in seen_keys:
                    return ParseState.INVALID, j
                val_schema = props.get(key, add_props if isinstance(add_props, dict) else {})
            seen_keys.add(key)

            j = _skip_ws(s, kend)
            if j < 0:
                return ParseState.INVALID, kend
            if j >= n:
                return (ParseState.INVALID, j) if utf8_tail else (ParseState.PREFIX, j)
            if s[j] != ":":
                return ParseState.INVALID, j
            j = _skip_ws(s, j + 1)
            if j < 0:
                return ParseState.INVALID, j
            if j >= n:
                return (ParseState.INVALID, j) if utf8_tail else (ParseState.PREFIX, j)

            vst, j = self._parse_node(val_schema, s, j, depth + 1, utf8_tail=utf8_tail)
            if vst != ParseState.COMPLETE:
                return vst, j

            j = _skip_ws(s, j)
            if j < 0:
                return ParseState.INVALID, i
            if j >= n:
                return (ParseState.INVALID, j) if utf8_tail else (ParseState.PREFIX, j)
            if s[j] == "}":
                return (
                    (ParseState.COMPLETE, j + 1)
                    if required.issubset(seen_keys)
                    else (ParseState.INVALID, j)
                )
            if s[j] != ",":
                return ParseState.INVALID, j
            if add_props is False and len(seen_keys) >= len(props):
                return ParseState.INVALID, j
            j = _skip_ws(s, j + 1)
            if j < 0:
                return ParseState.INVALID, i
            if j >= n:
                return (ParseState.INVALID, j) if utf8_tail else (ParseState.PREFIX, j)

    def _parse_any_json(
        self, s: str, i: int, depth: int, *, utf8_tail: bytes = b""
    ) -> tuple[ParseState, int]:
        ch = s[i]
        if ch == "{":
            return self._parse_object({}, s, i, depth + 1, utf8_tail=utf8_tail)
        if ch == "[":
            return self._parse_array({}, s, i, depth + 1, utf8_tail=utf8_tail)
        if ch == '"':
            st, end, _ = _parse_json_string(s, i, utf8_tail=utf8_tail)
            return st, end
        if ch in "tf":
            for lit in ("true", "false"):
                st, end = _match_literal(s, i, lit, utf8_tail=utf8_tail)
                if st != ParseState.INVALID:
                    return st, end
            return ParseState.INVALID, i
        if ch == "n":
            return _match_literal(s, i, "null", utf8_tail=utf8_tail)
        return _parse_json_number(s, i, utf8_tail=utf8_tail)


def schema_for_east_type(target_type: EastType, override_json: str | None = None) -> dict[str, Any]:
    """Build the JSON Schema dict for ``target_type`` (or parse ``override_json``)."""
    if override_json is not None and override_json.strip():
        parsed = json.loads(override_json)
        if not isinstance(parsed, dict):
            raise RuntimeError("grammar_override must be a JSON Schema object")
        return parsed
    return json_schema_for(target_type, draft="2020-12")


def decode_east_json_strict(
    target_type: EastType, raw_json: str
) -> tuple[bool, Any, str | None, str | None]:
    """Decode ``raw_json`` strictly via East's ``JsonReader`` without raising on validation error.

    Returns ``(ok, value_or_none, parse_error, parse_pointer)``.
    """
    text = raw_json.strip()
    if not text:
        return False, None, "empty JSON output", ""
    try:
        reader = JsonReader.open_value_text(text, "")
        try:
            val = reader.read_value(target_type)
            reader.expect_end()  # an answer with prose after it is not one
            return True, val, None, None
        finally:
            reader.close()
    except JsonReadError as err:
        return False, None, str(err), getattr(err, "pointer", "")
    except Exception as err:
        return False, None, str(err), ""
