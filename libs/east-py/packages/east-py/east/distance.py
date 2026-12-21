#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""The distance between two East values.

``distance_for`` is python's ``distanceFor`` (``libs/east/src/distance.ts``):
how far apart two values of one type are, as a float that is never negative
and never NaN. It runs east-c's ``Distance`` builtin, so python gives the
float every runtime gives and holds no copy of the rules.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

from east.types.types import EastType, FloatType, NullType, VariantType
from east.types.values import EastVariant, _call_builtin, east_null

#: The measure a distance is taken by: ``normalized`` (from 0 to 1, so
#: ``1 - distance`` is a similarity), ``max`` (the largest difference of any
#: one part, for a comparison to a tolerance), ``l1`` (the sum of the
#: differences) or ``l2`` (the root of the sum of their squares). The cases
#: are TypeScript's ``DistanceMeasureType``, the ``Distance`` builtin's third
#: input.
DistanceMeasureType = VariantType([
    ("normalized", NullType),
    ("max", NullType),
    ("l1", NullType),
    ("l2", NullType),
])

_NORMALIZED: EastVariant = EastVariant("normalized", east_null)


def measure_or_normalized(measure: Any) -> Any:
    """The measure given, or ``normalized`` for ``None``."""
    return _NORMALIZED if measure is None else measure


def distance_for(type_val: EastType, measure: EastVariant | None = None) -> Callable[[Any, Any], float]:
    """Build the distance between two values of a type.

    Two values ``equal_for`` finds equal are at distance 0, and so are ``0.0``
    and ``-0.0``; the distance from ``x`` to ``y`` is the one from ``y`` to
    ``x``. What each type comes to by each measure is TypeScript's
    ``distanceFor`` table: east-c computes it, to the same float.

    Args:
        type_val: The East type of both values.
        measure: A ``DistanceMeasureType`` value, such as
            ``variant("max", None)``; ``normalized`` when not given.

    Returns:
        A function of two values of ``type_val`` giving their distance.

    Example:
        >>> Order = StructType([("sku", StringType), ("quantity", IntegerType)])
        >>> distance = distance_for(Order)
        >>> distance({"sku": "A-1", "quantity": 1}, {"sku": "A-1", "quantity": 2})
        0.125
        >>> within = distance_for(ArrayType(FloatType), variant("max", None))
        >>> within([1.0, 2.0], [1.0, 2.0000000001]) <= 1e-9
        True
    """
    by = measure_or_normalized(measure)

    def distance(x: Any, y: Any) -> float:
        return _call_builtin("Distance", [type_val], [x, y, by], FloatType)

    return distance


__all__ = ["DistanceMeasureType", "distance_for"]
