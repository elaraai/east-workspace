#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""``StructExpression`` — TS ``StructExpr`` (``libs/east/src/expr/struct.ts``)."""

from __future__ import annotations

import keyword
from typing import Any

from east.expression.errors import ExpressionError, _trace_bail
from east.expression.expr.base import Expression
from east.expression.location import location_id as _loc_id
from east.ir.builders import ir_get_field

#: What every expression's own code reads off an expression: its IR node and
#: its East type. A struct field of one of these names is read as an item
#: (``s["ir"]``); as an attribute the name stays the expression's.
_SLOTS = frozenset(Expression.__slots__)


def attribute_reads_field(name: str) -> bool:
    """Whether ``s.<name>`` reads the field ``name`` of a struct that has one.

    It does for a python name that is not private and is not one of the two
    an expression keeps for itself (``ir``, ``east_type``). Any other field
    is read as an item, ``s["<name>"]``, which reads every field whatever it
    is called. The printer (``east.codegen.printer``) spells a field read by
    this, so what it prints reads the field it means.
    """
    return (name.isidentifier() and not keyword.iskeyword(name)
            and not name.startswith("_") and name not in _SLOTS)


class StructExpression(Expression):
    """A Struct-typed expression: its fields are attributes (``s.name``),
    items (``s["name"]``) or :meth:`field` calls, exactly as the TypeScript
    ``StructExpr`` defines one property per field. A field WINS over a
    same-named method, as the TypeScript property does over its prototype's,
    so ``keys``, ``field`` and the comparisons (``equals``, ``lt``, ``gte``, …)
    are ordinary column names: on a struct with a field ``lt``, ``s.lt`` is
    the field, and ``<`` is the comparison. An item reads any field, the two
    names an expression keeps for itself (``ir``, ``east_type``) among them."""

    __slots__ = ()
    _kind = "Struct"

    def field(self, name: str) -> Expression:
        """Access a struct field (also available as attribute / item access)."""
        for f in self.east_type.value:
            if f["name"] == name:
                out_t = f["type"]
                return self._expr(ir_get_field(out_t, name, self.ir, _loc_id()), out_t)
        available = ", ".join(f["name"] for f in self.east_type.value)
        raise ExpressionError(f"struct has no field '{name}' (available: {available})")

    def keys(self) -> list[str]:
        """This struct's field names, so ``{**s, "i": s.i + 1}`` works.

        Python's dict unpacking asks a mapping for ``keys()`` and then indexes
        it, both of which a Struct-typed expression can answer. That makes the
        "change one field, keep the rest" spelling — the loop body's ``else``
        branch — the same on the traced and the eager paths. A struct with a
        field named ``keys`` has no such method (the field wins), so python
        cannot unpack one: name its fields instead.
        """
        return [f["name"] for f in self.east_type.value]

    def __getattribute__(self, name: str) -> Any:
        """A struct FIELD wins over a same-named method.

        Normal lookup finds the method first, so without this a field named
        ``keys``, ``field`` or ``lt`` would be unreachable as an attribute —
        and the failure opaque. The name-set test runs first and is a single
        frozenset hit, so the hot internal accesses (``self.ir``,
        ``self.east_type``) skip the type probe entirely.
        """
        if name in _PUBLIC:
            for f in object.__getattribute__(self, "east_type").value:
                if f["name"] == name:
                    return StructExpression.field(self, name)
        return object.__getattribute__(self, name)

    # Each way to a field (the attribute above, a missing attribute and an item
    # below) reaches :meth:`field` through the class, never through
    # ``self.field``: on a struct with a field named ``field`` that attribute
    # is the field (#2031).

    def __getattr__(self, name: str) -> Any:
        if name.startswith("__") and name.endswith("__"):
            raise AttributeError(name)
        if name.startswith("_east"):
            # Internal capability probes (`getattr(x, "_east_c_paged", None)`
            # and friends) must see a missing attribute, not a trace error.
            raise AttributeError(name)
        return StructExpression.field(self, name)

    def __getitem__(self, name: Any) -> Expression:
        if not isinstance(name, str):
            raise _trace_bail(f"[{name!r}] indexing")
        return StructExpression.field(self, name)


#: The public names of the class a struct FIELD takes over: every one, read
#: from the class, so a method added to it or to ``Expression`` is covered.
_PUBLIC = frozenset(n for n in dir(StructExpression) if not n.startswith("_")) - _SLOTS
