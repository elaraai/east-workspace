#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""``no-comparison-by-json-text``: ``json.dumps(a) == json.dumps(b)`` compares
two texts, not two values. ``json.dumps`` raises on a decoded East value — a
variant, an array, a dict, a set — and on a ``datetime`` and ``bytes``; for
plain data its text differs with the order a dict's keys were set in, so two
equal values compare unequal, and is the same for a tuple and a list and for
the keys ``1`` and ``"1"``, so two unequal values compare equal.
``equal_for(T)`` compares two East values as East defines equality, and ``==``
compares plain python data by value.

The rule reads the comparison as it is written: both sides a call of the
standard library's ``json.dumps``, under whatever name the module imported it.
Python has no ``const``, so a text bound to a name is not followed (the
TypeScript rule of the same name follows a ``const``). A text held against a
string written out checks the text itself and is not flagged.
"""

from __future__ import annotations

import ast

from east.diagnostics.types import Body, Context

MESSAGE = ("two values are compared by their JSON text: json.dumps raises on a decoded East value, a "
           "datetime and bytes, and for plain data its text differs with the order a dict's keys were set "
           'in and is the same for a tuple and a list, and for the keys 1 and "1". Compare East values '
           "with equal_for(T)(a, b), and plain python data with ==, which compares it by value")

_EQUALITY = (ast.Eq, ast.NotEq)


class NoComparisonByJsonText:
    name = "no-comparison-by-json-text"
    code = 27
    category = "warning"
    description = ("No == / != between json.dumps of two values — equal_for(T) for East values, "
                   "== for plain python data.")

    def check(self, body: Body, ctx: Context) -> None:
        # Read once over the whole module, a body's code included: the
        # comparison is the same wherever it is written.
        del body, ctx

    def check_module(self, ctx: Context) -> None:
        for node in ast.walk(ctx.tree):
            if not isinstance(node, ast.Compare):
                continue
            operands = [node.left, *node.comparators]
            if any(isinstance(op, _EQUALITY) and _is_json_text(left, ctx) and _is_json_text(right, ctx)
                   for op, left, right in zip(node.ops, operands[:-1], operands[1:], strict=True)):
                ctx.report(node, self, MESSAGE)


def _is_json_text(node: ast.AST, ctx: Context) -> bool:
    """A call of the standard library's ``json.dumps``: ``json.dumps(…)`` on
    the module as it was imported (``import json``, ``import json as j``), or
    the function imported by name (``from json import dumps``)."""
    if not isinstance(node, ast.Call):
        return False
    func = node.func
    if isinstance(func, ast.Attribute):
        return (func.attr == "dumps" and isinstance(func.value, ast.Name)
                and ctx.imports.get(func.value.id) == "json")
    return isinstance(func, ast.Name) and ctx.from_imports.get(func.id) == ("json", "dumps")
