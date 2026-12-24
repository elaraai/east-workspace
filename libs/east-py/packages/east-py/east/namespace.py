#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""The ``East`` namespace — builtins for primitive scalars.

Python's ``float``/``int``/``str``/``bool``/``datetime`` are built-in types we
can't attach methods to, so their East builtins live here as namespace
functions taking the value as the first argument (mirroring the TS static
namespaces):

    from east import East
    East.Float.sqrt(2.0)
    East.String.split("a,b,c", ",")
    East.Integer.pow(2, 10)
    East.less(IntegerType, 1, 2)

Every function delegates to the corresponding east-c builtin via ``call_builtin``
— no scalar semantics are reimplemented in Python.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any

from east.distance import measure_or_normalized
from east.expression.control import (
    block,
    break_,
    continue_,
    for_,
    label,
    let,
    new_array,
    new_dict,
    new_matrix,
    new_set,
    new_vector,
    ref,
    try_catch,
    while_,
)
from east.expression.function import (
    async_function as _async_function,
)
from east.expression.function import (
    compile_ as _compile,
)
from east.expression.function import (
    compile_async as _compile_async,
)
from east.expression.function import (
    function as _function,
)
from east.expression.lift import as_, builtin, greatest, if_else, least, value, wrap_recursive
from east.expression.platform import (
    async_generic_platform as _async_generic_platform,
)
from east.expression.platform import (
    async_platform as _async_platform,
)
from east.expression.platform import (
    generic_platform as _generic_platform,
)
from east.expression.platform import (
    platform as _platform,
)
from east.expression.query import jq as _jq
from east.expression.statements import error
from east.functions import (
    decode_function_manifest as _decode_function_manifest,
)
from east.functions import (
    encode_function_manifest as _encode_function_manifest,
)
from east.functions import (
    export_functions as _export_functions,
)
from east.functions import (
    import_function as _import_function,
)
from east.functions import (
    link_imports as _link_imports,
)
from east.functions import (
    platform_dependencies as _platform_dependencies,
)
from east.runtime.platform import (
    generic_platform_function as _generic_platform_function,
)
from east.runtime.platform import (
    platform_function as _platform_function,
)
from east.runtime.platform import (
    platform_functions as _platform_functions,
)
from east.types.types import (
    ArrayType,
    BlobType,
    BooleanType,
    DateTimeType,
    DictType,
    EastType,
    FloatType,
    FunctionType,
    IntegerType,
    MatrixType,
    NullType,
    PatchType,
    SetType,
    StringType,
    StructType,
    VectorType,
)
from east.types.values import EastValue, _call_builtin
from east.types.values import type_of as _type_of


class _FloatNamespace:
    """East ``Float`` builtins (f64)."""

    @staticmethod
    def to_integer(x: float) -> int:
        """Truncate a Float toward zero to an Integer (east-c FloatToInteger).

        Args:
            x: The Float (f64) to convert.

        Returns:
            The Integer (i64) part of ``x`` with the fractional component dropped
            (truncation toward zero, not rounding).
        """
        return _call_builtin("FloatToInteger", [], [x], IntegerType)

    @staticmethod
    def negate(x: float) -> float:
        """Arithmetic negation, ``-x`` (east-c FloatNegate).

        Args:
            x: The Float to negate.

        Returns:
            ``-x`` as a Float.
        """
        return _call_builtin("FloatNegate", [], [x], FloatType)

    @staticmethod
    def add(a: float, b: float) -> float:
        """Sum of two Floats, ``a + b`` (east-c FloatAdd).

        Args:
            a: The left addend.
            b: The right addend.

        Returns:
            ``a + b`` under IEEE-754 f64 arithmetic.
        """
        return _call_builtin("FloatAdd", [], [a, b], FloatType)

    @staticmethod
    def subtract(a: float, b: float) -> float:
        """Difference of two Floats, ``a - b`` (east-c FloatSubtract).

        Args:
            a: The minuend.
            b: The subtrahend.

        Returns:
            ``a - b`` under IEEE-754 f64 arithmetic.
        """
        return _call_builtin("FloatSubtract", [], [a, b], FloatType)

    @staticmethod
    def multiply(a: float, b: float) -> float:
        """Product of two Floats, ``a * b`` (east-c FloatMultiply).

        Args:
            a: The left factor.
            b: The right factor.

        Returns:
            ``a * b`` under IEEE-754 f64 arithmetic.
        """
        return _call_builtin("FloatMultiply", [], [a, b], FloatType)

    @staticmethod
    def divide(a: float, b: float) -> float:
        """Quotient of two Floats, ``a / b`` (east-c FloatDivide).

        Args:
            a: The dividend.
            b: The divisor.

        Returns:
            ``a / b`` under IEEE-754 f64 arithmetic (division by zero yields an
            infinity or NaN rather than raising).
        """
        return _call_builtin("FloatDivide", [], [a, b], FloatType)

    @staticmethod
    def remainder(a: float, b: float) -> float:
        """Floating-point remainder of ``a / b`` (east-c FloatRemainder).

        Args:
            a: The dividend.
            b: The divisor.

        Returns:
            The remainder left after dividing ``a`` by ``b``, carrying the sign of
            ``a``.
        """
        return _call_builtin("FloatRemainder", [], [a, b], FloatType)

    @staticmethod
    def pow(base: float, exponent: float) -> float:
        """Raise ``base`` to ``exponent`` (east-c FloatPow).

        Args:
            base: The base value.
            exponent: The exponent value.

        Returns:
            ``base ** exponent`` as a Float.
        """
        return _call_builtin("FloatPow", [], [base, exponent], FloatType)

    @staticmethod
    def abs(x: float) -> float:
        """Absolute value, ``|x|`` (east-c FloatAbs).

        Args:
            x: The Float whose magnitude is taken.

        Returns:
            The non-negative magnitude of ``x``.
        """
        return _call_builtin("FloatAbs", [], [x], FloatType)

    @staticmethod
    def sign(x: float) -> float:
        """Sign of ``x`` as ``-1.0`` / ``0.0`` / ``1.0`` (east-c FloatSign).

        Args:
            x: The Float to inspect.

        Returns:
            ``-1.0`` if ``x`` is negative, ``1.0`` if positive, and ``0.0`` for
            zero. The result is a Float, not an Integer.
        """
        return _call_builtin("FloatSign", [], [x], FloatType)

    @staticmethod
    def sqrt(x: float) -> float:
        """Square root of ``x`` (east-c FloatSqrt).

        Args:
            x: The radicand.

        Returns:
            The non-negative square root of ``x``; NaN for a negative input.
        """
        return _call_builtin("FloatSqrt", [], [x], FloatType)

    @staticmethod
    def exp(x: float) -> float:
        """Natural exponential, ``e ** x`` (east-c FloatExp).

        Args:
            x: The exponent.

        Returns:
            ``e`` raised to the power ``x``.
        """
        return _call_builtin("FloatExp", [], [x], FloatType)

    @staticmethod
    def log(x: float) -> float:
        """Natural (base-``e``) logarithm of ``x`` (east-c FloatLog).

        Args:
            x: The Float whose logarithm is taken.

        Returns:
            ``ln(x)``; NaN for a negative input and negative infinity at zero.
        """
        return _call_builtin("FloatLog", [], [x], FloatType)

    @staticmethod
    def sin(x: float) -> float:
        """Sine of ``x`` in radians (east-c FloatSin).

        Args:
            x: The angle in radians.

        Returns:
            ``sin(x)``.
        """
        return _call_builtin("FloatSin", [], [x], FloatType)

    @staticmethod
    def cos(x: float) -> float:
        """Cosine of ``x`` in radians (east-c FloatCos).

        Args:
            x: The angle in radians.

        Returns:
            ``cos(x)``.
        """
        return _call_builtin("FloatCos", [], [x], FloatType)

    @staticmethod
    def tan(x: float) -> float:
        """Tangent of ``x`` in radians (east-c FloatTan).

        Args:
            x: The angle in radians.

        Returns:
            ``tan(x)``.
        """
        return _call_builtin("FloatTan", [], [x], FloatType)


class _IntegerNamespace:
    """East ``Integer`` builtins (i64)."""

    @staticmethod
    def to_float(x: int) -> float:
        """Widen an Integer to a Float (east-c IntegerToFloat).

        Args:
            x: the i64 value to convert.

        Returns:
            the value as a Float (f64).
        """
        return _call_builtin("IntegerToFloat", [], [x], FloatType)

    @staticmethod
    def negate(x: int) -> int:
        """Arithmetic negation (east-c IntegerNegate).

        Args:
            x: the i64 value to negate.

        Returns:
            ``-x`` as an Integer.
        """
        return _call_builtin("IntegerNegate", [], [x], IntegerType)

    @staticmethod
    def add(a: int, b: int) -> int:
        """Addition (east-c IntegerAdd).

        Args:
            a: the first addend.
            b: the second addend.

        Returns:
            ``a + b`` as an Integer.
        """
        return _call_builtin("IntegerAdd", [], [a, b], IntegerType)

    @staticmethod
    def subtract(a: int, b: int) -> int:
        """Subtraction (east-c IntegerSubtract).

        Args:
            a: the minuend.
            b: the subtrahend.

        Returns:
            ``a - b`` as an Integer.
        """
        return _call_builtin("IntegerSubtract", [], [a, b], IntegerType)

    @staticmethod
    def multiply(a: int, b: int) -> int:
        """Multiplication (east-c IntegerMultiply).

        Args:
            a: the first factor.
            b: the second factor.

        Returns:
            ``a * b`` as an Integer.
        """
        return _call_builtin("IntegerMultiply", [], [a, b], IntegerType)

    @staticmethod
    def divide(a: int, b: int) -> int:
        """Truncating integer division (east-c IntegerDivide).

        The quotient is truncated toward zero, not floored, so it differs from
        Python's ``//`` for operands of mixed sign.

        Args:
            a: the dividend.
            b: the divisor.

        Returns:
            ``a / b`` truncated toward zero, as an Integer.

        Raises:
            EastError: if ``b`` is zero.
        """
        return _call_builtin("IntegerDivide", [], [a, b], IntegerType)

    @staticmethod
    def remainder(a: int, b: int) -> int:
        """Remainder of ``a / b`` (east-c IntegerRemainder).

        Pairs with the truncating :meth:`divide`, so the result takes the sign
        of ``a`` and differs from Python's ``%`` for operands of mixed sign.

        Args:
            a: the dividend.
            b: the divisor.

        Returns:
            ``a - (a / b) * b`` as an Integer.

        Raises:
            EastError: if ``b`` is zero.
        """
        return _call_builtin("IntegerRemainder", [], [a, b], IntegerType)

    @staticmethod
    def pow(base: int, exponent: int) -> int:
        """Integer exponentiation, ``base ** exponent`` (east-c IntegerPow).

        Args:
            base: the base value.
            exponent: the power to raise ``base`` to.

        Returns:
            ``base`` raised to ``exponent`` as an Integer.
        """
        return _call_builtin("IntegerPow", [], [base, exponent], IntegerType)

    @staticmethod
    def abs(x: int) -> int:
        """Absolute value (east-c IntegerAbs).

        Args:
            x: the i64 value.

        Returns:
            the magnitude of ``x`` as a non-negative Integer.
        """
        return _call_builtin("IntegerAbs", [], [x], IntegerType)

    @staticmethod
    def sign(x: int) -> int:
        """Sign of ``x`` (east-c IntegerSign).

        Args:
            x: the i64 value.

        Returns:
            ``-1`` if ``x`` is negative, ``0`` if zero, ``1`` if positive.
        """
        return _call_builtin("IntegerSign", [], [x], IntegerType)

    @staticmethod
    def log(x: int, base: int) -> int:
        """Integer logarithm of ``x`` to ``base`` (east-c IntegerLog).

        Args:
            x: the value to take the logarithm of.
            base: the logarithm base.

        Returns:
            the integer logarithm as an Integer.
        """
        return _call_builtin("IntegerLog", [], [x, base], IntegerType)


class _StringNamespace:
    """East ``String`` builtins."""

    @staticmethod
    def concat(a: str, b: str) -> str:
        """Concatenate two strings (east-c StringConcat).

        Args:
            a: The left-hand string.
            b: The right-hand string, appended after ``a``.

        Returns:
            ``a`` followed by ``b``.
        """
        return _call_builtin("StringConcat", [], [a, b], StringType)

    @staticmethod
    def repeat(s: str, n: int) -> str:
        """Repeat ``s`` ``n`` times (east-c StringRepeat).

        Args:
            s: The string to repeat.
            n: The number of copies; ``0`` yields the empty string.

        Returns:
            The concatenation of ``n`` copies of ``s``.
        """
        return _call_builtin("StringRepeat", [], [s, n], StringType)

    @staticmethod
    def length(s: str) -> int:
        """Number of characters in ``s`` (east-c StringLength)."""
        return _call_builtin("StringLength", [], [s], IntegerType)

    @staticmethod
    def substring(s: str, start: int, end: int) -> str:
        """Substring over the half-open range ``[start, end)`` (east-c StringSubstring).

        Args:
            s: The source string.
            start: Inclusive start index.
            end: Exclusive end index.

        Returns:
            The characters of ``s`` from ``start`` up to but not including ``end``.
        """
        return _call_builtin("StringSubstring", [], [s, start, end], StringType)

    @staticmethod
    def upper_case(s: str) -> str:
        """Convert ``s`` to upper case (east-c StringUpperCase)."""
        return _call_builtin("StringUpperCase", [], [s], StringType)

    @staticmethod
    def lower_case(s: str) -> str:
        """Convert ``s`` to lower case (east-c StringLowerCase)."""
        return _call_builtin("StringLowerCase", [], [s], StringType)

    @staticmethod
    def split(s: str, separator: str) -> Any:
        """Split ``s`` on each occurrence of ``separator`` (east-c StringSplit).

        Args:
            s: The string to split.
            separator: The delimiter to split on.

        Returns:
            An ``Array<String>`` of the pieces between separators.
        """
        return _call_builtin("StringSplit", [], [s, separator], ArrayType(StringType))

    @staticmethod
    def trim(s: str) -> str:
        """Remove leading and trailing whitespace from ``s`` (east-c StringTrim)."""
        return _call_builtin("StringTrim", [], [s], StringType)

    @staticmethod
    def trim_start(s: str) -> str:
        """Remove leading whitespace from ``s`` (east-c StringTrimStart)."""
        return _call_builtin("StringTrimStart", [], [s], StringType)

    @staticmethod
    def trim_end(s: str) -> str:
        """Remove trailing whitespace from ``s`` (east-c StringTrimEnd)."""
        return _call_builtin("StringTrimEnd", [], [s], StringType)

    @staticmethod
    def encode_utf8(s: str) -> bytes:
        """Encode ``s`` to its UTF-8 byte representation as a Blob (east-c StringEncodeUtf8)."""
        return _call_builtin("StringEncodeUtf8", [], [s], BlobType)

    @staticmethod
    def encode_utf16(s: str) -> bytes:
        """Encode ``s`` to its little-endian UTF-16 byte representation as a Blob (east-c StringEncodeUtf16)."""
        return _call_builtin("StringEncodeUtf16", [], [s], BlobType)

    @staticmethod
    def starts_with(s: str, prefix: str) -> bool:
        """Whether ``s`` begins with ``prefix`` (east-c StringStartsWith).

        Args:
            s: The string to test.
            prefix: The candidate prefix.

        Returns:
            ``True`` if ``s`` starts with ``prefix``.
        """
        return _call_builtin("StringStartsWith", [], [s, prefix], BooleanType)

    @staticmethod
    def ends_with(s: str, suffix: str) -> bool:
        """Whether ``s`` ends with ``suffix`` (east-c StringEndsWith).

        Args:
            s: The string to test.
            suffix: The candidate suffix.

        Returns:
            ``True`` if ``s`` ends with ``suffix``.
        """
        return _call_builtin("StringEndsWith", [], [s, suffix], BooleanType)

    @staticmethod
    def contains(s: str, substring: str) -> bool:
        """Whether ``s`` contains ``substring`` anywhere (east-c StringContains).

        Args:
            s: The string to search.
            substring: The literal substring to look for.

        Returns:
            ``True`` if ``substring`` occurs in ``s``.
        """
        return _call_builtin("StringContains", [], [s, substring], BooleanType)

    @staticmethod
    def index_of(s: str, substring: str) -> int:
        """Index of the first occurrence of ``substring`` in ``s`` (east-c StringIndexOf).

        Args:
            s: The string to search.
            substring: The literal substring to locate.

        Returns:
            The zero-based index of the first match, or ``-1`` if ``substring``
            does not occur in ``s``.
        """
        return _call_builtin("StringIndexOf", [], [s, substring], IntegerType)

    @staticmethod
    def replace(s: str, find: str, replacement: str) -> str:
        """Replace every occurrence of ``find`` with ``replacement`` (east-c StringReplace).

        Args:
            s: The source string.
            find: The literal substring to replace.
            replacement: The string to substitute for each match.

        Returns:
            ``s`` with all occurrences of ``find`` replaced.
        """
        return _call_builtin("StringReplace", [], [s, find, replacement], StringType)

    @staticmethod
    def regex_contains(s: str, pattern: str, flags: str = "") -> bool:
        """Whether ``pattern`` matches anywhere in ``s`` (east-c RegexContains).

        Args:
            s: The string to search.
            pattern: The regular expression.
            flags: Optional regex flags (e.g. ``"i"`` for case-insensitive).

        Returns:
            ``True`` if ``pattern`` matches somewhere in ``s``.
        """
        return _call_builtin("RegexContains", [], [s, pattern, flags], BooleanType)

    @staticmethod
    def regex_index_of(s: str, pattern: str, flags: str = "") -> int:
        """Index of the first ``pattern`` match in ``s`` (east-c RegexIndexOf).

        Args:
            s: The string to search.
            pattern: The regular expression.
            flags: Optional regex flags (e.g. ``"i"`` for case-insensitive).

        Returns:
            The zero-based index of the first match, or ``-1`` if ``pattern``
            does not match in ``s``.
        """
        return _call_builtin("RegexIndexOf", [], [s, pattern, flags], IntegerType)

    @staticmethod
    def regex_replace(s: str, pattern: str, replacement: str, flags: str = "") -> str:
        """Replace ``pattern`` matches in ``s`` with ``replacement`` (east-c RegexReplace).

        Args:
            s: The source string.
            pattern: The regular expression to match.
            replacement: The replacement string (may reference capture groups).
            flags: Optional regex flags (e.g. ``"g"`` for global, ``"i"`` for
                case-insensitive).

        Returns:
            ``s`` with matches of ``pattern`` replaced by ``replacement``.
        """
        return _call_builtin("RegexReplace", [], [s, pattern, flags, replacement], StringType)

    @staticmethod
    def print(typ: EastType, value: EastValue) -> str:
        """Render ``value`` in East text format (east-c Print).

        Args:
            typ: The East type of ``value``, which drives how it is rendered.
            value: The value to render.

        Returns:
            The East text representation of ``value``, parseable back via
            :meth:`parse` with the same ``typ``.
        """
        return _call_builtin("Print", [typ], [value], StringType)

    @staticmethod
    def parse(typ: EastType, s: str) -> Any:
        """Parse ``s`` as an East value of type ``typ`` (east-c Parse).

        Args:
            typ: The target East type to parse into.
            s: The East text representation to parse.

        Returns:
            The parsed value, of type ``typ`` (the inverse of :meth:`print`).
        """
        return _call_builtin("Parse", [typ], [s], typ)

    @staticmethod
    def print_json(typ: Any, value: Any = None) -> str:
        """Render ``value`` as JSON (east-c StringPrintJSON).

        ``print_json(typ, value)`` encodes under the declared ``typ``;
        ``print_json(value)`` — TypeScript's ``printJson(value)`` — takes the
        value's own type (a traced expression's declared type, or
        ``type_of`` on a plain value).

        Args:
            typ: The East type of ``value``, which drives the JSON encoding —
                or the value itself in the one-argument form.
            value: The value to encode.

        Returns:
            The JSON text representation of ``value``, parseable back via
            :meth:`parse_json` with the same ``typ``.
        """
        if value is None and not isinstance(typ, EastType):
            value = typ
            east_type = getattr(value, "east_type", None)
            typ = east_type if east_type is not None else _type_of(value)
        return _call_builtin("StringPrintJSON", [typ], [value], StringType)

    @staticmethod
    def parse_json(typ: EastType, s: str) -> Any:
        """Parse JSON ``s`` as an East value of type ``typ`` (east-c StringParseJSON).

        Args:
            typ: The target East type to decode into.
            s: The JSON text to parse.

        Returns:
            The decoded value, of type ``typ`` (the inverse of :meth:`print_json`).
        """
        return _call_builtin("StringParseJSON", [typ], [s], typ)


class _DateTimeNamespace:
    """East ``DateTime`` builtins (UTC)."""

    @staticmethod
    def get_year(dt: datetime) -> int:
        """Extract the UTC calendar year (east-c DateTimeGetYear).

        Args:
            dt: The datetime, interpreted as UTC.

        Returns:
            The full year, e.g. ``2026``.
        """
        return _call_builtin("DateTimeGetYear", [], [dt], IntegerType)

    @staticmethod
    def get_month(dt: datetime) -> int:
        """Extract the UTC month (east-c DateTimeGetMonth).

        Args:
            dt: The datetime, interpreted as UTC.

        Returns:
            The month as ``1`` (January) through ``12`` (December).
        """
        return _call_builtin("DateTimeGetMonth", [], [dt], IntegerType)

    @staticmethod
    def get_day_of_month(dt: datetime) -> int:
        """Extract the UTC day of the month (east-c DateTimeGetDayOfMonth).

        Args:
            dt: The datetime, interpreted as UTC.

        Returns:
            The day of the month, ``1`` through ``31``.
        """
        return _call_builtin("DateTimeGetDayOfMonth", [], [dt], IntegerType)

    @staticmethod
    def get_hour(dt: datetime) -> int:
        """Extract the UTC hour (east-c DateTimeGetHour).

        Args:
            dt: The datetime, interpreted as UTC.

        Returns:
            The hour on a 24-hour clock, ``0`` through ``23``.
        """
        return _call_builtin("DateTimeGetHour", [], [dt], IntegerType)

    @staticmethod
    def get_minute(dt: datetime) -> int:
        """Extract the UTC minute (east-c DateTimeGetMinute).

        Args:
            dt: The datetime, interpreted as UTC.

        Returns:
            The minute of the hour, ``0`` through ``59``.
        """
        return _call_builtin("DateTimeGetMinute", [], [dt], IntegerType)

    @staticmethod
    def get_second(dt: datetime) -> int:
        """Extract the UTC second (east-c DateTimeGetSecond).

        Args:
            dt: The datetime, interpreted as UTC.

        Returns:
            The second of the minute, ``0`` through ``59``.
        """
        return _call_builtin("DateTimeGetSecond", [], [dt], IntegerType)

    @staticmethod
    def get_millisecond(dt: datetime) -> int:
        """Extract the UTC sub-second milliseconds (east-c DateTimeGetMillisecond).

        Args:
            dt: The datetime, interpreted as UTC.

        Returns:
            The milliseconds within the current second, ``0`` through ``999``.
        """
        return _call_builtin("DateTimeGetMillisecond", [], [dt], IntegerType)

    @staticmethod
    def get_day_of_week(dt: datetime) -> int:
        """Extract the UTC ISO 8601 day of the week (east-c DateTimeGetDayOfWeek).

        Args:
            dt: The datetime, interpreted as UTC.

        Returns:
            The weekday as ``1`` (Monday) through ``7`` (Sunday) — ISO 8601
            numbering, not the Python ``date.weekday()`` (0-6, Monday=0) or
            ``isoweekday()`` conventions.
        """
        return _call_builtin("DateTimeGetDayOfWeek", [], [dt], IntegerType)

    @staticmethod
    def to_epoch_milliseconds(dt: datetime) -> int:
        """Convert to milliseconds since the Unix epoch (east-c DateTimeToEpochMilliseconds).

        Args:
            dt: The datetime, interpreted as UTC.

        Returns:
            Milliseconds since ``1970-01-01T00:00:00Z`` (negative for times
            before the epoch). Inverse of :meth:`from_epoch_milliseconds`.
        """
        return _call_builtin("DateTimeToEpochMilliseconds", [], [dt], IntegerType)

    @staticmethod
    def from_epoch_milliseconds(millis: int) -> datetime:
        """Construct a datetime from milliseconds since the Unix epoch (east-c DateTimeFromEpochMilliseconds).

        Args:
            millis: Milliseconds since ``1970-01-01T00:00:00Z`` (may be negative).

        Returns:
            The corresponding UTC datetime. Inverse of
            :meth:`to_epoch_milliseconds`.
        """
        return _call_builtin("DateTimeFromEpochMilliseconds", [], [millis], DateTimeType)

    @staticmethod
    def from_components(
        year: int,
        month: int = 1,
        day: int = 1,
        hour: int = 0,
        minute: int = 0,
        second: int = 0,
        millisecond: int = 0,
    ) -> datetime:
        """Construct a UTC datetime from its calendar components (east-c
        DateTimeFromComponents; TS ``fromComponents`` — the trailing
        components default to the first instant, as in TypeScript).

        A component outside its range is NORMALISED, never rejected: it
        carries into the next one. ``from_components(2024, 2, 31)`` is
        ``2024-03-02``, ``(2024, 13, 1)`` is ``2025-01-01``, ``(2024, 1, 0)``
        is ``2023-12-31``, and ``(2023, 2, 29)`` — 2023 is not a leap year —
        is ``2023-03-01``. So an impossible date becomes a real, wrong,
        plausible one rather than an error.

        Range-checking the inputs does not catch it, because ``31 February``
        has every component in range. Build the date and ask it for its own
        month back::

            East.let(East.DateTime.from_components(y, m, d),
                     lambda b, dt: East.if_else(dt.get_month() == m, some(dt), none))

        Args:
            year: The full year, e.g. ``2026``.
            month: The month, ``1`` (January) through ``12`` (December); out
                of range rolls the year.
            day: The day of the month, ``1`` through ``31``; past the end of
                the month rolls into the next one.
            hour: The hour on a 24-hour clock, ``0`` through ``23``; out of
                range rolls the day.
            minute: The minute of the hour, ``0`` through ``59``; out of
                range rolls the hour.
            second: The second of the minute, ``0`` through ``59``; out of
                range rolls the minute.
            millisecond: The sub-second milliseconds, ``0`` through ``999``;
                out of range rolls the second.

        Returns:
            The UTC datetime the components describe, normalised.
        """
        return _call_builtin(
            "DateTimeFromComponents",
            [],
            [year, month, day, hour, minute, second, millisecond],
            DateTimeType,
        )

    @staticmethod
    def add_milliseconds(dt: datetime, millis: int) -> datetime:
        """Offset a datetime by a number of milliseconds (east-c DateTimeAddMilliseconds).

        Args:
            dt: The base datetime, interpreted as UTC.
            millis: Milliseconds to add; negative values move backwards in time.

        Returns:
            A new datetime shifted by ``millis``; the input is unchanged.
        """
        return _call_builtin("DateTimeAddMilliseconds", [], [dt, millis], DateTimeType)

    @staticmethod
    def subtract_milliseconds(dt: datetime, millis: int) -> datetime:
        """Offset a datetime backwards by ``millis`` milliseconds (TS
        ``subtractMilliseconds``: DateTimeAddMilliseconds of the negated amount).

        Args:
            dt: The base datetime, interpreted as UTC.
            millis: Milliseconds to subtract; negative values move forwards.

        Returns:
            A new datetime shifted back by ``millis``; the input is unchanged.
        """
        return East.DateTime.add_milliseconds(dt, -millis)

    # ── unit sugar over add/duration_milliseconds (TS-expr parity) ──

    @staticmethod
    def _shift(dt: Any, n: Any, scale: int) -> Any:
        # Dual-mode like every namespace function: a plain amount scales to
        # whole milliseconds here; an EXPRESSION amount scales inside the
        # body exactly as the expression method does (a Float converts
        # after scaling), so `East.DateTime.add_days(d, n)` builds for a
        # parameter `n` too.
        from east.expression.expr import Expression

        if isinstance(n, Expression):
            from east.expression import _lift

            return _lift(dt, hint=DateTimeType)._shift(n, scale, False)
        millis = int(n * scale)
        return _call_builtin("DateTimeAddMilliseconds", [], [dt, millis], DateTimeType)

    @staticmethod
    def add_seconds(dt: datetime, n: int | float) -> datetime:
        """Offset ``dt`` by ``n`` seconds (east-c DateTimeAddMilliseconds, scaled)."""
        return East.DateTime._shift(dt, n, 1000)

    @staticmethod
    def add_minutes(dt: datetime, n: int | float) -> datetime:
        """Offset ``dt`` by ``n`` minutes."""
        return East.DateTime._shift(dt, n, 60_000)

    @staticmethod
    def add_hours(dt: datetime, n: int | float) -> datetime:
        """Offset ``dt`` by ``n`` hours."""
        return East.DateTime._shift(dt, n, 3_600_000)

    @staticmethod
    def add_days(dt: datetime, n: int | float) -> datetime:
        """Offset ``dt`` by ``n`` days."""
        return East.DateTime._shift(dt, n, 86_400_000)

    @staticmethod
    def add_weeks(dt: datetime, n: int | float) -> datetime:
        """Offset ``dt`` by ``n`` weeks."""
        return East.DateTime._shift(dt, n, 604_800_000)

    @staticmethod
    def subtract_seconds(dt: datetime, n: int | float) -> datetime:
        """Offset ``dt`` backwards by ``n`` seconds."""
        return East.DateTime._shift(dt, -n, 1000)

    @staticmethod
    def subtract_minutes(dt: datetime, n: int | float) -> datetime:
        """Offset ``dt`` backwards by ``n`` minutes."""
        return East.DateTime._shift(dt, -n, 60_000)

    @staticmethod
    def subtract_hours(dt: datetime, n: int | float) -> datetime:
        """Offset ``dt`` backwards by ``n`` hours."""
        return East.DateTime._shift(dt, -n, 3_600_000)

    @staticmethod
    def subtract_days(dt: datetime, n: int | float) -> datetime:
        """Offset ``dt`` backwards by ``n`` days."""
        return East.DateTime._shift(dt, -n, 86_400_000)

    @staticmethod
    def subtract_weeks(dt: datetime, n: int | float) -> datetime:
        """Offset ``dt`` backwards by ``n`` weeks."""
        return East.DateTime._shift(dt, -n, 604_800_000)

    @staticmethod
    def duration_seconds(a: datetime, b: datetime) -> float:
        """``a - b`` in seconds as a Float (like the TS durationSeconds)."""
        return East.DateTime.duration_milliseconds(a, b) / 1000.0

    @staticmethod
    def duration_minutes(a: datetime, b: datetime) -> float:
        """``a - b`` in minutes as a Float."""
        return East.DateTime.duration_milliseconds(a, b) / 60_000.0

    @staticmethod
    def duration_hours(a: datetime, b: datetime) -> float:
        """``a - b`` in hours as a Float."""
        return East.DateTime.duration_milliseconds(a, b) / 3_600_000.0

    @staticmethod
    def duration_days(a: datetime, b: datetime) -> float:
        """``a - b`` in days as a Float."""
        return East.DateTime.duration_milliseconds(a, b) / 86_400_000.0

    @staticmethod
    def duration_weeks(a: datetime, b: datetime) -> float:
        """``a - b`` in weeks as a Float."""
        return East.DateTime.duration_milliseconds(a, b) / 604_800_000.0

    @staticmethod
    def duration_milliseconds(a: datetime, b: datetime) -> int:
        """Compute the signed millisecond gap between two datetimes (east-c DateTimeDurationMilliseconds).

        Args:
            a: The first datetime.
            b: The second datetime.

        Returns:
            ``a - b`` in milliseconds — the elapsed time from ``b`` to ``a``.
            Positive when ``a`` is later than ``b``, negative when earlier.
        """
        return _call_builtin("DateTimeDurationMilliseconds", [], [a, b], IntegerType)

    @staticmethod
    def print_formatted(dt: datetime, fmt: str) -> str:
        """Format a UTC datetime with a Day.js-style format string (east-c
        DateTimePrintFormat; TS ``printFormatted``).

        ``fmt`` is tokenized into the ``Array<DateTimeFormatToken>`` east-c expects
        — see :func:`east.datetime_format.tokenize_datetime_format` for the full
        table of format codes (``YYYY``, ``MM``, ``DD``, ``HH``, ``mm``, ``ss``,
        ``SSS``, ``A``/``a``, …) and the backslash-escaping rule.

        Args:
            dt: The datetime to format (interpreted as UTC).
            fmt: The format string, e.g. ``"YYYY-MM-DD HH:mm:ss"``.

        Returns:
            The formatted string.
        """
        from east.datetime_format import format_token_array

        return _call_builtin("DateTimePrintFormat", [], [dt, format_token_array(fmt)], StringType)

    @staticmethod
    def parse_formatted(s: str, fmt: str) -> datetime:
        """Parse ``s`` with a Day.js-style format string (east-c
        DateTimeParseFormat; TS ``parseFormatted``)."""
        from east.datetime_format import format_token_array

        return _call_builtin("DateTimeParseFormat", [], [s, format_token_array(fmt)], DateTimeType)

    @staticmethod
    def print_format(dt: datetime, fmt: str) -> str:
        """Deprecated alias of :meth:`print_formatted` (the TypeScript name)."""
        import warnings

        warnings.warn(
            "East.DateTime.print_format is deprecated: the spelling is print_formatted "
            "(the TypeScript name)", DeprecationWarning, stacklevel=2)
        return East.DateTime.print_formatted(dt, fmt)

    @staticmethod
    def parse_format(s: str, fmt: str) -> datetime:
        """Deprecated alias of :meth:`parse_formatted` (the TypeScript name)."""
        import warnings

        warnings.warn(
            "East.DateTime.parse_format is deprecated: the spelling is parse_formatted "
            "(the TypeScript name)", DeprecationWarning, stacklevel=2)
        return East.DateTime.parse_formatted(s, fmt)


class _BooleanNamespace:
    """East ``Boolean`` builtins — the TypeScript method names: ``not`` and
    the non-short-circuit ``bitAnd``/``bitOr``/``bitXor`` (both operands are
    values here, so there is nothing to short-circuit; TypeScript's
    ``and``/``or`` take bodies and are the expression's ``.and_``/``.or_``)."""

    @staticmethod
    def not_(x: bool) -> bool:
        """Logical not (east-c BooleanNot; TS ``not``)."""
        return _call_builtin("BooleanNot", [], [x], BooleanType)

    @staticmethod
    def bit_and(a: bool, b: bool) -> bool:
        """Logical and of two values (east-c BooleanAnd; TS ``bitAnd``)."""
        return _call_builtin("BooleanAnd", [], [a, b], BooleanType)

    @staticmethod
    def bit_or(a: bool, b: bool) -> bool:
        """Logical or of two values (east-c BooleanOr; TS ``bitOr``)."""
        return _call_builtin("BooleanOr", [], [a, b], BooleanType)

    @staticmethod
    def bit_xor(a: bool, b: bool) -> bool:
        """Logical xor (east-c BooleanXor; TS ``bitXor``)."""
        return _call_builtin("BooleanXor", [], [a, b], BooleanType)

    @staticmethod
    def and_(a: bool, b: bool) -> bool:
        """Deprecated alias of :meth:`bit_and` (the TypeScript name)."""
        import warnings

        warnings.warn(
            "East.Boolean.and_ is deprecated: the spelling is bit_and "
            "(the TypeScript name)", DeprecationWarning, stacklevel=2)
        return East.Boolean.bit_and(a, b)

    @staticmethod
    def or_(a: bool, b: bool) -> bool:
        """Deprecated alias of :meth:`bit_or` (the TypeScript name)."""
        import warnings

        warnings.warn(
            "East.Boolean.or_ is deprecated: the spelling is bit_or "
            "(the TypeScript name)", DeprecationWarning, stacklevel=2)
        return East.Boolean.bit_or(a, b)

    @staticmethod
    def xor(a: bool, b: bool) -> bool:
        """Deprecated alias of :meth:`bit_xor` (the TypeScript name)."""
        import warnings

        warnings.warn(
            "East.Boolean.xor is deprecated: the spelling is bit_xor "
            "(the TypeScript name)", DeprecationWarning, stacklevel=2)
        return East.Boolean.bit_xor(a, b)


def _tensor_elem_of(value: Any, kind: str) -> EastType:
    """The element type of a Vector/Matrix argument — an eager
    ``EastVector``/``EastMatrix`` (``element_type``) or a traced expression
    (``east_type``), so one namespace function serves both paths."""
    east_type = getattr(value, "east_type", None)
    if east_type is not None:
        if east_type.type != kind:
            raise TypeError(f"expected a {kind}, got {east_type.type}")
        return east_type.value
    return value.element_type


def _scalar_elem_of(value: Any) -> EastType:
    """The element type a fill value pins (bool before int, like the lifter)."""
    east_type = getattr(value, "east_type", None)
    if east_type is not None:
        return east_type
    if isinstance(value, bool):
        return BooleanType
    if isinstance(value, int):
        return IntegerType
    if isinstance(value, float):
        return FloatType
    raise TypeError(f"cannot infer a Vector element type from {type(value).__name__}")


def _sparse_type(elem: EastType) -> EastType:
    return StructType([("ix", VectorType(IntegerType)), ("v", VectorType(elem))])


def _as_vector(x: Any, what: str) -> Any:
    """``x`` as a Vector — passed through, or an ``Array`` of Float/Integer/
    Boolean elements converted in order via east-c VectorFromArray (#601).

    Serves both paths like every namespace function: a traced Array emits the
    conversion as IR, an eager ``EastArray`` converts natively — so the sparse
    entry points accept the ``rows.map(...)`` results a function body actually has,
    at exactly the point the values are materialised.
    """
    east_type = getattr(x, "east_type", None)
    if east_type is not None:
        tag = east_type.type
        elem = east_type.value if tag in ("Vector", "Array") else None
    else:
        from east.types.values.collections import EastArray
        from east.types.values.tensor import EastVector

        if isinstance(x, EastVector):
            tag, elem = "Vector", x.element_type
        elif isinstance(x, EastArray):
            tag, elem = "Array", x.element_type
        else:
            raise TypeError(f"{what} expects a Vector or Array, got {type(x).__name__}")
    if tag == "Vector":
        return x
    if tag != "Array":
        raise TypeError(f"{what} expects a Vector or Array, got {tag}")
    if elem.type not in ("Float", "Integer", "Boolean"):
        raise TypeError(
            f"{what} needs Float, Integer or Boolean elements, got {elem.type}")
    return _call_builtin("VectorFromArray", [elem], [x], VectorType(elem))


def _construct_elem(element_type: Any, what: str) -> EastType:
    """Validate the explicit element type of a Vector/Matrix constructor."""
    if not isinstance(element_type, EastType):
        raise TypeError(
            f"{what} takes the element type first, matching the eager "
            f"classmethod — got {type(element_type).__name__}")
    if element_type.type not in ("Float", "Integer", "Boolean"):
        raise TypeError(
            f"{what} element type must be Float, Integer or Boolean, "
            f"got {element_type.type}")
    return element_type


def _fill_value_elem(value: Any, element_type: EastType, what: str) -> None:
    """A fill value must carry the declared element type exactly — a mismatch
    would reinterpret the scalar under the builtin's type parameter."""
    actual = _scalar_elem_of(value)
    if actual != element_type:
        raise TypeError(
            f"{what} value must be {element_type.type} (the declared element "
            f"type), got {actual.type}")


class _VectorNamespace:
    """East ``Vector`` builtins — constructors and the sparse accumulators."""

    @staticmethod
    def from_array(arr: Any) -> Any:
        """Build a Vector from an Array of scalars (east-c VectorFromArray).

        Args:
            arr: The source Array of Float, Integer or Boolean elements.

        Returns:
            A Vector of the array's element type.
        """
        east_type = getattr(arr, "east_type", None)
        elem = east_type.value if east_type is not None else arr.element_type
        return _call_builtin("VectorFromArray", [elem], [arr], VectorType(elem))

    @staticmethod
    def zeros(element_type: Any, length: Any = None) -> Any:
        """A zero-filled Vector (east-c VectorZeros).

        Matches the eager ``EastVector.zeros(element_type, length)``
        classmethod (#601); the one-argument ``zeros(length)`` spelling is
        kept and pins Float.

        Args:
            element_type: The Float, Integer or Boolean element type — or,
                in the one-argument form, the length of a Float vector.
            length: The number of elements.

        Returns:
            A ``Vector<element_type>`` of ``length`` zeros.
        """
        if length is None:
            if isinstance(element_type, EastType):
                raise TypeError("East.Vector.zeros(element_type, length) needs a length")
            element_type, length = FloatType, element_type
        elem = _construct_elem(element_type, "East.Vector.zeros()")
        return _call_builtin("VectorZeros", [elem], [length], VectorType(elem))

    @staticmethod
    def ones(element_type: Any, length: Any = None) -> Any:
        """A ones-filled Vector (east-c VectorOnes).

        Matches the eager ``EastVector.ones(element_type, length)``
        classmethod (#601); the one-argument ``ones(length)`` spelling is
        kept and pins Float.

        Args:
            element_type: The Float, Integer or Boolean element type — or,
                in the one-argument form, the length of a Float vector.
            length: The number of elements.

        Returns:
            A ``Vector<element_type>`` of ``length`` ones.
        """
        if length is None:
            if isinstance(element_type, EastType):
                raise TypeError("East.Vector.ones(element_type, length) needs a length")
            element_type, length = FloatType, element_type
        elem = _construct_elem(element_type, "East.Vector.ones()")
        return _call_builtin("VectorOnes", [elem], [length], VectorType(elem))

    @staticmethod
    def fill(element_type: Any, length: Any = None, value: Any = None) -> Any:
        """A Vector of ``length`` copies of ``value`` (east-c VectorFill).

        Matches the eager ``EastVector.fill(element_type, length, value)``
        classmethod (#601); the two-argument ``fill(length, value)`` spelling
        is kept, with the value's type pinning the element type.

        Args:
            element_type: The Float, Integer or Boolean element type — or,
                in the two-argument form, the length.
            length: The number of elements — or, in the two-argument form,
                the fill value.
            value: The fill value; must carry the declared element type.

        Returns:
            A Vector with every element set to ``value``.
        """
        if value is None:
            if isinstance(element_type, EastType):
                raise TypeError(
                    "East.Vector.fill(element_type, length, value) needs a value")
            length, value = element_type, length
            elem = _scalar_elem_of(value)
        else:
            elem = _construct_elem(element_type, "East.Vector.fill()")
            _fill_value_elem(value, elem, "East.Vector.fill()")
        return _call_builtin("VectorFill", [elem], [length, value], VectorType(elem))

    @staticmethod
    def sparse_axpy(ix_a: Any, v_a: Any, ix_b: Any, v_b: Any, alpha: Any) -> Any:
        """Merge two sparse accumulators, ``vA + alpha * vB`` over the union
        of their strictly ascending index vectors (east-c SparseAxpy).

        Merge, scaled deposit and single-key accumulate all fall out of one
        call (``alpha`` of one, a scale factor, or a one-element right-hand
        side). Entries absent from a side are structurally absent, not
        explicit zeros: an A-only entry passes through unscaled, a B-only
        entry contributes ``alpha * vB`` even when ``alpha`` is NaN.

        Each index/value input may also be an ``Array`` (converted in order
        via VectorFromArray, #601), so per-row values computed inside a
        function feed the merge directly.

        Args:
            ix_a: The left accumulator's strictly ascending Integer indices.
            v_a: The left accumulator's values (same length as ``ix_a``).
            ix_b: The right accumulator's strictly ascending Integer indices.
            v_b: The right accumulator's values (same length as ``ix_b``).
            alpha: The scalar factor applied to ``v_b``.

        Returns:
            A ``Struct{ix, v}`` of the merged accumulator.

        Raises:
            EastError: If an index vector is not strictly ascending, or index
                and value lengths differ.
        """
        ix_a = _as_vector(ix_a, "sparse_axpy() indices")
        v_a = _as_vector(v_a, "sparse_axpy() values")
        ix_b = _as_vector(ix_b, "sparse_axpy() indices")
        v_b = _as_vector(v_b, "sparse_axpy() values")
        elem = _tensor_elem_of(v_a, "Vector")
        return _call_builtin(
            "SparseAxpy", [elem], [ix_a, v_a, ix_b, v_b, alpha], _sparse_type(elem)
        )

    @staticmethod
    def sparse_from_pairs(ix: Any, v: Any) -> Any:
        """Build the canonical sparse accumulator from unsorted ``(index,
        value)`` pairs (east-c SparseFromPairs).

        Indices sort ascending and duplicate indices sum, stably, in input
        order — so the float result is deterministic for a given input order.
        Either input may be an ``Array`` (converted in order via
        VectorFromArray, #601) — the natural way to seed an accumulator from
        ``rows.map(...)`` results inside an East function body — and the conversion
        preserves input order, so the duplicate-summing stability is
        identical whichever input type is given.

        Args:
            ix: The Integer indices, in any order, possibly with duplicates.
            v: The values (same length as ``ix``).

        Returns:
            A ``Struct{ix, v}`` with strictly ascending ``ix`` and summed ``v``.

        Raises:
            EastError: If the index and value lengths differ.
        """
        ix = _as_vector(ix, "sparse_from_pairs() indices")
        v = _as_vector(v, "sparse_from_pairs() values")
        elem = _tensor_elem_of(v, "Vector")
        return _call_builtin("SparseFromPairs", [elem], [ix, v], _sparse_type(elem))

    @staticmethod
    def sparse_filter_gt(ix: Any, v: Any, threshold: Any) -> Any:
        """Compact a sparse accumulator, keeping entries strictly greater than
        ``threshold`` under East's total order (east-c SparseFilterGt).

        Either input may be an ``Array`` (converted in order via
        VectorFromArray, #601).

        Args:
            ix: The accumulator's strictly ascending Integer indices.
            v: The accumulator's values (same length as ``ix``).
            threshold: The exclusive lower bound a value must exceed to survive.

        Returns:
            A ``Struct{ix, v}`` of the surviving entries, in order.

        Raises:
            EastError: If the index vector is not strictly ascending, or index
                and value lengths differ.
        """
        ix = _as_vector(ix, "sparse_filter_gt() indices")
        v = _as_vector(v, "sparse_filter_gt() values")
        elem = _tensor_elem_of(v, "Vector")
        return _call_builtin("SparseFilterGt", [elem], [ix, v, threshold], _sparse_type(elem))


class _MatrixNamespace:
    """East ``Matrix`` builtins — constructors."""

    @staticmethod
    def from_array(rows: Any) -> Any:
        """Build a Matrix from a nested Array of rows (east-c MatrixFromArray).

        Args:
            rows: An ``Array<Array<T>>`` of equal-length rows.

        Returns:
            A Matrix of the rows' element type.
        """
        east_type = getattr(rows, "east_type", None)
        inner = east_type.value if east_type is not None else rows.element_type
        elem = inner.value
        return _call_builtin("MatrixFromArray", [elem], [rows], MatrixType(elem))

    @staticmethod
    def from_rows(rows: Any) -> Any:
        """Build a Matrix from an Array of row Vectors (east-c MatrixFromRows).

        Args:
            rows: An ``Array<Vector<T>>`` of equal-length rows.

        Returns:
            A Matrix of the rows' element type.
        """
        east_type = getattr(rows, "east_type", None)
        inner = east_type.value if east_type is not None else rows.element_type
        elem = inner.value
        return _call_builtin("MatrixFromRows", [elem], [rows], MatrixType(elem))

    @staticmethod
    def zeros(element_type: Any, rows: Any = None, cols: Any = None) -> Any:
        """A zero-filled Matrix (east-c MatrixZeros).

        Matches the eager ``EastMatrix.zeros(element_type, rows, cols)``
        classmethod (#601); the two-argument ``zeros(rows, cols)`` spelling
        is kept and pins Float.

        Args:
            element_type: The Float, Integer or Boolean element type — or,
                in the two-argument form, the number of rows.
            rows: The number of rows.
            cols: The number of columns.

        Returns:
            A ``Matrix<element_type>`` of zeros.
        """
        if cols is None:
            if isinstance(element_type, EastType):
                raise TypeError(
                    "East.Matrix.zeros(element_type, rows, cols) needs rows and cols")
            element_type, rows, cols = FloatType, element_type, rows
        elem = _construct_elem(element_type, "East.Matrix.zeros()")
        return _call_builtin("MatrixZeros", [elem], [rows, cols], MatrixType(elem))

    @staticmethod
    def ones(element_type: Any, rows: Any = None, cols: Any = None) -> Any:
        """A ones-filled Matrix (east-c MatrixOnes).

        Matches the eager ``EastMatrix.ones(element_type, rows, cols)``
        classmethod (#601); the two-argument ``ones(rows, cols)`` spelling is
        kept and pins Float.

        Args:
            element_type: The Float, Integer or Boolean element type — or,
                in the two-argument form, the number of rows.
            rows: The number of rows.
            cols: The number of columns.

        Returns:
            A ``Matrix<element_type>`` of ones.
        """
        if cols is None:
            if isinstance(element_type, EastType):
                raise TypeError(
                    "East.Matrix.ones(element_type, rows, cols) needs rows and cols")
            element_type, rows, cols = FloatType, element_type, rows
        elem = _construct_elem(element_type, "East.Matrix.ones()")
        return _call_builtin("MatrixOnes", [elem], [rows, cols], MatrixType(elem))

    @staticmethod
    def fill(element_type: Any, rows: Any = None, cols: Any = None,
             value: Any = None) -> Any:
        """A Matrix filled with ``value`` (east-c MatrixFill).

        Matches the eager ``EastMatrix.fill(element_type, rows, cols, value)``
        classmethod (#601); the three-argument ``fill(rows, cols, value)``
        spelling is kept, with the value's type pinning the element type.

        Args:
            element_type: The Float, Integer or Boolean element type — or,
                in the three-argument form, the number of rows.
            rows: The number of rows.
            cols: The number of columns.
            value: The fill value; must carry the declared element type.

        Returns:
            A Matrix with every cell set to ``value``.
        """
        if value is None:
            if isinstance(element_type, EastType):
                raise TypeError(
                    "East.Matrix.fill(element_type, rows, cols, value) needs a value")
            rows, cols, value = element_type, rows, cols
            elem = _scalar_elem_of(value)
        else:
            elem = _construct_elem(element_type, "East.Matrix.fill()")
            _fill_value_elem(value, elem, "East.Matrix.fill()")
        return _call_builtin("MatrixFill", [elem], [rows, cols, value], MatrixType(elem))


class _BlobNamespace:
    """``East.Blob`` — the BEAST encoders (TS ``East.Blob.encodeBeast``)."""

    @staticmethod
    def encode_beast(value: Any, version: str = "v1", *, typ: EastType | None = None) -> Any:
        """Encode ``value`` to East's binary format (east-c BlobEncodeBeast /
        BlobEncodeBeast2; TS ``encodeBeast``).

        ``'v1'`` is the original BEAST format; ``'v2'`` names the beast2
        FAMILY (the encoder writes the current container version, which every
        runtime reads). The value's type drives the encoding: a traced
        expression's declared type, ``type_of`` on a plain value, or the
        explicit ``typ`` (a plain value whose inferred type would be narrower
        than the declared one — a single-case variant).

        Args:
            value: The value to encode.
            version: ``'v1'`` (default) or ``'v2'``.
            typ: The East type to encode under; inferred when omitted.

        Returns:
            A Blob of the encoded bytes.
        """
        if version == "v1":
            builtin = "BlobEncodeBeast"
        elif version == "v2":
            builtin = "BlobEncodeBeast2"
        else:
            raise ValueError(f"Unsupported Beast version: {version!r} (expected 'v1' or 'v2')")
        if typ is None:
            east_type = getattr(value, "east_type", None)
            typ = east_type if east_type is not None else _type_of(value)
        return _call_builtin(builtin, [typ], [value], BlobType)


class _ArrayNamespace:
    """``East.Array`` — the Array constructors that are builtins (dual-mode)."""

    @staticmethod
    def generate(size: Any, value_type: Any, value_fn: Any) -> Any:
        """``ArrayGenerate``: ``[value_fn(0), …, value_fn(size-1)]`` of
        ``value_type`` (TS ``generate(size, valueType, valueFn)``)."""
        from east.expression import _lift, _trace_inner_fn, _tracing
        from east.expression.expr import Expression
        from east.expression.nodes import _builtin as _b
        from east.types.values import EastArray

        value_type, value_fn = _type_then_fn("East.Array.generate", value_type, value_fn)
        if not _tracing():
            return EastArray.generate(size, value_fn, element_type=value_type)
        n = _lift(size, hint=IntegerType)
        node, _t = _trace_inner_fn(value_fn, [IntegerType], out_hint=value_type)
        out = ArrayType(value_type)
        return Expression(_b("ArrayGenerate", out, [value_type], [n.ir, node]), out)

    @staticmethod
    def range(start: Any, end: Any, step: Any = 1) -> Any:
        """``ArrayRange``: the Integers from ``start`` to ``end`` by ``step``."""
        from east.expression import _lift, _tracing
        from east.expression.expr import Expression
        from east.expression.nodes import _builtin as _b
        from east.types.values import EastArray

        if not _tracing():
            return EastArray.range(start, end, step)
        args = [_lift(x, hint=IntegerType).ir for x in (start, end, step)]
        out = ArrayType(IntegerType)
        return Expression(_b("ArrayRange", out, [], args), out)

    @staticmethod
    def linspace(start: Any, end: Any, count: Any) -> Any:
        """``ArrayLinspace``: ``count`` Floats evenly spaced from ``start`` to ``end``."""
        from east.expression import _lift, _tracing
        from east.expression.expr import Expression
        from east.expression.nodes import _builtin as _b
        from east.types.values import EastArray

        if not _tracing():
            return EastArray.linspace(start, end, count)
        args = [_lift(start, hint=FloatType).ir, _lift(end, hint=FloatType).ir,
                _lift(count, hint=IntegerType).ir]
        out = ArrayType(FloatType)
        return Expression(_b("ArrayLinspace", out, [], args), out)


def _type_then_fn(what: str, typ: Any, fn: Any) -> tuple:
    """``(type, fn)`` in the TypeScript order ``generate(size, type, fn)``;
    the pre-TS python order ``generate(size, fn, type)`` is accepted with a
    DeprecationWarning."""
    if not isinstance(typ, EastType) and isinstance(fn, EastType):
        import warnings

        warnings.warn(
            f"{what}(size, fn, type) is deprecated: the order is {what}(size, type, fn) "
            "(the TypeScript order)", DeprecationWarning, stacklevel=3)
        return fn, typ
    return typ, fn


class _SetNamespace:
    """``East.Set`` — the Set constructors that are builtins (dual-mode)."""

    @staticmethod
    def generate(size: Any, key_type: Any, key_fn: Any, on_conflict: Any = None) -> Any:
        """``SetGenerate``: the set of ``key_fn(0..size-1)`` (TS
        ``generate(size, keyType, keyFn, onConflict?)``); ``on_conflict(key)``
        runs for a key generated twice — without it a duplicate is an East
        runtime error ``Duplicate key <key> in set``."""
        from east.expression import _error_init_function, _lift, _trace_inner_fn, _tracing
        from east.expression.expr import Expression
        from east.expression.nodes import _builtin as _b
        from east.types.values import EastSet

        key_type, key_fn = _type_then_fn("East.Set.generate", key_type, key_fn)
        if not _tracing():
            return EastSet.generate(size, key_fn, element_type=key_type, on_conflict=on_conflict)
        n = _lift(size, hint=IntegerType)
        node, _t = _trace_inner_fn(key_fn, [IntegerType], out_hint=key_type)
        if on_conflict is None:
            dup = _error_init_function(NullType, key_type, "Duplicate key ", " in set")._east_ir
        else:
            dup, _t2 = _trace_inner_fn(on_conflict, [key_type], out_hint=NullType)
        out = SetType(key_type)
        return Expression(_b("SetGenerate", out, [key_type], [n.ir, node, dup]), out)


class _DictNamespace:
    """``East.Dict`` — the Dict constructors that are builtins (dual-mode)."""

    @staticmethod
    def generate(size: Any, key_type: Any, value_type: Any, key_fn: Any, value_fn: Any,
                 on_conflict: Any = None) -> Any:
        """``DictGenerate``: ``size`` entries ``key_fn(i) → value_fn(i)`` (TS
        ``generate(size, keyType, valueType, keyFn, valueFn, onConflict?)``);
        ``on_conflict(existing, incoming, key)`` resolves a repeated key —
        without it a duplicate is an East runtime error ``Duplicate key
        <key> in dict``."""
        from east.expression import _error_combine_function, _lift, _trace_inner_fn, _tracing
        from east.expression.expr import Expression
        from east.expression.nodes import _builtin as _b
        from east.types.values import EastDict

        if not isinstance(key_type, EastType) and isinstance(value_fn, EastType):
            # the pre-TS python order (size, key_fn, value_fn, combine, key_type, value_type)
            import warnings

            warnings.warn(
                "East.Dict.generate(size, key_fn, value_fn, combine, key_type, value_type) "
                "is deprecated: the order is generate(size, key_type, value_type, key_fn, "
                "value_fn, on_conflict=None) (the TypeScript order)",
                DeprecationWarning, stacklevel=2)
            key_type, value_type, key_fn, value_fn, on_conflict = value_fn, on_conflict, key_type, value_type, key_fn
        if not _tracing():
            return EastDict.generate(size, key_fn, value_fn, on_conflict, key_type, value_type)
        n = _lift(size, hint=IntegerType)
        kf, _a = _trace_inner_fn(key_fn, [IntegerType], out_hint=key_type)
        vf, _b2 = _trace_inner_fn(value_fn, [IntegerType], out_hint=value_type)
        if on_conflict is None:
            cf = _error_combine_function(value_type, key_type, "Duplicate key ", " in dict")._east_ir
        else:
            cf, _c = _trace_inner_fn(on_conflict, [value_type, value_type, key_type], out_hint=value_type)
        out = DictType(key_type, value_type)
        return Expression(_b("DictGenerate", out, [key_type, value_type], [n.ir, kf, vf, cf]), out)

    @staticmethod
    def collect(key_type: Any, value_type: Any, body: Any, on_conflict: Any = None) -> Any:
        """``DictCollect``: the entries ``body`` emits, in any order and
        however many there are (TS ``collect(keyType, valueType, body,
        onConflict?)``).

        For a Dict that may be larger than memory. The entries are held
        encoded, and once they come to 131,072, or to 64 MiB, they are sorted
        and written to disk, so what is held does not grow with what is
        emitted; the Dict is then read from there a part at a time.
        :meth:`generate` and ``insert`` hold every entry.

        The Dict cannot be changed, as a task's input cannot: ``copy()`` it
        first. An entry is taken as it is when it is emitted, so a change made
        to a value after is not seen. An emit that fails fails the Dict,
        though the body catches its error.

        Example::

            # How many orders each customer has
            @East.function([ArrayType(StringType)], DictType(StringType, IntegerType))
            def per_customer(b, customers):
                def body(b, emit):
                    b.for_(customers, lambda b, customer: b.do(emit(customer, 1)))
                return East.Dict.collect(StringType, IntegerType, body,
                                         lambda b, held, more: held + more)

            per_customer(["b", "a", "b"])  # {"a": 1, "b": 2}

        Args:
            key_type: The East type of the keys.
            value_type: The East type of the values, which hold no function
                and no Ref.
            body: Called once as ``body(b, emit)``; it calls ``emit(key,
                value)`` for each entry.
            on_conflict: Called as ``on_conflict(b, held, more, key)`` for a
                key emitted again. It folds a key's values in the order they
                were emitted, but in groups, so it must be associative.
                Without it a key emitted again is an East runtime error
                ``Duplicate key <key> in dict``.

        Returns:
            The Dict of the entries, in key order.

        Raises:
            TypeError: If the values hold a function or a Ref.
        """
        from east.expression import _error_combine_function, _trace_inner_fn, _tracing
        from east.expression.expr import Expression
        from east.expression.nodes import _builtin as _b
        from east.serialization.east_printer import print_type
        from east.types.values.collections import _check_function_out, _combine_cb, _mark_function
        from east.types.values.structural import EastFunction

        if not _held_encoded(value_type):
            raise TypeError(
                "East.Dict.collect holds its entries encoded, so their values hold no "
                f"function and no Ref: got {print_type(value_type)}")
        out = DictType(key_type, value_type)
        emit_type = FunctionType([key_type, value_type], NullType)
        folded = [value_type, value_type, key_type]
        refused = None if on_conflict is not None else _error_combine_function(
            value_type, key_type, "Duplicate key ", " in dict")
        if not _tracing():
            _check_function_out(on_conflict, value_type, param="value_type")
            fold = refused if refused is not None else _combine_cb(on_conflict, key_type, value_type)
            return _call_builtin(
                "DictCollect", [key_type, value_type],
                [EastFunction(_mark_function(body, body), [emit_type], NullType),
                 EastFunction(_mark_function(fold, fold), folded, value_type)],
                out)
        bf, _a = _trace_inner_fn(body, [emit_type], out_hint=NullType)
        if refused is not None:
            cf = refused._east_ir
        else:
            cf, _c = _trace_inner_fn(on_conflict, folded, out_hint=value_type)
        return Expression(_b("DictCollect", out, [key_type, value_type], [bf, cf]), out)


def _held_encoded(typ: EastType) -> bool:
    """Whether a value of ``typ`` is the same after its bytes are decoded
    frozen, so that a collection of them can be held encoded (TS
    ``isBeast2LazySafe(type, {frozen: true})``): it holds no function and no
    Ref, whose identity the bytes do not keep."""
    kind = typ.type
    if kind in ("Function", "AsyncFunction", "Ref"):
        return False
    if kind in ("Array", "Set"):
        return _held_encoded(typ.value)
    if kind == "Dict":
        return _held_encoded(typ.value["key"]) and _held_encoded(typ.value["value"])
    if kind in ("Struct", "Variant"):
        return all(_held_encoded(part["type"]) for part in typ.value)
    if kind == "Recursive" and typ.value.type == "wrapper":
        return _held_encoded(typ.value.value["inner"])
    return True


class _East:
    """The ``East`` namespace object — primitive builtins, comparisons and
    the block-level control flow."""

    Float = _FloatNamespace()
    Integer = _IntegerNamespace()
    String = _StringNamespace()
    Boolean = _BooleanNamespace()
    DateTime = _DateTimeNamespace()
    Vector = _VectorNamespace()
    Matrix = _MatrixNamespace()
    Array = _ArrayNamespace()
    Set = _SetNamespace()
    Dict = _DictNamespace()
    Blob = _BlobNamespace()

    # ── the strict expression builders (#625, east/expression/function.py) ──
    # Name-for-name with the TypeScript trio: East.function / East.platform /
    # East.compile author, declare and compile East programs from python.
    function = staticmethod(_function)
    asyncFunction = staticmethod(_async_function)  # noqa: N815 — TS parity name
    platform = staticmethod(_platform)
    asyncPlatform = staticmethod(_async_platform)  # noqa: N815 — TS parity name
    genericPlatform = staticmethod(_generic_platform)  # noqa: N815 — TS parity name
    asyncGenericPlatform = staticmethod(_async_generic_platform)  # noqa: N815 — TS parity name
    compile = staticmethod(_compile)
    compileAsync = staticmethod(_compile_async)  # noqa: N815 — TS parity name

    # ── platform implementations (#649, east/runtime/platform.py) ──────────
    # The host side of `East.platform`: `@East.platform_function` implements
    # what `East.platform(name, …)` declares — paired by NAME (the def's, or
    # `name=`) — and `East.platform_functions(__name__)` collects a module's
    # implementations for `East.compile(fn, platform=…)`. The bare imports
    # (`from east import platform_function`) are the same objects.
    platform_function = staticmethod(_platform_function)
    generic_platform_function = staticmethod(_generic_platform_function)
    platform_functions = staticmethod(_platform_functions)

    # ── cross-language functions (#628, east/functions.py) ──────────────────
    # Name-for-name with TypeScript: a function exported by a package in
    # either language is imported as a typed function expression
    # (`East.import_function`), resolved and embedded as pure IR by
    # `East.link_imports` (what `e3 export` runs on every task); a package
    # exports its own with `East.export_functions` (`east-py export-functions`
    # is the CLI).
    import_function = staticmethod(_import_function)
    importFunction = staticmethod(_import_function)  # noqa: N815 — TS parity name
    export_functions = staticmethod(_export_functions)
    exportFunctions = staticmethod(_export_functions)  # noqa: N815 — TS parity name
    encode_function_manifest = staticmethod(_encode_function_manifest)
    encodeFunctionManifest = staticmethod(_encode_function_manifest)  # noqa: N815 — TS parity name
    decode_function_manifest = staticmethod(_decode_function_manifest)
    decodeFunctionManifest = staticmethod(_decode_function_manifest)  # noqa: N815 — TS parity name
    link_imports = staticmethod(_link_imports)
    linkImports = staticmethod(_link_imports)  # noqa: N815 — TS parity name
    platform_dependencies = staticmethod(_platform_dependencies)
    platformDependencies = staticmethod(_platform_dependencies)  # noqa: N815 — TS parity name

    # The STATEMENT surface — python's twin of the TypeScript `$` builder —
    # is the Block a body receives as its first parameter (`b.let`, `b.if_`,
    # `b.for_`, … — east/expression/statements.py); nothing here is a
    # statement. `East.error` is the Never-typed error EXPRESSION.
    error = staticmethod(error)
    # expression-level spellings every IR node kind needs (TS parity names)
    value = staticmethod(value)
    as_ = staticmethod(as_)
    wrap_recursive = staticmethod(wrap_recursive)
    greatest = staticmethod(greatest)
    least = staticmethod(least)
    # the TypeScript root names: max/min are greatest/least under East's
    # total order; clamp pins a value into [lo, hi]; str is the template
    max = staticmethod(greatest)
    min = staticmethod(least)
    # a typed jq query (#875, east/expression/query.py): translated to East IR
    # in a build, compiled and run on values
    jq = staticmethod(_jq)

    @staticmethod
    def clamp(value: Any, lo: Any, hi: Any) -> Any:
        """``value`` pinned into ``[lo, hi]`` under East's total order (TS
        ``East.clamp``): dual-mode like ``greatest``/``least``."""
        return least(greatest(value, lo), hi)

    @staticmethod
    def print(value: Any, typ: EastType | None = None) -> Any:
        """``value`` rendered in East text format (east-c Print; TS
        ``East.print(value)``), dual-mode. The type is the value's own — an
        expression's declared type, or ``type_of`` on a plain value — unless
        ``typ`` says otherwise (a plain value whose inferred type is narrower
        than the declared one, a single-case variant).
        ``East.String.print(typ, value)`` is the same builtin, type first.
        """
        if typ is None:
            east_type = getattr(value, "east_type", None)
            typ = east_type if east_type is not None else _type_of(value)
        return _StringNamespace.print(typ, value)

    # ── block-level control flow (#578, east/expression/control.py) ──────────
    # Attached rather than defined here: they are dual-mode expression
    # builders, and this is the spelling — the python name is the IR node
    # name, so an error, an IR dump and the docs all say the same word.
    if_else = staticmethod(if_else)
    while_ = staticmethod(while_)
    for_ = staticmethod(for_)
    block = staticmethod(block)
    let = staticmethod(let)
    ref = staticmethod(ref)
    label = staticmethod(label)
    break_ = staticmethod(break_)
    continue_ = staticmethod(continue_)
    try_catch = staticmethod(try_catch)
    new_array = staticmethod(new_array)
    new_set = staticmethod(new_set)
    new_dict = staticmethod(new_dict)
    new_vector = staticmethod(new_vector)
    new_matrix = staticmethod(new_matrix)
    builtin = staticmethod(builtin)

    @staticmethod
    def equal(typ: EastType, a: EastValue, b: EastValue) -> bool:
        """East structural equality of two values of type ``typ`` (east-c Equal)."""
        return _call_builtin("Equal", [typ], [a, b], BooleanType)

    @staticmethod
    def not_equal(typ: EastType, a: EastValue, b: EastValue) -> bool:
        """East inequality (east-c NotEqual)."""
        return _call_builtin("NotEqual", [typ], [a, b], BooleanType)

    @staticmethod
    def less(typ: EastType, a: EastValue, b: EastValue) -> bool:
        """East total-order less-than (east-c Less)."""
        return _call_builtin("Less", [typ], [a, b], BooleanType)

    @staticmethod
    def less_equal(typ: EastType, a: EastValue, b: EastValue) -> bool:
        """East total-order ≤ (east-c LessEqual)."""
        return _call_builtin("LessEqual", [typ], [a, b], BooleanType)

    @staticmethod
    def greater(typ: EastType, a: EastValue, b: EastValue) -> bool:
        """East total-order greater-than (east-c Greater)."""
        return _call_builtin("Greater", [typ], [a, b], BooleanType)

    @staticmethod
    def greater_equal(typ: EastType, a: EastValue, b: EastValue) -> bool:
        """East total-order ≥ (east-c GreaterEqual)."""
        return _call_builtin("GreaterEqual", [typ], [a, b], BooleanType)

    @staticmethod
    def compare(typ: EastType, a: EastValue, b: EastValue) -> int:
        """Three-way comparison as -1/0/1, via east-c Less/Equal."""
        if _call_builtin("Less", [typ], [a, b], BooleanType):
            return -1
        return 0 if _call_builtin("Equal", [typ], [a, b], BooleanType) else 1

    @staticmethod
    def is_(typ: EastType, a: EastValue, b: EastValue) -> bool:
        """East ``Is`` identity of two values of type ``typ`` (east-c Is).

        Reference identity for mutable values (``Ref``/``Array``/``Set``/``Dict``)
        and structural equality for immutable ones — the type-aware ``===``.
        """
        return _call_builtin("Is", [typ], [a, b], BooleanType)

    @staticmethod
    def distance(typ: EastType, a: EastValue, b: EastValue, measure: EastValue | None = None) -> float:
        """How far apart two values of type ``typ`` are, as a Float that is never
        negative and never NaN (east-c Distance; TS ``East.distance``).

        Two values :meth:`equal` finds equal are at 0, and the distance from
        ``a`` to ``b`` is the one from ``b`` to ``a``. Dual-mode: in a function
        body it is the ``Distance`` builtin, which every runtime computes to
        the same float. :func:`east.distance_for` builds the same function for
        one type.

        Args:
            typ: The East type of both values — explicit for the same reason
                as :meth:`diff`.
            a: The first value.
            b: The second value.
            measure: A ``DistanceMeasureType`` value: ``normalized`` (from 0
                to 1, so ``1 - distance`` is a similarity) when not given,
                ``variant("max", None)`` (the largest difference of any one
                part, for a comparison to a tolerance), ``variant("l1", None)``
                (their sum) or ``variant("l2", None)`` (the root of the sum of
                their squares).

        Returns:
            The distance.
        """
        return _call_builtin("Distance", [typ], [a, b, measure_or_normalized(measure)], FloatType)

    @staticmethod
    def diff(typ: EastType, before: EastValue, after: EastValue) -> EastValue:
        """Structural diff producing a patch from ``before`` to ``after`` (east-c Diff).

        ``typ`` is the shared East type of both operands — explicit, like
        :meth:`compose_patch` / :meth:`invert_patch`, because a type sampled
        from one value cannot describe both: ``type_of(variant("ok", 1))`` is
        the single-case ``Variant<ok>``, so an ``"error"``-case ``after`` has
        no case to marshal into (and a tag-equal payload of a different type
        would be reinterpreted, #534). The result is a value of
        ``PatchType(typ)`` that :meth:`apply_patch` replays onto ``before``
        to reconstruct ``after``.
        """
        return _call_builtin("Diff", [typ, PatchType(typ)], [before, after], PatchType(typ))

    @staticmethod
    def apply_patch(typ: EastType, value: EastValue, patch: EastValue) -> EastValue:
        """Apply ``patch`` to ``value``, producing the patched value (east-c ApplyPatch).

        ``typ`` is ``value``'s East type — explicit for the same reason as
        :meth:`diff`: a patch may replace a variant with a case the sampled
        single-case type does not carry.

        Raises an East runtime error if the patch conflicts with the value
        (e.g. deleting a key that is not present).
        """
        return _call_builtin("ApplyPatch", [typ, PatchType(typ)], [value, patch], typ)

    @staticmethod
    def compose_patch(typ: EastType, first: EastValue, second: EastValue) -> EastValue:
        """Compose two patches of value type ``typ`` into one (east-c ComposePatch).

        The result has the same effect as applying ``first`` then ``second``.
        """
        return _call_builtin(
            "ComposePatch", [typ, PatchType(typ)], [first, second], PatchType(typ)
        )

    @staticmethod
    def invert_patch(typ: EastType, patch: EastValue) -> EastValue:
        """Invert ``patch`` (of value type ``typ``) so it undoes its own effect (east-c InvertPatch).

        Applying the inverted patch to the ``after`` value reproduces ``before``.
        """
        return _call_builtin("InvertPatch", [typ, PatchType(typ)], [patch], PatchType(typ))


East = _East()


def _attach_stdlib() -> None:
    """Hang the stdlib (``east.expression.libs`` — the TS ``expr/libs``
    port) on the namespaces: ``East.Integer.print_compact``,
    ``East.Float.round_to_decimals``, ``East.DateTime.round_down_week``,
    ``East.String.print_error``, ``East.str``…"""
    from east.expression.libs import datetime as _dt_lib
    from east.expression.libs import float as _float_lib
    from east.expression.libs import integer as _integer_lib
    from east.expression.libs import string as _string_lib

    for space, lib in ((_IntegerNamespace, _integer_lib), (_FloatNamespace, _float_lib),
                       (_DateTimeNamespace, _dt_lib)):
        for name in lib.__all__:
            setattr(space, name, staticmethod(getattr(lib, name)))
    _StringNamespace.print_error = staticmethod(_string_lib.print_error)  # type: ignore[attr-defined]
    _East.str = staticmethod(_string_lib.str_)  # type: ignore[attr-defined]
    # the correctly spelled twins of the TS names (python extras)
    _IntegerNamespace.print_comma_separated = staticmethod(_integer_lib.print_comma_seperated)  # type: ignore[attr-defined]
    _FloatNamespace.print_comma_separated = staticmethod(_float_lib.print_comma_seperated)  # type: ignore[attr-defined]


_attach_stdlib()

__all__ = ["East"]
