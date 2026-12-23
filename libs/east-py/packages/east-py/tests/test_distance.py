#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""``distance_for`` and ``East.distance`` (issue #2029).

The distance itself is east-c's ``Distance`` builtin, and the Distance suite
of the compliance corpus holds it to the float TypeScript gives, type by type
and measure by measure. These tests pin python's own part: plain python
values and East values reach the builtin under the declared type, the measure
defaults to ``normalized`` and a value that is no measure is refused by name,
and a function body builds the builtin, compiles to the same float and prints
as it was written.

Each expected float is written as the sum it is.
"""

import math
from datetime import UTC, datetime, timedelta

import pytest

from east import (
    ArrayType,
    BlobType,
    BooleanType,
    DateTimeType,
    DictType,
    DistanceMeasureType,
    East,
    EastArray,
    EastBlob,
    EastDict,
    EastSet,
    FloatType,
    IntegerType,
    OptionType,
    SetType,
    StringType,
    StructType,
    VariantType,
    distance_for,
    none,
    some,
    variant,
)
from east.codegen import to_python_source

ORDER = StructType([("sku", StringType), ("quantity", IntegerType), ("price", FloatType), ("shipped", BooleanType)])
BEFORE = {"sku": "A-1", "quantity": 1, "price": 9.5, "shipped": False}
AFTER = {"sku": "A-1", "quantity": 2, "price": 9.5, "shipped": False}

MAX = variant("max", None)
L1 = variant("l1", None)
L2 = variant("l2", None)


# ── the host function ──────────────────────────────────────────────────────


def test_the_measure_is_normalized_when_none_is_given():
    # One field of four differs: |1 - 2| / (1 + 1 + 2), and the mean of the four
    assert distance_for(ORDER)(BEFORE, AFTER) == 0.25 / 4
    assert distance_for(ORDER, variant("normalized", None))(BEFORE, AFTER) == 0.25 / 4
    assert East.distance(ORDER, BEFORE, AFTER) == 0.25 / 4


def test_each_measure_of_one_pair():
    before = [1.5, 2.0, 4.0]
    after = [1.0, 2.0, 6.0]
    floats = ArrayType(FloatType)
    # |1.5 - 1| / (1 + 1.5 + 1) and |4 - 6| / (1 + 4 + 6), of three elements
    assert distance_for(floats)(before, after) == (1 / 7 + 2 / 11) / 3
    # The largest difference of any one: |1.5 - 1| / 1.5 and |4 - 6| / 6 are both a third
    assert distance_for(floats, MAX)(before, after) == 2 / 6
    assert distance_for(floats, L1)(before, after) == 2.5
    assert distance_for(floats, L2)(before, after) == math.sqrt(0.25 + 4.0)
    for measure in (None, MAX, L1, L2):
        assert East.distance(floats, before, after, measure) == distance_for(floats, measure)(before, after)


def test_equal_values_are_not_apart_and_the_distance_is_the_same_both_ways():
    integers = ArrayType(IntegerType)
    for measure in (None, MAX, L1, L2):
        distance = distance_for(integers, measure)
        assert distance([1, 2, 3], [1, 2, 3]) == 0.0
        assert distance([1, 2, 3], [1, 5]) == distance([1, 5], [1, 2, 3])
    # The 2 taken out and 3 changed to 5: 1 + |3 - 5| / (1 + 3 + 5), of three
    assert distance_for(integers)([1, 2, 3], [1, 5]) == (1 + 2 / 9) / 3
    assert distance_for(FloatType)(0.0, -0.0) == 0.0
    assert distance_for(FloatType)(math.nan, math.nan) == 0.0


def test_plain_python_values_of_every_kind_reach_the_builtin():
    assert distance_for(StringType)("kitten", "sitting") == 3 / 7
    assert distance_for(StringType, L1)("kitten", "sitting") == 3.0
    assert distance_for(BooleanType)(True, False) == 1.0
    assert distance_for(IntegerType)(10, 4) == 6 / 15
    # The two ends of an integer: the difference is taken whole before it is a float
    assert distance_for(IntegerType, L1)(-(2**63), 2**63 - 1) == 2.0**64
    assert distance_for(FloatType, L1)(math.nan, 1.0) == math.inf
    # The milliseconds between the two alone, half at a day: 2000 / (86,400,000 + 2000)
    early = datetime.fromtimestamp(1, UTC)
    late = datetime.fromtimestamp(3, UTC)
    assert distance_for(DateTimeType)(early, late) == 2000 / 86_402_000
    assert distance_for(DateTimeType, L1)(early, late) == 2000.0
    assert distance_for(BlobType)(bytes([1, 2, 3]), bytes([1, 9, 3, 4])) == 0.5
    assert distance_for(SetType(IntegerType))({1, 2, 3}, {2, 3, 4}) == 0.5
    prices = DictType(StringType, FloatType)
    # |2 - 4| / (1 + 2 + 4) at a key in both and one key in one only, over three keys
    assert distance_for(prices)({"a": 1.0, "b": 2.0}, {"a": 1.0, "b": 4.0, "c": 9.0}) == (2 / 7 + 1) / 3
    shape = VariantType([("circle", FloatType), ("square", FloatType)])
    assert distance_for(shape)(variant("circle", 1.0), variant("square", 1.0)) == 1.0
    # Two of one case are half as far apart as what they hold: |1 - 3| / (1 + 1 + 3)
    assert distance_for(shape)(variant("circle", 1.0), variant("circle", 3.0)) == 0.5 * (2 / 5)
    assert distance_for(OptionType(FloatType))(some(1.0), none) == 1.0


def test_the_same_gap_between_two_datetimes_is_the_same_distance_in_any_year():
    distance = distance_for(DateTimeType)
    day = timedelta(days=1)
    # Two days: across 1970, where a distance weighed against the epoch would
    # have them 1 apart, and in 1900, 2026 and 2099
    for start in (datetime(1969, 12, 31, tzinfo=UTC), datetime(1900, 1, 1, tzinfo=UTC),
                  datetime(2026, 1, 1, tzinfo=UTC), datetime(2099, 12, 30, tzinfo=UTC)):
        assert distance(start, start + 2 * day) == 2 / 3
        assert distance(start + 2 * day, start) == 2 / 3
        assert distance_for(DateTimeType, MAX)(start, start + 2 * day) == 1.0
        assert distance_for(DateTimeType, L2)(start, start + 2 * day) == 172_800_000.0
    noon = datetime(2026, 1, 1, 12, tzinfo=UTC)
    assert distance(noon, noon) == 0.0
    assert distance(noon, noon + timedelta(hours=1)) == 0.04
    assert distance(noon, noon + day) == 0.5
    assert distance(noon, noon + 7 * day) == 0.875
    assert distance(noon, noon + 365 * day) == 365 / 366


def test_east_values_give_what_plain_values_give():
    assert distance_for(ArrayType(IntegerType))(
        EastArray(IntegerType, [1, 2, 3]), EastArray(IntegerType, [1, 5])) == (1 + 2 / 9) / 3
    assert distance_for(SetType(IntegerType))(
        EastSet(IntegerType, [1, 2, 3]), EastSet(IntegerType, [2, 3, 4])) == 0.5
    assert distance_for(DictType(StringType, FloatType))(
        EastDict(StringType, FloatType, {"a": 1.0, "b": 2.0}),
        EastDict(StringType, FloatType, {"a": 1.0, "b": 4.0, "c": 9.0})) == (2 / 7 + 1) / 3
    assert distance_for(BlobType)(EastBlob(bytes([1, 2, 3])), EastBlob(bytes([1, 9, 3, 4]))) == 0.5


def test_a_value_that_is_no_measure_is_refused_by_name():
    with pytest.raises(TypeError, match="Distance argument 2"):
        distance_for(IntegerType, variant("cosine", None))(1, 2)
    with pytest.raises(TypeError, match="Distance argument 2"):
        East.distance(IntegerType, 1, 2, "max")


def test_a_value_of_another_type_is_refused_by_name():
    with pytest.raises(TypeError, match="Distance argument 1"):
        distance_for(IntegerType)(1, "2")


# ── in a function body ─────────────────────────────────────────────────────


def test_a_function_body_builds_the_builtin_and_compiles_to_the_same_float():
    similarity = East.function([ORDER, ORDER], FloatType, lambda _b, x, y: East.value(1.0) - East.distance(ORDER, x, y))
    assert similarity(BEFORE, AFTER) == 1.0 - 0.25 / 4
    assert East.compile(similarity)(BEFORE, AFTER) == 1.0 - distance_for(ORDER)(BEFORE, AFTER)

    within = East.function(
        [ArrayType(FloatType), ArrayType(FloatType)], BooleanType,
        lambda _b, x, y: East.distance(ArrayType(FloatType), x, y, MAX) <= 1e-9)
    assert within([1.0, 2.0, 3.0], [1.0, 2.0, 3.0000000001]) is True
    assert within([1.0, 2.0, 3.0], [1.0, 2.0, 3.1]) is False


def test_the_measure_may_be_an_input_of_the_function():
    by = East.function(
        [IntegerType, IntegerType, DistanceMeasureType], FloatType,
        lambda _b, x, y, measure: East.distance(IntegerType, x, y, measure))
    assert by(10, 4, variant("normalized", None)) == 6 / 15
    assert by(10, 4, MAX) == 1.0
    assert by(10, 4, L1) == 6.0
    assert by(10, 4, L2) == 6.0


def test_a_function_prints_as_it_was_written():
    similarity = East.function([ORDER, ORDER], FloatType, lambda _b, x, y: East.distance(ORDER, x, y, L2))
    source = to_python_source(similarity)
    assert "East.distance(" in source
    assert "East.builtin(" not in source
