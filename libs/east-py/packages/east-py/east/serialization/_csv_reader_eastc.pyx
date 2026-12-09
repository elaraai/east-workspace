# cython: language_level=3
# eastc: true
#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""Streaming CSV reader backed by east-c.

Mirrors ``_json_reader_eastc.pyx``: east-c owns the CSV framing, UTF-8
validation, scalar parsing, and error wording so Node, C, and Python agree
byte-for-byte. Python owns the mmap / bytes backing buffer and handle lifetime.
"""

from libc.stdint cimport uint8_t
from libc.stdlib cimport free

from east cimport _eastc
from east._eastc_bridge cimport c_value_to_py, py_type_to_c, py_value_to_c

import mmap as _mmap


cdef bint _eastc_initialized = False
cdef _eastc.BuiltinRegistry* _builtins = NULL
cdef _eastc.PlatformRegistry* _platform = NULL
cdef _eastc.EastType* _csv_parse_config_c_type = NULL


cdef void _ensure_eastc_runtime():
    global _eastc_initialized, _builtins, _platform
    if _eastc_initialized:
        return
    _builtins = _eastc.builtin_registry_new()
    _eastc.east_register_all_builtins(_builtins)
    _platform = _eastc.platform_registry_new()
    _eastc.east_set_thread_context(_platform, _builtins)
    _eastc.east_type_of_type_init()
    _eastc_initialized = True


cdef _eastc.EastType* _get_csv_parse_config_type():
    global _csv_parse_config_c_type
    if _csv_parse_config_c_type != NULL:
        return _csv_parse_config_c_type
    from east.serialization.csv import CsvParseConfigType
    _csv_parse_config_c_type = py_type_to_c(CsvParseConfigType)
    return _csv_parse_config_c_type


class CsvReadError(Exception):
    """A CSV file or stream that failed schema, framing, UTF-8, or cell parsing."""


cdef _raise_from(char* error_msg, str fallback):
    try:
        msg = error_msg.decode("utf-8", "replace") if error_msg != NULL else fallback
    finally:
        if error_msg != NULL:
            free(error_msg)
    raise CsvReadError(msg)


cdef class CsvReader:
    """Pull reader over a CSV file or text buffer, backed by east-c."""

    cdef _eastc.EastCsvReader* _reader
    cdef object _owner          # mmap or bytes borrowed by east-c
    cdef const uint8_t[::1] _view
    cdef object _file           # kept open while the mapping lives
    cdef bint _closed

    def __cinit__(self):
        self._reader = NULL
        self._owner = None
        self._file = None
        self._closed = False

    @staticmethod
    cdef CsvReader _open(object owner, object file_obj, object row_type, object config):
        cdef CsvReader self = CsvReader.__new__(CsvReader)
        self._owner = owner
        self._file = file_obj
        _ensure_eastc_runtime()

        cdef _eastc.EastType* c_row_type = NULL
        cdef _eastc.EastValue* c_config = NULL
        cdef size_t length = 0
        cdef const uint8_t* data = NULL
        cdef char* error_msg = NULL

        try:
            self._view = owner
            length = <size_t>self._view.shape[0]
            if length > 0:
                data = &self._view[0]
            c_row_type = py_type_to_c(row_type)
            if config is not None:
                c_config = py_value_to_c(config, _get_csv_parse_config_type())
        except BaseException:
            if c_config != NULL:
                _eastc.east_value_release(c_config)
            if c_row_type != NULL:
                _eastc.east_type_release(c_row_type)
            self._release_buffers()
            raise

        self._reader = _eastc.east_csv_reader_open(
            <const char*>data, length, c_row_type, c_config, &error_msg
        )
        if c_config != NULL:
            _eastc.east_value_release(c_config)
        _eastc.east_type_release(c_row_type)

        if self._reader == NULL:
            self._release_buffers()
            _raise_from(error_msg, "cannot read the CSV file")
        if error_msg != NULL:
            free(error_msg)
        return self

    cdef _release_buffers(self):
        self._view = None
        owner = self._owner
        self._owner = None
        file_obj = self._file
        self._file = None
        try:
            if isinstance(owner, _mmap.mmap):
                owner.close()
        finally:
            if file_obj is not None:
                file_obj.close()

    @staticmethod
    def _map_file(str path not None):
        """Map a non-empty file read-only; handle 0-byte files without mmap."""
        handle = open(path, "rb")
        try:
            if handle.seek(0, 2) == 0:
                handle.close()
                return b"", None
            mapped = _mmap.mmap(handle.fileno(), 0, access=_mmap.ACCESS_READ)
        except BaseException:
            handle.close()
            raise
        return mapped, handle

    @staticmethod
    def open_file(object row_type, str path not None, object config=None):
        """Open a CSV file and validate schema, config, defaults, and header."""
        mapped, handle = CsvReader._map_file(path)
        return CsvReader._open(mapped, handle, row_type, config)

    @staticmethod
    def open_text(object row_type, str text not None, object config=None):
        """Open an in-memory CSV string for row-by-row typed reading."""
        return CsvReader._open(text.encode("utf-8"), None, row_type, config)

    @staticmethod
    def open_bytes(object row_type, bytes data not None, object config=None):
        """Open an in-memory UTF-8 CSV bytes buffer for row-by-row reading."""
        return CsvReader._open(data, None, row_type, config)

    def more(self):
        """Whether another data row (or deferred row fault) remains."""
        if self._reader == NULL:
            return False
        return bool(_eastc.east_csv_reader_more(self._reader))

    def next(self, object py_type=None):
        """Read the next typed struct row, verifying ``py_type`` if provided."""
        if self._reader == NULL:
            raise CsvReadError("the reader is exhausted")

        cdef _eastc.EastType* opened_type = _eastc.east_csv_reader_row_type(self._reader)
        cdef _eastc.EastType* req_type = NULL
        cdef char* want_str = NULL
        cdef char* got_str = NULL

        if py_type is not None:
            req_type = py_type_to_c(py_type)
            try:
                if not _eastc.east_type_equal(opened_type, req_type):
                    want_str = _eastc.east_print_type(opened_type)
                    got_str = _eastc.east_print_type(req_type)
                    want = want_str.decode("utf-8", "replace") if want_str != NULL else "?"
                    got = got_str.decode("utf-8", "replace") if got_str != NULL else "?"
                    raise CsvReadError(f"expected row type {want}, got {got}")
            finally:
                if want_str != NULL:
                    free(want_str)
                if got_str != NULL:
                    free(got_str)
                _eastc.east_type_release(req_type)

        cdef char* error_msg = NULL
        cdef _eastc.EastValue* c_val = _eastc.east_csv_reader_next(self._reader, &error_msg)
        if c_val == NULL:
            _raise_from(error_msg, "failed to read row")
        if error_msg != NULL:
            free(error_msg)
        try:
            return c_value_to_py(c_val, opened_type)
        finally:
            _eastc.east_value_release(c_val)

    def close(self):
        """Close the reader and release any file mapping it holds."""
        if self._closed:
            return
        self._closed = True
        if self._reader != NULL:
            _eastc.east_csv_reader_free(self._reader)
            self._reader = NULL
        self._release_buffers()

    def __dealloc__(self):
        if self._reader != NULL:
            _eastc.east_csv_reader_free(self._reader)
            self._reader = NULL


__all__ = ["CsvReadError", "CsvReader"]
