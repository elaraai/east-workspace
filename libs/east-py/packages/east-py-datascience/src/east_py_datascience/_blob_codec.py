#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""Compact little-endian binary codec for portable east-py <-> east-c model blobs.

Mirrors ``libs/east-c/packages/east-c-datascience/src/blob_codec.h`` byte for
byte. Every blob starts with an 8-byte ASCII magic tag (``E3LGB001``,
``E3GPR001``, ``E3INT001``, ``E3KDE001``, ``E3SCL001``, ``E3ENC001``,
``E3GMM001``, ``E3CHN001``, ``E3PMC001``) followed by little-endian scalars,
length-prefixed byte/UTF-8 strings, and packed IEEE-754 ``<f8`` / ``<i8``
arrays.

A blob comes from outside: every length or count it gives is held to the
bytes it holds before anything is sliced or shaped from it, and a blob that
does not hold what its form says is refused with a ``RuntimeError`` naming the
function, never an uncaught ``struct.error``, ``IndexError`` or ``ValueError``.
"""

from __future__ import annotations

import math
import struct

import numpy as np
from east.types.values import EastBlob

_U8 = struct.Struct("<B")
_U32 = struct.Struct("<I")
_U64 = struct.Struct("<Q")
_I64 = struct.Struct("<q")
_F64 = struct.Struct("<d")

LEGACY_RETRAIN_MESSAGE = (
    "this model was saved by an earlier release of east-py-datascience, whose "
    "libraries this one cannot read: train it again with this release"
)
"""What every reader says of a blob it cannot read as a model of this release.

A portable reader says it of a blob without its magic (a pickle an earlier
release wrote among them); :func:`east_py_datascience._common.deserialize`
says it of a pickle it refuses, with the reason after it.
"""


class BlobWriter:
    """Append-only writer matching ``east_ds::BlobWriter``."""

    def __init__(self, magic: bytes) -> None:
        if len(magic) != 8:
            raise ValueError("magic must be 8 bytes")
        self._buf = bytearray(magic)

    def u8(self, v: int) -> None:
        self._buf += _U8.pack(int(v))

    def u32(self, v: int) -> None:
        self._buf += _U32.pack(int(v))

    def u64(self, v: int) -> None:
        self._buf += _U64.pack(int(v))

    def i64(self, v: int) -> None:
        self._buf += _I64.pack(int(v))

    def f64(self, v: float) -> None:
        self._buf += _F64.pack(float(v))

    def raw_bytes(self, data: bytes) -> None:
        self.u64(len(data))
        self._buf += data

    def text(self, s: str) -> None:
        self.raw_bytes(s.encode("utf-8"))

    def f64_vec(self, arr: np.ndarray | list[float]) -> None:
        a = np.ascontiguousarray(arr, dtype="<f8").ravel()
        self.u64(int(a.size))
        if a.size > 0:
            self._buf += a.tobytes()

    def i64_vec(self, arr: np.ndarray | list[int]) -> None:
        a = np.ascontiguousarray(arr, dtype="<i8").ravel()
        self.u64(int(a.size))
        if a.size > 0:
            self._buf += a.tobytes()

    def to_bytes(self) -> bytes:
        return bytes(self._buf)

    def to_blob(self) -> EastBlob:
        return EastBlob(bytes(self._buf))


class BlobReader:
    """Bounds-checked reader matching ``east_ds::BlobReader``."""

    def __init__(self, data: bytes | EastBlob, magic: bytes, fn: str) -> None:
        raw = bytes(data) if isinstance(data, EastBlob) else data
        if len(raw) < 8 or raw[:8] != magic:
            raise RuntimeError(f"{fn}: {LEGACY_RETRAIN_MESSAGE}")
        self._data = raw
        self._pos = 8
        self._fn = fn

    def corrupt(self, what: str) -> RuntimeError:
        """The error for a blob whose contents contradict its form: ``what`` says how."""
        return RuntimeError(f"{self._fn}: corrupted model blob ({what})")

    def _take(self, n: int) -> bytes:
        if n < 0 or self._pos + n > len(self._data):
            raise RuntimeError(f"{self._fn}: truncated model blob")
        out = self._data[self._pos : self._pos + n]
        self._pos += n
        return out

    def u8(self) -> int:
        return int(_U8.unpack(self._take(1))[0])

    def u32(self) -> int:
        return int(_U32.unpack(self._take(4))[0])

    def u64(self) -> int:
        return int(_U64.unpack(self._take(8))[0])

    def i64(self) -> int:
        return int(_I64.unpack(self._take(8))[0])

    def f64(self) -> float:
        return float(_F64.unpack(self._take(8))[0])

    def raw_bytes(self) -> bytes:
        n = self.u64()
        return self._take(n)

    def text(self) -> str:
        try:
            return self.raw_bytes().decode("utf-8")
        except UnicodeDecodeError as e:
            raise self.corrupt("a string that is not UTF-8") from e

    def f64_vec(self) -> np.ndarray:
        n = self.u64()
        raw = self._take(n * 8)
        if n == 0:
            return np.empty(0, dtype=np.float64)
        return np.frombuffer(raw, dtype="<f8").astype(np.float64, copy=True)

    def f64_array(self, shape: tuple[int, ...], what: str) -> np.ndarray:
        """An ``f64`` vector shaped ``shape``, refused unless it holds exactly that many values.

        Every dimension is one the blob gave: each must be non-negative and
        their product the count of values the vector holds, so nothing is
        shaped beyond what the blob holds.
        """
        values = self.f64_vec()
        if any(d < 0 for d in shape) or values.size != math.prod(shape):
            raise self.corrupt(f"{what} holds {values.size} values, not the shape {list(shape)}")
        return values.reshape(shape)

    def i64_vec(self) -> np.ndarray:
        n = self.u64()
        raw = self._take(n * 8)
        if n == 0:
            return np.empty(0, dtype=np.int64)
        return np.frombuffer(raw, dtype="<i8").astype(np.int64, copy=True)

    def finish(self) -> None:
        if self._pos != len(self._data):
            raise RuntimeError(f"{self._fn}: unexpected trailing bytes in model blob")


def has_magic(data: bytes | EastBlob, magic: bytes) -> bool:
    """Return True if ``data`` begins with the 8-byte ``magic`` header."""
    raw = bytes(data) if isinstance(data, EastBlob) else data
    return len(raw) >= 8 and raw[:8] == magic


__all__ = [
    "BlobReader",
    "BlobWriter",
    "LEGACY_RETRAIN_MESSAGE",
    "has_magic",
]
