#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
# ruff: noqa
"""East's equality for East values and python's for plain data; a text held
against a string written out, a text that is not JSON's, and a ``dumps`` that
is not the standard library's."""
import json

from east import IntegerType, StringType, StructType, coerce_to, equal_for

Point = StructType([("x", IntegerType), ("label", StringType)])
left = {"x": 1, "label": "a"}
right = {"label": "a", "x": 1}

same_east = equal_for(Point)(coerce_to(left, Point), coerce_to(right, Point))
same_python = left == right
written = json.dumps([2, 3]) == "[2, 3]"
received = "[2, 3]"
sent = json.dumps([2, 3]) == received
sized = len(json.dumps(left)) == len(json.dumps(right))
ordered = json.dumps(left) < json.dumps(right)


class Printer:
    def dumps(self, value):
        return repr(value)


printer = Printer()
printed = printer.dumps(left) == printer.dumps(right)


def dumps(value):
    return str(value)


local = dumps(left) == dumps(right)
