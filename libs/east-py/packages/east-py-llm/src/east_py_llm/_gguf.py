#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""GGUF v3 reader/writer, vectorized dequantizers, and portable ``E3LLM001`` codec.

Mirrors ``east-c-llm/src/llm_common.h`` byte for byte so LoRA
adapters trained on either runner load cleanly on the other (and directly into
``llama.cpp`` via ``llama_adapter_lora_init``).
"""

from __future__ import annotations

import math
import mmap
import os
import struct
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np
from east.types.values import EastBlob
from east_py_datascience._blob_codec import BlobReader, BlobWriter

# Portable E3LLM001 binary magic (8 ASCII bytes)
E3LLM_MAGIC = b"E3LLM001"
E3LLM_FORMAT_VERSION = 1

# Chat protocol byte codes matching llm_common.h
CHAT_PROTOCOL_TO_CODE = {"atem": 0, "chatml": 1, "llama3": 2, "raw": 3}
CODE_TO_CHAT_PROTOCOL = {v: k for k, v in CHAT_PROTOCOL_TO_CODE.items()}

# GGUF constants
GGUF_MAGIC = b"GGUF"
GGUF_DEFAULT_ALIGNMENT = 32

# GGUF metadata value types
GGUF_TYPE_UINT8 = 0
GGUF_TYPE_INT8 = 1
GGUF_TYPE_UINT16 = 2
GGUF_TYPE_INT16 = 3
GGUF_TYPE_UINT32 = 4
GGUF_TYPE_INT32 = 5
GGUF_TYPE_FLOAT32 = 6
GGUF_TYPE_BOOL = 7
GGUF_TYPE_STRING = 8
GGUF_TYPE_ARRAY = 9
GGUF_TYPE_UINT64 = 10
GGUF_TYPE_INT64 = 11
GGUF_TYPE_FLOAT64 = 12

# GGML tensor quantization types (upstream ggml.h enum ggml_type)
GGML_TYPE_F32 = 0
GGML_TYPE_F16 = 1
GGML_TYPE_Q4_0 = 2
GGML_TYPE_Q8_0 = 8
GGML_TYPE_Q4_K = 12
GGML_TYPE_Q6_K = 14
GGML_TYPE_BF16 = 30

# (block_elements, block_bytes) for supported tensor types
_GGML_BLOCK_INFO: dict[int, tuple[int, int]] = {
    GGML_TYPE_F32: (1, 4),
    GGML_TYPE_F16: (1, 2),
    GGML_TYPE_Q4_0: (32, 18),
    GGML_TYPE_Q8_0: (32, 34),
    GGML_TYPE_Q4_K: (256, 144),
    GGML_TYPE_Q6_K: (256, 210),
    GGML_TYPE_BF16: (1, 2),
}

_SCALAR_STRUCTS: dict[int, struct.Struct] = {
    GGUF_TYPE_UINT8: struct.Struct("<B"),
    GGUF_TYPE_INT8: struct.Struct("<b"),
    GGUF_TYPE_UINT16: struct.Struct("<H"),
    GGUF_TYPE_INT16: struct.Struct("<h"),
    GGUF_TYPE_UINT32: struct.Struct("<I"),
    GGUF_TYPE_INT32: struct.Struct("<i"),
    GGUF_TYPE_FLOAT32: struct.Struct("<f"),
    GGUF_TYPE_BOOL: struct.Struct("<?"),
    GGUF_TYPE_UINT64: struct.Struct("<Q"),
    GGUF_TYPE_INT64: struct.Struct("<q"),
    GGUF_TYPE_FLOAT64: struct.Struct("<d"),
}


def refusal(path: str, why: str) -> RuntimeError:
    """The error for a model this engine does not run: it runs what it is tested on, and never guesses."""
    return RuntimeError(f"GGUF model '{path}' {why}. The C runtime (east-c-llm) may run it")


@dataclass(frozen=True)
class GgufTensorInfo:
    """Descriptor for one tensor inside a GGUF file."""

    name: str
    dims_gguf: tuple[int, ...]  # GGUF order: ne[0] (fastest / in_dim), ne[1] (out_dim), ...
    ggml_type: int
    offset: int  # byte offset from data_offset

    @property
    def shape_row_major(self) -> tuple[int, ...]:
        """PyTorch / NumPy C-contiguous shape (reversed from GGUF ne[0..n-1])."""
        return tuple(reversed(self.dims_gguf))

    @property
    def numel(self) -> int:
        n = 1
        for d in self.dims_gguf:
            n *= d
        return n

    @property
    def nbytes(self) -> int:
        if self.ggml_type not in _GGML_BLOCK_INFO:
            raise RuntimeError(f"Unsupported ggml_type {self.ggml_type} on tensor '{self.name}'")
        blk_elems, blk_bytes = _GGML_BLOCK_INFO[self.ggml_type]
        return (self.numel // blk_elems) * blk_bytes


class GgufFile:
    """Memory-mapped GGUF v2/v3 reader with zero-copy raw tensor slicing."""

    def __init__(self, path: str | Path | None = None, raw_bytes: bytes | None = None) -> None:
        self._fp: Any = None
        self._mm: mmap.mmap | None = None
        self._buf: memoryview
        if raw_bytes is not None:
            self._buf = memoryview(raw_bytes)
            self.path: str = "<memory>"
        elif path is not None:
            self.path = str(path)
            self._fp = open(self.path, "rb")  # noqa: SIM115 — held open for mmap until close()
            size = os.fstat(self._fp.fileno()).st_size
            if size == 0:
                raise RuntimeError(f"GGUF file is empty: {self.path}")
            self._mm = mmap.mmap(self._fp.fileno(), 0, access=mmap.ACCESS_READ)
            self._buf = memoryview(self._mm)
        else:
            raise ValueError("GgufFile requires either path or raw_bytes")

        self.version: int = 0
        self.kv: dict[str, Any] = {}
        self.tensors: dict[str, GgufTensorInfo] = {}
        self.data_offset: int = 0
        self._parse_header()

    def close(self) -> None:
        if self._mm is not None:
            self._buf.release()
            self._mm.close()
            self._mm = None
        if self._fp is not None:
            self._fp.close()
            self._fp = None

    def _read_u32(self, pos: int) -> tuple[int, int]:
        return int(struct.unpack_from("<I", self._buf, pos)[0]), pos + 4

    def _read_u64(self, pos: int) -> tuple[int, int]:
        return int(struct.unpack_from("<Q", self._buf, pos)[0]), pos + 8

    def _read_str(self, pos: int) -> tuple[str, int]:
        n, pos = self._read_u64(pos)
        s = bytes(self._buf[pos : pos + n]).decode("utf-8", errors="replace")
        return s, pos + n

    def _read_val(self, vtype: int, pos: int) -> tuple[Any, int]:
        if vtype == GGUF_TYPE_STRING:
            return self._read_str(pos)
        if vtype == GGUF_TYPE_ARRAY:
            elem_type, pos = self._read_u32(pos)
            length, pos = self._read_u64(pos)
            if elem_type in _SCALAR_STRUCTS:
                st = _SCALAR_STRUCTS[elem_type]
                end = pos + length * st.size
                if elem_type == GGUF_TYPE_FLOAT32:
                    vals: Any = np.frombuffer(self._buf[pos:end], dtype="<f4").tolist()
                elif elem_type == GGUF_TYPE_INT32:
                    vals = np.frombuffer(self._buf[pos:end], dtype="<i4").tolist()
                elif elem_type == GGUF_TYPE_UINT32:
                    vals = np.frombuffer(self._buf[pos:end], dtype="<u4").tolist()
                else:
                    vals = [st.unpack_from(self._buf, pos + i * st.size)[0] for i in range(length)]
                return vals, end
            arr: list[Any] = []
            for _ in range(length):
                v, pos = self._read_val(elem_type, pos)
                arr.append(v)
            return arr, pos
        scalar_st = _SCALAR_STRUCTS.get(vtype)
        if scalar_st is None:
            raise RuntimeError(f"Unsupported GGUF metadata value type: {vtype}")
        return scalar_st.unpack_from(self._buf, pos)[0], pos + scalar_st.size

    def _parse_header(self) -> None:
        if len(self._buf) < 24 or bytes(self._buf[:4]) != GGUF_MAGIC:
            raise RuntimeError(f"Not a valid GGUF file: {self.path}")
        self.version, pos = self._read_u32(4)
        if self.version not in (2, 3):
            raise RuntimeError(f"Unsupported GGUF version {self.version} in {self.path}")
        n_tensors, pos = self._read_u64(pos)
        n_kv, pos = self._read_u64(pos)

        for _ in range(n_kv):
            key, pos = self._read_str(pos)
            vtype, pos = self._read_u32(pos)
            val, pos = self._read_val(vtype, pos)
            self.kv[key] = val

        for _ in range(n_tensors):
            name, pos = self._read_str(pos)
            n_dims, pos = self._read_u32(pos)
            dims = []
            for _ in range(n_dims):
                d, pos = self._read_u64(pos)
                dims.append(d)
            while len(dims) > 2 and dims[-1] == 1:  # some writers fill a matrix's shape up to four
                dims.pop()
            ggml_type, pos = self._read_u32(pos)
            offset, pos = self._read_u64(pos)
            self.tensors[name] = GgufTensorInfo(
                name=name,
                dims_gguf=tuple(dims),
                ggml_type=ggml_type,
                offset=offset,
            )

        alignment = int(self.kv.get("general.alignment", GGUF_DEFAULT_ALIGNMENT))
        rem = pos % alignment
        self.data_offset = pos if rem == 0 else pos + (alignment - rem)

    def tensor_bytes(self, name: str) -> memoryview:
        info = self.tensors[name]
        start = self.data_offset + info.offset
        return self._buf[start : start + info.nbytes]

    def read_tensor_numpy(self, name: str) -> np.ndarray:
        """Read and dequantize tensor ``name`` as a float32 C-contiguous NumPy array."""
        info = self.tensors[name]
        raw = self.tensor_bytes(name)
        arr = dequantize_ggml_numpy(raw, info.ggml_type, info.numel)
        return arr.reshape(info.shape_row_major)

    @property
    def architecture(self) -> str:
        return str(self.kv.get("general.architecture", "llama"))

    @property
    def param_count(self) -> int:
        return sum(t.numel for t in self.tensors.values())


def dequantize_ggml_numpy(raw: memoryview | bytes, ggml_type: int, numel: int) -> np.ndarray:
    """Dequantize GGML tensor bytes to float32 NumPy.

    Unquantized types (``F32``/``F16``/``BF16``) decode directly via NumPy so
    metadata/LoRA inspection needs no PyTorch import; quantized block formats
    (``Q8_0``/``Q4_0``/``Q4_K``/``Q6_K``) delegate to the single canonical
    dequantizer in ``_model.dequantize_ggml_torch``.
    """
    if ggml_type == GGML_TYPE_F32:
        return np.frombuffer(raw, dtype="<f4", count=numel).copy()
    if ggml_type == GGML_TYPE_F16:
        return np.frombuffer(raw, dtype="<f2", count=numel).astype(np.float32)
    if ggml_type == GGML_TYPE_BF16:
        u16 = np.frombuffer(raw, dtype="<u2", count=numel)
        u32 = u16.astype(np.uint32) << 16
        return u32.view(np.float32).copy()
    if ggml_type in (GGML_TYPE_Q8_0, GGML_TYPE_Q4_0, GGML_TYPE_Q4_K, GGML_TYPE_Q6_K):
        import torch

        from east_py_llm._model import dequantize_ggml_torch

        raw_u8 = torch.from_numpy(np.frombuffer(raw, dtype=np.uint8).copy())
        return dequantize_ggml_torch(raw_u8, ggml_type, (numel,), torch.float32).numpy()
    raise RuntimeError(f"Unsupported ggml quantization type {ggml_type}")


# ============================================================================
# GGUF v3 LoRA Writer & Reader
# ============================================================================


def _gguf_pack_str(buf: bytearray, s: str) -> None:
    enc = s.encode("utf-8")
    buf += struct.pack("<Q", len(enc))
    buf += enc


def _gguf_align(buf: bytearray, alignment: int = GGUF_DEFAULT_ALIGNMENT) -> None:
    rem = len(buf) % alignment
    if rem != 0:
        buf += b"\x00" * (alignment - rem)


def write_gguf_lora(
    architecture: str,
    effective_alpha: float,
    lora_tensors: dict[str, tuple[np.ndarray, np.ndarray]],
    *,
    ggml_type: int | None = None,
) -> bytes:
    """Serialize LoRA ``(A, B)`` pairs into a valid GGUF v3 LoRA adapter file.

    ``lora_tensors`` maps base GGUF tensor name (e.g. ``"blk.0.attn_q.weight"``)
    to ``(A, B)`` in PyTorch row-major shapes ``A: (rank, in_dim)`` and
    ``B: (out_dim, rank)``. Written as ``F32`` (for compact adapters) or ``F16``
    (for multi-million-parameter adapters, cutting artifact size in half while
    preserving full ``llama_adapter_lora_init`` compatibility).
    """
    if ggml_type is None:
        total_elems = sum(int(a.size) + int(b.size) for a, b in lora_tensors.values())
        ggml_type = GGML_TYPE_F16 if total_elems >= 4_000_000 else GGML_TYPE_F32
    np_dtype = "<f2" if ggml_type == GGML_TYPE_F16 else "<f4"

    entries: list[tuple[str, tuple[int, ...], bytes]] = []
    for base_name in sorted(lora_tensors.keys()):
        a_arr, b_arr = lora_tensors[base_name]
        a_out = np.ascontiguousarray(a_arr, dtype=np_dtype)
        b_out = np.ascontiguousarray(b_arr, dtype=np_dtype)
        if a_out.ndim != 2 or b_out.ndim != 2 or a_out.shape[0] != b_out.shape[1]:
            raise RuntimeError(
                f"Invalid LoRA shapes for '{base_name}': A={a_out.shape}, B={b_out.shape}"
            )
        # GGUF stores dimensions fastest-first (reversed from row-major)
        a_dims = (a_out.shape[1], a_out.shape[0])  # [in_dim, rank]
        b_dims = (b_out.shape[1], b_out.shape[0])  # [rank, out_dim]
        entries.append((f"{base_name}.lora_a", a_dims, a_out.tobytes()))
        entries.append((f"{base_name}.lora_b", b_dims, b_out.tobytes()))

    kv_items: list[tuple[str, int, Any]] = [
        ("general.architecture", GGUF_TYPE_STRING, architecture),
        ("general.type", GGUF_TYPE_STRING, "adapter"),
        ("adapter.type", GGUF_TYPE_STRING, "lora"),
        ("adapter.lora.alpha", GGUF_TYPE_FLOAT32, float(effective_alpha)),
    ]

    header = bytearray()
    header += GGUF_MAGIC
    header += struct.pack("<IQQ", 3, len(entries), len(kv_items))
    for k, vtype, val in kv_items:
        _gguf_pack_str(header, k)
        header += struct.pack("<I", vtype)
        if vtype == GGUF_TYPE_STRING:
            _gguf_pack_str(header, str(val))
        elif vtype == GGUF_TYPE_FLOAT32:
            header += struct.pack("<f", float(val))

    data = bytearray()
    for name, dims, raw_tensor in entries:
        _gguf_align(data, GGUF_DEFAULT_ALIGNMENT)
        offset = len(data)
        data += raw_tensor
        _gguf_pack_str(header, name)
        header += struct.pack("<I", len(dims))
        for d in dims:
            header += struct.pack("<Q", int(d))
        header += struct.pack("<IQ", ggml_type, offset)

    _gguf_align(header, GGUF_DEFAULT_ALIGNMENT)
    return bytes(header + data)


def read_gguf_lora(
    gguf_bytes: bytes,
) -> tuple[str, float, dict[str, tuple[np.ndarray, np.ndarray]]]:
    """Read a GGUF v3 LoRA binary into ``(architecture, alpha, {base_name: (A, B)})``."""
    gf = GgufFile(raw_bytes=gguf_bytes)
    try:
        arch = gf.architecture
        gtype = str(gf.kv.get("general.type", ""))
        atype = str(gf.kv.get("adapter.type", ""))
        if gtype != "adapter" or atype != "lora":
            raise RuntimeError(f"Expected GGUF LoRA adapter, got type={gtype!r}/{atype!r}")
        alpha = float(gf.kv.get("adapter.lora.alpha", 1.0))

        pairs_a: dict[str, np.ndarray] = {}
        pairs_b: dict[str, np.ndarray] = {}
        for name in gf.tensors:
            if name.endswith(".lora_a"):
                pairs_a[name[: -len(".lora_a")]] = gf.read_tensor_numpy(name)
            elif name.endswith(".lora_b"):
                pairs_b[name[: -len(".lora_b")]] = gf.read_tensor_numpy(name)

        out: dict[str, tuple[np.ndarray, np.ndarray]] = {}
        for base_name in sorted(pairs_a.keys()):
            if base_name not in pairs_b:
                raise RuntimeError(f"LoRA tensor '{base_name}' missing .lora_b")
            out[base_name] = (pairs_a[base_name], pairs_b[base_name])
        return arch, alpha, out
    finally:
        gf.close()


# ============================================================================
# Portable E3LLM001 Envelope Codec (mirrors east-c-llm/src/llm_common.h)
# ============================================================================


@dataclass(frozen=True)
class E3LlmAdapter:
    """Decoded ``E3LLM001`` portable LoRA adapter envelope."""

    base_model_id: str
    base_sha256: str
    chat_protocol: str
    default_lora_scale: float
    lora_rank: int
    lora_alpha: float
    gguf_lora_bytes: bytes
    metadata_json: str


def encode_e3llm_blob(adapter: E3LlmAdapter) -> EastBlob:
    """Encode an :class:`E3LlmAdapter` into an ``E3LLM001`` ``EastBlob``."""
    proto_code = CHAT_PROTOCOL_TO_CODE.get(adapter.chat_protocol)
    if proto_code is None:
        raise RuntimeError(f"Unsupported E3LLM001 chat_protocol: {adapter.chat_protocol!r}")
    if not math.isfinite(adapter.default_lora_scale):
        raise RuntimeError("E3LLM001 default_lora_scale must be finite")
    if adapter.lora_rank <= 0 or not math.isfinite(adapter.lora_alpha):
        raise RuntimeError("E3LLM001 lora_rank must be positive and lora_alpha must be finite")
    w = BlobWriter(E3LLM_MAGIC)
    w.u32(E3LLM_FORMAT_VERSION)
    w.text(adapter.base_model_id)
    w.text(adapter.base_sha256)
    w.u8(proto_code)
    w.f64(float(adapter.default_lora_scale))
    w.u32(int(adapter.lora_rank))
    w.f64(float(adapter.lora_alpha))
    w.raw_bytes(adapter.gguf_lora_bytes)
    w.text(adapter.metadata_json)
    return w.to_blob()


def decode_e3llm_blob(blob: EastBlob | bytes, fn: str) -> E3LlmAdapter:
    """Decode and validate an ``E3LLM001`` ``EastBlob``."""
    r = BlobReader(blob, E3LLM_MAGIC, fn)
    version = r.u32()
    if version != E3LLM_FORMAT_VERSION:
        raise RuntimeError(f"{fn}: unsupported E3LLM format version {version}")
    base_model_id = r.text()
    base_sha256 = r.text()
    proto_code = r.u8()
    chat_protocol = CODE_TO_CHAT_PROTOCOL.get(proto_code)
    if chat_protocol is None:
        raise RuntimeError(f"{fn}: unsupported E3LLM001 chat_protocol code {proto_code}")
    default_lora_scale = r.f64()
    lora_rank = r.u32()
    lora_alpha = r.f64()
    gguf_lora_bytes = r.raw_bytes()
    metadata_json = r.text()
    r.finish()
    if not math.isfinite(default_lora_scale):
        raise RuntimeError(f"{fn}: E3LLM001 default_lora_scale must be finite")
    if lora_rank == 0 or not math.isfinite(lora_alpha):
        raise RuntimeError(f"{fn}: E3LLM001 lora_rank must be positive and lora_alpha must be finite")
    if len(gguf_lora_bytes) < 24 or gguf_lora_bytes[:4] != GGUF_MAGIC:
        raise RuntimeError(f"{fn}: E3LLM001 blob carries invalid GGUF LoRA payload")
    return E3LlmAdapter(
        base_model_id=base_model_id,
        base_sha256=base_sha256,
        chat_protocol=chat_protocol,
        default_lora_scale=default_lora_scale,
        lora_rank=lora_rank,
        lora_alpha=lora_alpha,
        gguf_lora_bytes=gguf_lora_bytes,
        metadata_json=metadata_json,
    )
