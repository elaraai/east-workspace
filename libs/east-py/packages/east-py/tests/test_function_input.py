#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""A function that python reads: called on a thread of the host's own, and by a
project's own platform function."""

from concurrent.futures import ThreadPoolExecutor

import pytest

from east import BlobType, BooleanType, East, EastBlob, FunctionType, IntegerType, StringType
from east.runtime.errors import EastError
from east.serialization.beast2 import decode_beast2_with_header_for, encode_beast2_with_header_for

FT = FunctionType([IntegerType], IntegerType)
Greet = FunctionType([BooleanType, StringType], StringType)


def test_a_function_read_on_a_thread_of_the_host_computes():
    data = encode_beast2_with_header_for(FT)(East.function([IntegerType], IntegerType, lambda _b, x: x + 40))
    read = decode_beast2_with_header_for(FT)
    calls = East.compile(East.function([FT], IntegerType, lambda _b, f: f(1)), platform=[])
    assert read(data)(1) == 41

    def on_a_thread() -> tuple[int, int]:
        function = read(data)
        return calls(function), function(1)

    with ThreadPoolExecutor(max_workers=1) as pool:
        assert pool.submit(on_a_thread).result() == (41, 41)


@East.platform_function(inputs=[StringType], output=StringType, name="test.title")
def title(name):
    return name.title()


@East.platform_function(inputs=[BlobType, BooleanType], output=StringType, name="test.by_decode_beast")
def by_decode_beast(data, asks):
    return data.decode_beast(Greet, "v2")(asks, "ada")


@East.platform_function(inputs=[BlobType, BooleanType], output=StringType, name="test.by_the_reader")
def by_the_reader(data, asks):
    return decode_beast2_with_header_for(Greet)(data.data)(asks, "ada")


@pytest.mark.parametrize("reads", [by_decode_beast, by_the_reader])
def test_one_that_a_platform_function_reads_can_only_calculate(reads):
    platform = [title.east_platform_function, reads.east_platform_function]
    greeting = East.compile(East.function([BooleanType, StringType], StringType, lambda _b, asks, name: East.if_else(
        asks, title(name), name)), platform=platform)
    assert greeting(True, "ada") == "Ada"
    data = EastBlob(encode_beast2_with_header_for(Greet)(greeting))
    program = East.compile(East.function([BlobType, BooleanType], StringType,
                                         lambda _b, data, asks: reads(data, asks)), platform=platform)
    assert program(data, False) == "ada"
    with pytest.raises(EastError) as error:
        program(data, True)
    # What a platform function raises reaches the program with where it was raised
    assert error.value.message.splitlines()[0] == (
        "Platform function 'test.title' is not available: this function was read from stored data, and can only calculate")
