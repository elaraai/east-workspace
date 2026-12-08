#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""Streaming CSV reader for East types.

All reading is handled by east-c via the ``_csv_reader_eastc`` Cython
extension, sharing framing, UTF-8 validation, scalar parsing, and error text
across Node, C, and Python.
"""

from east.serialization._csv_reader_eastc import (  # type: ignore[import-untyped]
    CsvReader,
    CsvReadError,
)

__all__ = [
    "CsvReadError",
    "CsvReader",
]
