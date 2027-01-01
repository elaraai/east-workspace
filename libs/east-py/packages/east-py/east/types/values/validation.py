#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""Runtime conformance (is_value_of) and type inference (type_of), plus the EastValue union."""

from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING

from east.types.values._helpers import dtype_matches_element
from east.types.values.collections import EastArray, EastDict, EastSet
from east.types.values.guards import (
    is_east_struct,
    is_east_variant,
)
from east.types.values.primitives import EastBlob, EastNull
from east.types.values.structural import (
    EastOption,
    EastRef,
    EastStruct,
    EastVariant,
)
from east.types.values.tensor import EastMatrix, EastVector

if TYPE_CHECKING:
    from east.types.types import EastType


# Union of all East value types (for type annotations)
EastValue = (
    EastNull
    | bool
    | int
    | float
    | str
    | EastBlob
    | datetime
    | EastVector
    | EastMatrix
    | EastArray
    | EastSet
    | EastDict
    | EastStruct
    | EastVariant
    | EastOption
    | EastRef
)


# =============================================================================
# TypeGuard functions for East value types
# =============================================================================


def _declared_function_type(value: EastValue) -> EastType | None:
    """The Function/AsyncFunction type a function-ish value declares, or None.

    Every east-py function-ish object carries its signature (#476): an
    ``EastFunction`` declares input/output types directly; a compiled
    function's ``_eastc_handle`` exposes them; a C function value — a decoded
    wrapper, a bindable hold — records its declared type on the compiled fn
    (``_east_c_handle``). Foreign wrappers built without a type (a bind or
    arity adapter) answer None: the value IS a function, but its signature
    is not recorded.
    """
    from east.types.values.structural import EastFunction

    if isinstance(value, EastFunction):
        from east.types.types import FunctionType

        return FunctionType(list(value.input_types), value.output_type)
    handle = getattr(value, "_eastc_handle", None)
    if handle is not None:
        import asyncio

        from east.types.types import AsyncFunctionType, FunctionType

        try:
            inputs = handle.get_input_types()
            output = handle.get_output_type()
        except Exception:
            return None
        if asyncio.iscoroutinefunction(value):
            return AsyncFunctionType(inputs, output)
        return FunctionType(inputs, output)
    c_handle = getattr(value, "_east_c_handle", None)
    if c_handle is not None:
        from east._eastc_bridge import c_function_value_type

        return c_function_value_type(c_handle)
    return None


#: What a walk met below a recursive type: each type by its ``id`` → that type,
#: and the identity of each value met at it → that value.
_Marks = dict[int, tuple["EastType", dict[int, "EastValue"]]]


def _met(nodes_visited: _Marks, value: EastValue, typ: EastType) -> bool:
    """Whether a walk met ``value`` at the type ``typ`` before, marking it if not.

    Below a recursive type a value may be met again: one that stands in two
    places, or that holds itself. It is known by East's identity of it, since
    each read of a container that east-c holds is a new python object
    (``east/utils/_identity.py``). The marks hold the value and the type, so
    that nothing else takes the address of either while the walk runs.
    """
    from east.utils._identity import east_identity

    marks = nodes_visited.get(id(typ))
    if marks is None:
        marks = nodes_visited[id(typ)] = (typ, {})
    identity = east_identity(value)
    if identity in marks[1]:
        return True
    marks[1][identity] = value
    return False


def is_value_of(
    value: EastValue,
    typ: EastType,
    type_ctx: dict[int, EastType] | None = None,
    nodes_visited: _Marks | None = None,
) -> bool:
    """Check if a value conforms to an East type.

    Args:
        value: The value to check
        typ: The East type to validate against
        type_ctx: Internal map from recursive scope id to its wrapper type,
            used to resolve ``ref`` back-references
        nodes_visited: Internal parameter for what the walk met below a
            recursive type, each at its type (``_met``): none is gone into
            twice, so a value that holds itself ends the walk

    Returns:
        True if value matches type, False otherwise
    """
    # Initialize type context if needed
    if type_ctx is None:
        type_ctx = {}

    # Handle Never type
    if typ["type"] == "Never":
        return False

    # Handle primitive types
    if typ["type"] == "Null":
        return value is None or isinstance(value, EastNull)
    if typ["type"] == "Boolean":
        return isinstance(value, bool)
    if typ["type"] == "Integer":
        return isinstance(value, int) and not isinstance(value, bool)
    if typ["type"] == "Float":
        return isinstance(value, float)
    if typ["type"] == "String":
        return isinstance(value, str)
    if typ["type"] == "DateTime":
        return isinstance(value, datetime)
    if typ["type"] == "Blob":
        return isinstance(value, (bytes, bytearray, EastBlob))

    # Handle Vector type — logical element must match and the backing buffer's
    # storage dtype must be valid for that element (a Float vector backed by an
    # int buffer, or a Vector<Integer> matched against Vector<Float>, both fail).
    if typ["type"] == "Vector":
        return (
            isinstance(value, EastVector)
            and value.element_type.type == typ["value"]["type"]
            and dtype_matches_element(value._data.dtype, value.element_type)
        )

    # Handle Matrix type
    if typ["type"] == "Matrix":
        return (
            isinstance(value, EastMatrix)
            and value.element_type.type == typ["value"]["type"]
            and dtype_matches_element(value._data.dtype, value.element_type)
        )

    # A container below a recursive type, met again
    if nodes_visited is not None and typ["type"] in ("Ref", "Array", "Set", "Dict") and _met(nodes_visited, value, typ):
        return True

    # Handle EastRef type
    if typ["type"] == "Ref":
        if not isinstance(value, EastRef):
            return False
        return is_value_of(value.value, typ["value"], type_ctx, nodes_visited)  # type: ignore[typeddict-item]

    # Handle Array type
    if typ["type"] == "Array":
        if not isinstance(value, EastArray):
            return False
        for elem in value:
            if not is_value_of(elem, typ["value"], type_ctx, nodes_visited):  # type: ignore[typeddict-item]
                return False
        return True

    # Handle Set type
    if typ["type"] == "Set":
        if not isinstance(value, EastSet):
            return False
        for elem in value:
            if not is_value_of(elem, typ["value"], type_ctx, nodes_visited):  # type: ignore[typeddict-item]
                return False
        return True

    # Handle Dict type
    if typ["type"] == "Dict":
        if not isinstance(value, EastDict):
            return False
        dict_type = typ["value"]
        for k, v in value.items():
            if not is_value_of(k, dict_type["key"], type_ctx, nodes_visited):
                return False
            if not is_value_of(v, dict_type["value"], type_ctx, nodes_visited):
                return False
        return True

    # Handle Struct type — fields are matched by NAME, not position (the C
    # bridge marshals structs by name, so the validator must too).
    if typ["type"] == "Struct":
        if not is_east_struct(value):
            return False
        type_fields = typ["value"]
        if len(value) != len(type_fields):
            return False
        for field_def in type_fields:
            field_name = field_def["name"]
            if field_name not in value:
                return False
            if not is_value_of(value[field_name], field_def["type"], type_ctx, nodes_visited):
                return False
        return True

    # Handle Variant type
    if typ["type"] == "Variant":
        if not is_east_variant(value):
            return False
        variant_tag = value.type
        variant_value = value.value
        # Find the case type
        cases = typ["value"]
        for case in cases:
            if case["name"] == variant_tag:
                return is_value_of(variant_value, case["type"], type_ctx, nodes_visited)
        return False  # Case not found

    # Handle Recursive type: a wrapper binds its scope id, a ref resolves it.
    if typ["type"] == "Recursive":
        payload = typ["value"]
        if payload.type == "wrapper":
            if nodes_visited is None:
                # A type read back from bytes makes its parts anew at each read,
                # so no mark at one would be met again: its canonical form keeps them
                from east._eastc_bridge import canonicalize_type

                nodes_visited = {}
                typ = canonicalize_type(typ)
                payload = typ["value"]
            type_ctx[payload.value["id"]] = typ
            return is_value_of(value, payload.value["inner"], type_ctx, nodes_visited)

        resolved_type = type_ctx.get(payload.value)
        if resolved_type is None:
            raise ValueError(f"is_value_of: unresolved Recursive ref({payload.value})")

        # A node met again
        if nodes_visited is not None and _met(nodes_visited, value, resolved_type):
            return True

        return is_value_of(value, resolved_type, type_ctx, nodes_visited)

    # Handle Function / AsyncFunction types: function-ish values carry a
    # declared signature (#476), so conformance is declared-type equality —
    # a function value's contents cannot be inspected (#561).
    if typ["type"] in ("Function", "AsyncFunction"):
        declared = _declared_function_type(value)
        if declared is not None:
            return declared == typ
        if getattr(value, "_east_c_handle", None) is not None:
            # A C function value whose declared type is not recorded (a
            # foreign/bind wrapper): the by-pointer pass-through is the
            # caller's contract, exactly as the conversion fast-path treats
            # it — accept rather than refuse what cannot be checked.
            return True
        raise TypeError("JavaScript/Python functions cannot be converted to East functions")

    # Unknown type
    raise NotImplementedError(f"is_value_of not implemented for type: {typ}")


def type_of(value: EastValue, nodes_visited: set[int] | None = None) -> EastType:
    """Infer the East type of a Python value.

    For a variant, the inferred type is a single-case ``VariantType`` — variant
    inference is lossy by nature (the other cases are unknowable from one value).

    Args:
        value: Python value
        nodes_visited: Internal parameter for reference-cycle detection

    Returns:
        East type

    Raises:
        TypeError: If the value's type cannot be inferred (including cyclic refs)
    """
    # Lazy imports to avoid circular dependencies
    from east.types.types import (
        ArrayType,
        BlobType,
        BooleanType,
        DateTimeType,
        DictType,
        FloatType,
        IntegerType,
        MatrixType,
        NullType,
        RefType,
        SetType,
        StringType,
        StructType,
        VariantType,
        VectorType,
    )

    # --- leaf / non-recursing values ---
    if value is None or isinstance(value, EastNull):
        return NullType
    if isinstance(value, bool):
        return BooleanType
    if isinstance(value, int):
        return IntegerType
    if isinstance(value, float):
        return FloatType
    if isinstance(value, str):
        return StringType
    if isinstance(value, (bytes, bytearray)):
        return BlobType
    if isinstance(value, datetime):
        return DateTimeType
    if isinstance(value, EastVector):
        return VectorType(value.element_type)
    if isinstance(value, EastMatrix):
        return MatrixType(value.element_type)
    if isinstance(value, EastArray):
        return ArrayType(value.element_type)
    if isinstance(value, EastSet):
        return SetType(value.element_type)
    if isinstance(value, EastDict):
        return DictType(value.key_type, value.value_type)

    # --- function-ish values: declared-type-first (#476) ---
    # Every east-py function-ish object carries its signature; read it before
    # refusing. An EastFunction declares input/output types directly; a
    # compiled function's handle exposes them; a C function value (a decoded
    # wrapper, a bindable hold) records its declared type on the compiled fn.
    declared = _declared_function_type(value)
    if declared is not None:
        return declared

    # --- recursing / structural values: guard against reference cycles ---
    if nodes_visited is None:
        nodes_visited = set()
    value_id = id(value)
    if value_id in nodes_visited:
        raise TypeError("Cannot infer the type of a cyclic value")
    nodes_visited.add(value_id)
    try:
        if isinstance(value, EastRef):
            # EastRef carries no type at runtime — infer from the contained value
            return RefType(type_of(value.value, nodes_visited))
        if is_east_variant(value):
            return VariantType([(value.type, type_of(value.value, nodes_visited))])
        if isinstance(value, EastStruct):
            return StructType([(key, type_of(val, nodes_visited)) for key, val in value.items()])
        if isinstance(value, dict):
            # Backward compat for plain dicts treated as structs
            return StructType([(key, type_of(val, nodes_visited)) for key, val in value.items()])
        if callable(value):
            raise TypeError(f"Cannot infer type of callable {value}")
        raise TypeError(f"Cannot infer type of {type(value).__name__}")
    finally:
        nodes_visited.discard(value_id)


# =============================================================================
# Exports
# =============================================================================

