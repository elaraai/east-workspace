#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""Reading CSV files that do not fit in memory, one typed row at a time."""

import uuid
from collections.abc import Callable
from typing import Any

from east.runtime.platform import (
    generic_platform_function,
    platform_function,
    platform_functions,
)
from east.serialization.csv import CsvParseConfigType
from east.serialization.csv_reader import CsvReader
from east.types.types import BooleanType, EastType, NullType, StringType

_readers: dict[str, CsvReader] = {}


def _hold(reader: CsvReader) -> str:
    handle = str(uuid.uuid4())
    _readers[handle] = reader
    return handle


def _get(handle: str, fn: str) -> CsvReader:
    reader = _readers.get(handle)
    if reader is None:
        raise RuntimeError(f"{fn}: no open CSV reader for this handle")
    return reader


@generic_platform_function(
    type_parameters=["T"],
    name="csv_open",
    inputs=[StringType, CsvParseConfigType],
    output=StringType,
)
def csv_open(_platform_list: Any, T: EastType) -> Callable[..., str]:  # noqa: N803
    """Open a CSV file and position a reader for row-by-row typed reading."""

    def open_file(path: str, config: Any = None) -> str:
        try:
            return _hold(CsvReader.open_file(T, path, config))
        except Exception as err:
            raise RuntimeError(f"csv_open: {err}") from err

    return open_file


@generic_platform_function(
    type_parameters=["T"],
    name="csv_open_text",
    inputs=[StringType, CsvParseConfigType],
    output=StringType,
)
def csv_open_text(_platform_list: Any, T: EastType) -> Callable[..., str]:  # noqa: N803
    """Open an in-memory CSV string for row-by-row typed reading."""

    def open_text(text: str, config: Any = None) -> str:
        try:
            return _hold(CsvReader.open_text(T, text, config))
        except Exception as err:
            raise RuntimeError(f"csv_open_text: {err}") from err

    return open_text


@platform_function(name="csv_more", inputs=[StringType], output=BooleanType)
def csv_more(handle: str) -> bool:
    """Whether another data row remains in the CSV stream."""
    try:
        return _get(handle, "csv_more").more()
    except RuntimeError:
        raise
    except Exception as err:
        raise RuntimeError(f"csv_more: {err}") from err


@generic_platform_function(
    type_parameters=["T"], name="csv_next", inputs=[StringType], output="T"
)
def csv_next(_platform_list: Any, T: EastType) -> Callable[[str], Any]:  # noqa: N803
    """Read the next typed row struct as ``T``."""

    def read(handle: str) -> Any:
        try:
            return _get(handle, "csv_next").next(T)
        except RuntimeError:
            raise
        except Exception as err:
            raise RuntimeError(f"csv_next: {err}") from err

    return read


@platform_function(name="csv_close", inputs=[StringType], output=NullType)
def csv_close(handle: str) -> None:
    """Close a CSV reader and release its file mapping."""
    reader = _readers.get(handle)
    if reader is None:
        raise RuntimeError("csv_close: no open CSV reader for this handle")
    del _readers[handle]
    reader.close()


csv_impl = platform_functions(__name__)

__all__ = [
    "csv_close",
    "csv_impl",
    "csv_more",
    "csv_next",
    "csv_open",
    "csv_open_text",
]
