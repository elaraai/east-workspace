#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
# ruff: noqa
"""Two values compared by their JSON text."""
import json
import json as j
from json import dumps
from json import dumps as to_text

from east import IntegerType, StringType, StructType

Point = StructType([("x", IntegerType), ("label", StringType)])
left = {"x": 1, "label": "a"}
right = {"label": "a", "x": 1}

same = json.dumps(left) == json.dumps(right)  # expect: no-comparison-by-json-text
differ = json.dumps(left, sort_keys=True) != json.dumps(right, sort_keys=True)  # expect: no-comparison-by-json-text
aliased = j.dumps(left) == to_text(right)  # expect: no-comparison-by-json-text
chained = dumps(left) == dumps(right) == dumps(left)  # expect: no-comparison-by-json-text


def unchanged(before, after):
    return json.dumps(before) == json.dumps(after)  # expect: no-comparison-by-json-text


assert json.dumps([left]) != json.dumps([right])  # expect: no-comparison-by-json-text
