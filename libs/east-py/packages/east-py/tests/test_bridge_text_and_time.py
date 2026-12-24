#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""What crosses the bridge to east-c and back is what was given: an error's
message whole, text well formed, a datetime to the millisecond."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta, timezone

import pytest
from east.serialization._beast2_eastc import _write_unit_result, beast2_auto_to_east_text

from east import DateTimeType, DictType, East, IntegerType, StringType
from east.runtime.errors import EastError
from east.serialization.east_printer import print_east
from east.types.values import EastDict

EPOCH = datetime(1970, 1, 1, tzinfo=UTC)


class Unprintable(Exception):
    def __str__(self):
        raise ValueError("no text")


# What a python platform function raises, and what an East program reads of it.
RAISED = {
    "plain": (ValueError("plain"), "plain"),
    "empty": (ValueError(""), ""),
    "a NUL": (ValueError("a\0b"), "a\0b"),
    "accents": (ValueError("é\U0001f600"), "é\U0001f600"),
    "half a pair": (ValueError("a\ud83db"), "a\ufffdb"),
    "a pair in halves": (ValueError("\ud83d\ude00"), "\U0001f600"),
    "a file name that is not UTF-8": (OSError("no such file: \udcff.txt"), "no such file: \ufffd.txt"),
    "no text at all": (Unprintable(), "Unprintable"),
}


@East.platform_function(inputs=[StringType], output=IntegerType)
def raises(which):
    raise RAISED[which][0]


def _caught(b, which):
    out = b.let("not raised", StringType)
    b.try_(lambda b: b.do(raises(which))).catch(lambda b, message, stack: b.assign(out, message))
    return out


@pytest.mark.parametrize("which", RAISED)
def test_what_a_platform_function_raises_reaches_the_program_and_the_caller(which):
    platform = [raises.east_platform_function]
    said = RAISED[which][1]
    assert East.compile(East.function([StringType], StringType, _caught), platform=platform)(which) == said
    uncaught = East.compile(East.function([StringType], IntegerType, lambda b, w: raises(w)), platform=platform)
    with pytest.raises(EastError) as error:
        uncaught(which)
    assert error.value.message == said


@pytest.mark.parametrize("text", ["plain", "", "a\0b", "\0", "é\0\U0001f600"])
def test_an_east_error_is_raised_with_its_whole_message(text):
    fails = East.compile(East.function([StringType], IntegerType, lambda b, m: b.error(m)))
    with pytest.raises(EastError) as error:
        fails(text)
    assert error.value.message == text


@pytest.mark.parametrize("status", ["failed", "conflict", "refused"])
@pytest.mark.parametrize(("message", "written"), [("plain", "plain"), ("a\0b", "a\0b"), ("a\ud83db", "a\ufffdb")])
def test_a_units_failure_is_written_with_its_whole_message(message, written, status, tmp_path):
    outcome = {"status": status, "message": message, "locations": [], "job": 3, "refusal": "$external"}
    step = {"timings": {"load": 0.0, "compile": 0.0, "execute": 0.0, "output": 0.0}, "unchanged": []}
    _write_unit_result(tmp_path / "result.beast2", outcome, [step], 0)
    result = beast2_auto_to_east_text((tmp_path / "result.beast2").read_bytes())
    assert print_east(written, StringType) in result


@pytest.mark.parametrize("key", ["plain", "a\0b", "é" * 700])
def test_a_missing_key_is_named_whole(key):
    counts = EastDict(StringType, IntegerType, {"k": 1})
    get = East.compile(East.function(
        [DictType(StringType, IntegerType), StringType], IntegerType, lambda b, d, k: d.get(k)))
    with pytest.raises(EastError) as error:
        get(counts, key)
    assert error.value.message == f'Dict does not contain key "{key}"'
    with pytest.raises(KeyError) as missing:
        counts[key]
    assert missing.value.args[0] == f'Dict does not contain key "{key}"'


@pytest.mark.parametrize(("given", "held"), [
    ("a\ud83db", "a\ufffdb"), ("\ude00", "\ufffd"), ("\ud83d\ude00", "\U0001f600"), ("\ud83d\ud83d\ude00", "\ufffd\U0001f600"),
])
def test_text_crosses_well_formed(given, held):
    same = East.compile(East.function([StringType], StringType, lambda b, s: s))
    length = East.compile(East.function([StringType], IntegerType, lambda b, s: s.length()))
    assert same(given) == held
    assert length(given) == length(held)


def test_a_datetime_crosses_to_the_millisecond():
    millis = East.compile(East.function([DateTimeType], IntegerType, lambda b, d: d.to_epoch_milliseconds()))
    same = East.compile(East.function([DateTimeType], DateTimeType, lambda b, d: d))
    # A step prime to every unit, over the years a datetime holds: a float of
    # seconds, a thousand times over, lost a millisecond of about one in a
    # hundred of these before 1970.
    first, last = -62135596800000, 253402300799999
    for ms in [first, -268103635492, -1, 0, 1, 999, 1700000000001, last, *range(first, last, 63_113_904_031)]:
        when = EPOCH + timedelta(milliseconds=ms)
        assert millis(when) == ms
        assert same(when) == when


def test_a_datetime_finer_than_a_millisecond_falls_in_the_one_it_is_in():
    millis = East.compile(East.function([DateTimeType], IntegerType, lambda b, d: d.to_epoch_milliseconds()))
    for ms in (-1500, -1, 0, 1, 1700000000001):
        assert millis(EPOCH + timedelta(milliseconds=ms, microseconds=999)) == ms


def test_a_datetime_of_another_zone_is_the_same_instant():
    millis = East.compile(East.function([DateTimeType], IntegerType, lambda b, d: d.to_epoch_milliseconds()))
    when = datetime(1961, 6, 26, 22, 46, 4, 509000, tzinfo=timezone(timedelta(hours=9, minutes=30)))
    assert millis(when) == (when - EPOCH) // timedelta(milliseconds=1)
    local = datetime(2024, 7, 1, 12, 0, 0, 1000)
    assert millis(local) == round(local.timestamp() * 1000)
