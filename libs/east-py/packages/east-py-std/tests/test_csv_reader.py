#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""Streaming CSV reader tests — Python bridge and platform functions."""

import gc
import locale
import tracemalloc
from datetime import UTC, datetime

import pytest
from east import East
from east.serialization.csv import CsvParseConfigType, csv_parse_config
from east.serialization.csv_reader import CsvReader, CsvReadError
from east.types.types import (
    DateTimeType,
    FloatType,
    IntegerType,
    OptionType,
    StringType,
    StructType,
)

from east_py_std import (
    csv_close,
    csv_more,
    csv_next,
    csv_open,
    csv_open_text,
    platform,
)

INT_ROW = StructType([("v", IntegerType)])
FLT_ROW = StructType([("v", FloatType)])
STR_ROW = StructType([("v", StringType)])
DT_ROW = StructType([("v", DateTimeType)])
OPT_PAIR = StructType([("a", OptionType(StringType)), ("b", OptionType(StringType))])
OPT_OTHER = StructType([("a", OptionType(IntegerType)), ("b", OptionType(IntegerType))])


def test_empty_file_handling_with_and_without_header(tmp_path):
    empty = tmp_path / "empty.csv"
    empty.write_bytes(b"")

    with pytest.raises(CsvReadError, match=r"^CSV error: empty input \(no header row\)$"):
        CsvReader.open_file(STR_ROW, str(empty))

    cfg = csv_parse_config(has_header=False)
    reader = CsvReader.open_file(STR_ROW, str(empty), cfg)
    try:
        assert reader.more() is False
        with pytest.raises(CsvReadError, match=r"^the reader is exhausted$"):
            reader.next(STR_ROW)
    finally:
        reader.close()


def test_directory_open_fails(tmp_path):
    with pytest.raises(OSError):
        CsvReader.open_file(STR_ROW, str(tmp_path))


def test_escape_char_differs_from_quote_char():
    row = StructType([("a", StringType), ("b", StringType)])
    cfg = csv_parse_config(escape_char="\\")
    reader = CsvReader.open_text(row, 'a,b\n"foo\\\\",bar\n"foo\\"",baz\n', cfg)
    try:
        rows = []
        while reader.more():
            rows.append(reader.next(row))
    finally:
        reader.close()
    assert [(r["a"], r["b"]) for r in rows] == [("foo\\", "bar"), ('foo"', "baz")]


def test_refuses_invalid_utf8_including_split_sequence(tmp_path):
    path = tmp_path / "bad.csv"
    for raw in (b"\xff", b"\xc0\x80", b"\xed\xa0\x80", b"\xc2a\x80"):
        path.write_bytes(b"v\n" + raw + b"\n")
        reader = CsvReader.open_file(STR_ROW, str(path))
        try:
            assert reader.more() is True
            with pytest.raises(CsvReadError, match=r"^CSV error: invalid UTF-8 at row 1, column 0$"):
                reader.next(STR_ROW)
        finally:
            reader.close()


def test_row_type_mismatch_does_not_consume_pending_row():
    reader = CsvReader.open_text(OPT_PAIR, "a,b\nhello,world\n")
    try:
        assert reader.more() is True
        with pytest.raises(CsvReadError, match=r"^expected row type .*, got "):
            reader.next(OPT_OTHER)
        # Row is still available for the right type.
        row = reader.next(OPT_PAIR)
        assert row["a"].type == "some"
        assert row["a"].value == "hello"
        assert reader.more() is False
    finally:
        reader.close()


def test_datetime_utc_and_bounds():
    reader = CsvReader.open_text(
        DT_ROW, "v\n2024-01-15T10:30:00\n2024-01-15T12:30:00+02:00\n0001-01-01T00:00:00.000Z\n"
    )
    try:
        got = []
        while reader.more():
            got.append(reader.next(DT_ROW)["v"])
    finally:
        reader.close()
    assert got == [
        datetime(2024, 1, 15, 10, 30, 0, tzinfo=UTC),
        datetime(2024, 1, 15, 10, 30, 0, tzinfo=UTC),
        datetime(1, 1, 1, 0, 0, 0, tzinfo=UTC),
    ]

    for bad in ("2024-02-30T00:00:00Z", "0001-01-01T00:00:00+02:00", "9999-12-31T23:59:59-02:00"):
        reader = CsvReader.open_text(DT_ROW, f"v\n{bad}\n")
        try:
            with pytest.raises(CsvReadError, match="expected ISO 8601 date"):
                reader.next(DT_ROW)
        finally:
            reader.close()


def test_floats_under_comma_decimal_locale():
    chosen = None
    for name in ("de_DE.UTF-8", "de_DE.utf8", "de_DE", "fr_FR.UTF-8", "de-DE"):
        try:
            locale.setlocale(locale.LC_NUMERIC, name)
        except locale.Error:
            continue
        chosen = name
        break
    if chosen is None or locale.localeconv()["decimal_point"] != ",":
        pytest.skip("no comma-decimal locale on this host")
    try:
        r = CsvReader.open_text(FLT_ROW, "v\n1.5\n2.25\n")
        try:
            assert [r.next(FLT_ROW)["v"], r.next(FLT_ROW)["v"]] == [1.5, 2.25]
        finally:
            r.close()
        r2 = CsvReader.open_text(FLT_ROW, 'v\n"1,5"\n')
        try:
            with pytest.raises(CsvReadError, match="expected float, got '1,5'"):
                r2.next(FLT_ROW)
        finally:
            r2.close()
    finally:
        locale.setlocale(locale.LC_NUMERIC, "C")


def test_platform_functions_in_east_body_and_direct_python(tmp_path):
    row = StructType([("id", IntegerType), ("name", StringType)])
    path = tmp_path / "people.csv"
    path.write_text("id,name\n10,Alice\n20,Bob\n", encoding="utf-8")

    # Direct Python via factory
    h = csv_open(None, row)(str(path))
    read = csv_next(None, row)
    direct_rows = []
    while csv_more(h):
        direct_rows.append(read(h))
    csv_close(h)
    assert [(r["id"], r["name"]) for r in direct_rows] == [(10, "Alice"), (20, "Bob")]

    # Inside an East.function body compiled with east_py_std.platform
    def sum_csv(b, p):
        cfg = b.const(csv_parse_config(), CsvParseConfigType)
        handle = b.let(csv_open(row, p, cfg))
        total = b.let(0)
        b.while_(csv_more(handle), lambda b: b.assign(total, total + csv_next(row, handle)["id"]))
        b.do(csv_close(handle))
        return total

    fn = East.function([StringType], IntegerType, sum_csv)
    assert East.compile(fn, platform=platform)(str(path)) == 30

    # csv_open_text in East body
    def sum_text(b, txt):
        cfg = b.const(csv_parse_config(), CsvParseConfigType)
        handle = b.let(csv_open_text(row, txt, cfg))
        total = b.let(0)
        b.while_(csv_more(handle), lambda b: b.assign(total, total + csv_next(row, handle)["id"]))
        b.do(csv_close(handle))
        return total

    fn_text = East.function([StringType], IntegerType, sum_text)
    assert East.compile(fn_text, platform=platform)("id,name\n1,a\n2,b\n3,c\n") == 6


def test_retention_does_not_track_file_size(tmp_path):
    row = StructType([("id", IntegerType), ("name", StringType)])

    def retained_for(n_rows: int) -> tuple[int, int]:
        path = tmp_path / f"rows-{n_rows}.csv"
        lines = ["id,name"] + [f"{i},row-{i}" for i in range(n_rows)]
        path.write_text("\n".join(lines) + "\n", encoding="utf-8")
        gc.collect()
        tracemalloc.start()
        reader = CsvReader.open_file(row, str(path))
        count = 0
        total = 0
        try:
            while reader.more():
                total += reader.next(row)["id"]
                count += 1
        finally:
            reader.close()
        gc.collect()
        held = tracemalloc.get_traced_memory()[0]
        tracemalloc.stop()
        assert count == n_rows
        assert total == (n_rows - 1) * n_rows // 2
        return held, path.stat().st_size

    small, small_size = retained_for(50_000)
    large, large_size = retained_for(200_000)
    assert large_size > small_size * 3
    assert large < small * 2, (
        f"retention tracked the file: {small} bytes for {small_size}, "
        f"{large} bytes for {large_size}"
    )


def test_encode_csv_preserves_embedded_nul_and_raises_specific_error():
    from east.serialization.csv import csv_serialize_config, decode_csv_for, encode_csv_for
    from east.types.types import ArrayType

    two_str = StructType([("a", StringType), ("b", StringType)])
    arr_type = ArrayType(two_str)
    encoded = encode_csv_for(arr_type)([{"a": "x\x00y", "b": "z"}])
    assert encoded == b"a,b\r\nx\x00y,z"
    decoded = decode_csv_for(arr_type)(encoded)
    assert [(r["a"], r["b"]) for r in decoded] == [("x\x00y", "z")]

    bad_cfg = csv_serialize_config(delimiter="")
    with pytest.raises(ValueError, match="delimiter must be a single ASCII character"):
        encode_csv_for(arr_type, bad_cfg)([{"a": "x", "b": "y"}])

    with pytest.raises(TypeError):
        decode_csv_for(arr_type)(None)  # type: ignore[arg-type]
