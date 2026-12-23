#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""The torch interpreter of a network plan (``docs/neural-networks.md`` §4).

Every operation is evaluated in f32 (or under autocast when ``nn_train`` asks
for bf16) with torch's own kernels, so the whole network differentiates for
``nn_train``; shapes are checked here, element types by the plan. Nothing
here touches East values: ``nn_impl`` converts at the boundary.
"""

from __future__ import annotations

import contextlib
import math
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any

from east_py_datascience.nn._plan import (
    AXIS_OPS,
    NnError,
    Node,
    Plan,
    collect_weights,
    needed_nodes,
    operands_of,
    split_operand,
)

if TYPE_CHECKING:
    pass

_TORCH_DTYPES = {"float": "float32", "float64": "float64", "integer": "int64", "boolean": "bool"}

# How many (query, key) pairs a key_sets attention gathers at once (spec §4,
# Attention): bounds the working memory of a pairwise pass to a few tens of MB.
KEY_SET_CHUNK = 16384

# The draws' arithmetic (spec §4, Training and noise): SplitMix64's finaliser
# over the seed, the step, the path of calls and loops to the drawing node, the
# row's key and the element's position — the same on every runner and device.
_MASK64 = (1 << 64) - 1
_GAMMA = 0x9E3779B97F4A7C15
_MIX1 = 0xBF58476D1CE4E5B9
_MIX2 = 0x94D049BB133111EB
_SEED_SALT = 0x6A09E667F3BCC909
_M53 = (1 << 53) - 1


def mix64(z: int) -> int:
    """SplitMix64's finaliser, unsigned 64-bit."""
    z &= _MASK64
    z = ((z ^ (z >> 30)) * _MIX1) & _MASK64
    z = ((z ^ (z >> 27)) * _MIX2) & _MASK64
    return z ^ (z >> 31)


def _signed(u: int) -> int:
    """An unsigned 64-bit value as the int64 torch holds it."""
    return u - (1 << 64) if u >= (1 << 63) else u


def _lsr(z: Any, k: int) -> Any:
    """A logical right shift of an int64 tensor."""
    return (z >> k).bitwise_and_((1 << (64 - k)) - 1)


def mix64_tensor(z: Any) -> Any:
    """SplitMix64's finaliser over an int64 tensor (wrapping arithmetic)."""
    out = (z ^ _lsr(z, 30)).mul_(_signed(_MIX1))
    out.bitwise_xor_(_lsr(out, 27)).mul_(_signed(_MIX2))
    return out.bitwise_xor_(_lsr(out, 31))


def _dropout_threshold(p: float) -> int:
    """Exact int64 threshold ``t`` so ``(top >= t) == ((top * 2^-53) >= p)`` for all 53-bit ``top``."""
    return int(math.ceil(math.ldexp(p, 53)))


def _draw_z(stream: int, keys: Any, row_elements: int, device: Any) -> Any:
    """SplitMix64 int64 hashes on ``device``, shaped ``(keys.shape[0], row_elements)``."""
    import torch

    p = torch.arange(1, row_elements + 1, dtype=torch.int64, device=device).unsqueeze(0)
    k = keys.to(dtype=torch.int64, device=device).unsqueeze(1)
    return mix64_tensor(k * _signed(_MIX1) + (p * _signed(_MIX2) + _signed(stream)))


def draw(stream: int, keys: Any, row_elements: int, normal: bool, device: Any = None) -> Any:
    """The draws of a node whose stream is ``stream`` (spec §4): one row per key,
    ``row_elements`` each, uniform on [0, 1) or standard normal, as f64 on
    ``device`` (defaulting to ``keys.device``)."""
    import torch

    dev = keys.device if device is None else torch.device(device)
    n = keys.shape[0]
    if n == 0 or row_elements == 0:
        return torch.zeros((n, row_elements), dtype=torch.float64, device=dev)
    z = _draw_z(stream, keys, row_elements, dev)
    top = _lsr(z, 11)
    if not normal:
        return top.to(torch.float64) * 2.0**-53
    u1 = (top + 1).to(torch.float64) * 2.0**-53
    u2 = _lsr(mix64_tensor(z), 11).to(torch.float64) * 2.0**-53
    return torch.sqrt(-2.0 * torch.log(u1)) * torch.cos(2.0 * math.pi * u2)


def torch_dtype(dtype: str) -> Any:
    import torch

    return getattr(torch, _TORCH_DTYPES[dtype])


def dtype_name(t: Any) -> str:
    """``float``, ``float64``, ``integer`` or ``boolean`` for a tensor (any other floating type is ``float``)."""
    import torch

    if t.dtype == torch.float64:
        return "float64"
    if t.dtype.is_floating_point:
        return "float"
    if t.dtype == torch.bool:
        return "boolean"
    return "integer"


_MAX_RUN_CACHE_ENTRIES = 64


@dataclass
class IntMeta:
    """Precomputed range & monotonicity metadata for an int64 tensor."""

    empty: bool = True
    min_val: int = 0
    max_val: int = 0
    has_sorted: bool = False
    non_decreasing: bool = True


def compute_cpu_int_meta(t: Any) -> IntMeta:
    """Compute min, max and (for 1-D tensors) non-decreasing flag on a CPU int64 tensor."""
    import numpy as np
    import torch

    if t.device.type != "cpu" or t.dtype != torch.int64:
        raise ValueError(f"compute_cpu_int_meta expects a CPU int64 tensor, got {t.device}/{t.dtype}")
    n = int(t.numel())
    if n == 0:
        return IntMeta(empty=True, has_sorted=(t.dim() == 1), non_decreasing=True)
    arr = t.contiguous().numpy()
    lo = int(arr.min())
    hi = int(arr.max())
    if t.dim() == 1:
        sorted_ok = True if n <= 1 else bool(np.all(arr[1:] >= arr[:-1]))
        return IntMeta(empty=False, min_val=lo, max_val=hi, has_sorted=True, non_decreasing=sorted_ok)
    return IntMeta(empty=False, min_val=lo, max_val=hi, has_sorted=False, non_decreasing=True)


class Interpreter:
    """Evaluates plans over torch tensors.

    Args:
        fn: The platform function's name, for error messages.
        device: The torch device every tensor lives on.
        training: Whether ``dropout`` drops.
        seed: What every draw's stream starts from (spec §4, Training and noise).
        recompute: Module names whose calls are checkpointed (recomputed in the
            backward pass) while training.
        step: The training step from 1, or 0 outside training; settable between steps.
    """

    def __init__(self, fn: str, device: Any, training: bool, seed: int, recompute: frozenset[str] = frozenset(), step: int = 0):
        self.fn = fn
        self.device = device
        self.training = training
        self.seed = int(seed)
        self.recompute = recompute
        self.weights: dict[str, Any] = {}
        self.demand: dict[int, dict[str, set[str | None]]] = {}
        self.path = 0
        self.step = step
        self._batch_int_meta: dict[int, tuple[int, IntMeta]] | None = None
        self._cache_depth = 0
        self._run_int_meta: dict[int, tuple[Any, int, IntMeta]] = {}
        self._run_seg_csr: dict[tuple[int, int], tuple[Any, int, Any, Any]] = {}

    @contextlib.contextmanager
    def batch_int_meta(self, meta: dict[int, tuple[int, IntMeta]] | None) -> Iterator[None]:
        """Bind precomputed CPU IntMeta for the current batch's device inputs."""
        prev = self._batch_int_meta
        self._batch_int_meta = meta
        try:
            yield
        finally:
            self._batch_int_meta = prev

    @property
    def step(self) -> int:
        return self._step

    @step.setter
    def step(self, value: int) -> None:
        """The step the draws' streams are refined by; resets the path to the call's root."""
        self._step = int(value)
        self.path = mix64(mix64((self.seed & _MASK64) ^ _SEED_SALT) + (self._step + 1) * _GAMMA)

    def _draw(
        self, plan: Plan, node: Node, like: Any, keys: Any, normal: bool, bad: Callable[[str], NnError],
        dtype: str = "float",
    ) -> Any:
        """A tensor shaped like ``like`` of the node's draws (spec §4, Training and noise)."""
        import torch

        dev = like.device
        rows = like.shape[0] if like.dim() >= 1 else 1
        row_elements = int(math.prod(like.shape[1:])) if like.dim() >= 1 else 1
        if keys is None:
            keys = torch.arange(rows, dtype=torch.int64, device=dev)
        elif keys.dim() != 1 or keys.shape[0] != rows:
            raise bad(f"keys must be an integer vector of {rows} entries, one per row of like")
        stream = mix64(self.path + (plan.index[node.name] + 1) * _GAMMA)
        target_dtype = torch.float64 if dtype == "float64" else torch.float32
        if rows == 0 or row_elements == 0:
            return torch.zeros(like.shape, dtype=target_dtype, device=dev)
        values = draw(stream, keys, row_elements, normal, device=dev)
        return values.reshape(like.shape).to(dtype=target_dtype)

    def _dropout_keep(self, plan: Plan, node: Node, like: Any, p: float) -> Any:
        """Boolean keep mask for dropout, computed directly on ``like.device`` in int64
        (bit-identical to ``(top.to(float64) * 2^-53) >= p`` without float64 allocation)."""
        import torch

        dev = like.device
        rows = like.shape[0] if like.dim() >= 1 else 1
        row_elements = int(math.prod(like.shape[1:])) if like.dim() >= 1 else 1
        if rows == 0 or row_elements == 0:
            return torch.empty(like.shape, dtype=torch.bool, device=dev)
        keys = torch.arange(rows, dtype=torch.int64, device=dev)
        stream = mix64(self.path + (plan.index[node.name] + 1) * _GAMMA)
        top = _lsr(_draw_z(stream, keys, row_elements, dev), 11)
        return (top >= _dropout_threshold(p)).reshape(like.shape)

    # ------------------------------------------------------------------ entry

    def run(self, plan: Plan, weights: dict[str, Any], inputs: dict[str, Any], operands: list[str]) -> dict[str, Any]:
        """The tensors the operands name, given the batch's inputs (checked
        against the plan) and the prepared weights."""
        self._cache_depth += 1
        try:
            self.weights = weights
            for name, spec in plan.inputs.items():
                if name not in inputs:
                    raise NnError(f"{self.fn}: the batch has no input '{name}'")
                t = inputs[name]
                if dtype_name(t) != spec.dtype:
                    raise NnError(f"{self.fn}: input '{name}' is {dtype_name(t)} but the network declares {spec.dtype}")
                if t.dim() != spec.rank:
                    raise NnError(f"{self.fn}: input '{name}' has rank {t.dim()} but the network declares rank {spec.rank}")
            return self._eval(plan, inputs, "", operands)
        finally:
            self._cache_depth -= 1
            if self._cache_depth == 0:
                self._run_int_meta.clear()
                self._run_seg_csr.clear()

    # ------------------------------------------------------------- evaluation

    def _eval(self, plan: Plan, bound: dict[str, Any], prefix: str, operands: list[str]) -> dict[str, Any]:
        env: dict[str, Any] = dict(bound)
        for name in plan.params:
            full = prefix + name
            if full not in self.weights:
                raise NnError(f"{self.fn}: the weights have no parameter '{full}'")
            env[name] = self.weights[full]
        wanted = self._wanted(plan, operands)
        for node in needed_nodes(plan, operands):
            env[node.name] = self._node(plan, node, env, prefix, wanted.get(node.name, set()))
        return {operand: self._get(env, operand) for operand in operands}

    @staticmethod
    def _wanted(plan: Plan, operands: list[str]) -> dict[str, set[str | None]]:
        """Which tensors of each many-tensor node are demanded (``None``: its one)."""
        wanted: dict[str, set[str | None]] = {}
        stack = list(operands)
        seen: set[str] = set()
        while stack:
            operand = stack.pop()
            if operand in plan.params or operand in plan.inputs:
                continue
            head, sub = split_operand(operand)
            if head not in plan.index:
                continue
            wanted.setdefault(head, set()).add(sub)
            if head in seen:
                continue
            seen.add(head)
            stack.extend(operands_of(plan.nodes[plan.index[head]]))
        return wanted

    def _get(self, env: dict[str, Any], operand: str) -> Any:
        if operand in env and not isinstance(env[operand], dict):
            return env[operand]
        head, sub = split_operand(operand)
        value = env[head]
        if isinstance(value, dict):
            if sub is None:
                if len(value) == 1:
                    return next(iter(value.values()))
                raise NnError(f"{self.fn}: '{head}' holds several tensors: name one as '{head}.<name>'")
            return value[sub]
        return value

    # ------------------------------------------------------------------- nodes

    def _node(self, plan: Plan, node: Node, env: dict[str, Any], prefix: str, wanted: set[str | None]) -> Any:
        import torch
        import torch.nn.functional as F

        op, a = node.op, node.args

        def bad(what: str) -> NnError:
            return NnError(f"{self.fn}: node '{node.name}': {op}: {what}")

        def g(field_name: str) -> Any:
            return self._get(env, a[field_name])

        def opt(field_name: str) -> Any:
            return None if a[field_name] is None else self._get(env, a[field_name])

        def axis_of(t: Any, axis: int) -> int:
            if not -t.dim() <= axis < t.dim():
                raise bad(f"axis {axis} is outside a rank of {t.dim()}")
            return axis % t.dim()

        if op == "call":
            return self._call(plan, node, env, prefix, wanted, bad)
        if op == "loop":
            return self._loop(plan, node, env, prefix, bad)

        # ---- indexing and layout
        if op == "gather":
            table, index = g("table"), g("index")
            if table.dim() == 0:
                raise bad("table must have a first dimension")
            self._check_index(index, table.shape[0], bad, "index")
            return table[index]
        if op == "take_along":
            x, index = g("x"), g("index")
            if x.dim() == 0:
                raise bad("x must have an axis")
            axis = axis_of(x, a["axis"])
            if index.dim() != x.dim():
                raise bad(f"index has rank {index.dim()} but x has rank {x.dim()}")
            for k in range(x.dim()):
                if k != axis and index.shape[k] != x.shape[k]:
                    raise bad(f"index is shaped {list(index.shape)} but x is {list(x.shape)}: they differ off the axis")
            self._check_index(index, x.shape[axis], bad, "index")
            return torch.gather(x, axis, index)
        if op == "mask_select":
            x, mask = g("x"), g("mask")
            if x.dim() < 1 or mask.dim() != 1 or mask.shape[0] != x.shape[0]:
                raise bad("mask is a boolean vector with one entry per row of x")
            return x[mask]
        if op == "mask_indices":
            mask = g("mask")
            if mask.dim() != 1:
                raise bad("mask is a boolean vector")
            return torch.nonzero(mask).reshape(-1)
        if op == "repeat":
            x, counts = g("x"), g("counts")
            if x.dim() < 1 or counts.dim() != 1 or counts.shape[0] != x.shape[0]:
                raise bad("counts is an integer vector with one entry per row of x")
            cm = self._get_int_meta(counts, need_sorted=False)
            if not cm.empty and cm.min_val < 0:
                raise bad("counts must not be negative")
            return torch.repeat_interleave(x, counts, dim=0)
        if op == "range":
            stop = g("stop")
            if stop.dim() != 0:
                raise bad("stop must be an integer of rank 0")
            return torch.arange(int(a["start"]), int(stop.item()), int(a["step"]), dtype=torch.int64, device=self.device)
        if op == "searchsorted":
            sorted_t, values = g("sorted"), g("values")
            if sorted_t.dim() != 1:
                raise bad("sorted is a vector")
            return torch.searchsorted(sorted_t, values, right=bool(a["right"]))
        if op == "embedding_bag":
            table, index, segments, size = g("table"), g("index"), g("segments"), g("size")
            weights = opt("weights")
            if table.dim() < 1 or index.dim() != 1 or segments.dim() != 1:
                raise bad("table has a first dimension, index and segments are vectors")
            if index.shape[0] != segments.shape[0]:
                raise bad(f"index has {index.shape[0]} entries but segments has {segments.shape[0]}")
            if weights is not None and tuple(weights.shape) != (index.shape[0],):
                raise bad(f"weights must have {index.shape[0]} entries")
            n_seg = self._segments(size, bad)
            self._check_index(index, table.shape[0], bad, "index")
            seg_meta = self._check_index(segments, n_seg, bad, "segments", need_sorted=True)
            n_rows = int(table.shape[0])
            trailing = int(table.numel() // n_rows) if n_rows > 0 else 0
            if index.shape[0] == 0 or n_seg == 0 or n_rows == 0 or trailing == 0:
                rows = table[index]
                if weights is not None:
                    rows = rows * weights.reshape(-1, *([1] * (rows.dim() - 1)))
                out = torch.zeros((n_seg, *table.shape[1:]), dtype=rows.dtype, device=rows.device)
                return out.index_add(0, segments, rows)
            perm, offsets = self._segment_csr(segments, n_seg, seg_meta.non_decreasing)
            idx_arg = index[perm] if perm is not None else index.contiguous()
            table2d = table if (table.dim() == 2 and table.is_contiguous()) else table.reshape(n_rows, trailing).contiguous()
            w_arg = None
            if weights is not None:
                out_dtype = torch.result_type(table2d, weights)
                if table2d.dtype != out_dtype:
                    table2d = table2d.to(dtype=out_dtype)
                w_arg = weights[perm] if perm is not None else weights
                if w_arg.dtype != out_dtype:
                    w_arg = w_arg.to(dtype=out_dtype)
                w_arg = w_arg.contiguous()
            out = F.embedding_bag(idx_arg, table2d, offsets, mode="sum", per_sample_weights=w_arg)
            if table.dim() != 2:
                out = out.reshape(n_seg, *table.shape[1:])
            return out
        if op == "segment_reduce":
            x, segments, size = g("x"), g("segments"), g("size")
            reduce = a["reduce"][0]
            if x.dim() < 1 or segments.dim() != 1 or segments.shape[0] != x.shape[0]:
                raise bad("segments is a vector with one id per row of x")
            n_seg = self._segments(size, bad)
            self._check_index(segments, n_seg, bad, "segments")
            out = torch.zeros((n_seg, *x.shape[1:]), dtype=x.dtype, device=x.device)
            if reduce == "sum":
                return out.index_add(0, segments, x)
            if reduce == "mean":
                total = out.index_add(0, segments, x)
                counts = torch.bincount(segments, minlength=n_seg).to(x.dtype).clamp(min=1)
                return total / counts.reshape(-1, *([1] * (x.dim() - 1)))
            idx = segments.reshape(-1, *([1] * (x.dim() - 1))).expand_as(x)
            return out.scatter_reduce(0, idx, x, reduce="amax" if reduce == "max" else "amin", include_self=False)
        if op in ("segment_softmax", "segment_log_softmax"):
            x, segments = g("x"), g("segments")
            if x.dim() < 1 or segments.dim() != 1 or segments.shape[0] != x.shape[0]:
                raise bad("segments is a vector with one id per row of x")
            if x.shape[0] == 0:
                return x
            sm = self._get_int_meta(segments, need_sorted=False)
            if sm.min_val < 0:
                raise bad("a segment id is negative")
            n_seg = sm.max_val + 1
            idx = segments.reshape(-1, *([1] * (x.dim() - 1))).expand_as(x)
            seg_max = torch.zeros((n_seg, *x.shape[1:]), dtype=x.dtype, device=x.device).scatter_reduce(
                0, idx, x.detach(), reduce="amax", include_self=False
            )
            shifted = x - seg_max[segments]
            e = torch.exp(shifted)
            seg_sum = torch.zeros((n_seg, *x.shape[1:]), dtype=x.dtype, device=x.device).index_add(0, segments, e)
            if op == "segment_softmax":
                return e / seg_sum[segments]
            return shifted - torch.log(seg_sum[segments])
        if op == "scatter_add":
            x, index, size = g("x"), g("index"), g("size")
            if x.dim() < 1 or index.dim() != 1 or index.shape[0] != x.shape[0]:
                raise bad("index is a vector with one entry per row of x")
            n_seg = self._segments(size, bad)
            self._check_index(index, n_seg, bad, "index")
            out = torch.zeros((n_seg, *x.shape[1:]), dtype=x.dtype, device=x.device)
            return out.index_add(0, index, x)
        if op == "scatter_update":
            target, index, values = g("target"), g("index"), g("values")
            if target.dim() < 1 or index.dim() != 1:
                raise bad("target has a first dimension and index is a vector")
            self._check_index(index, target.shape[0], bad, "index")
            m = index.shape[0]
            expected = (m, *target.shape[1:])
            try:
                vals = torch.broadcast_to(values, expected)
            except RuntimeError as e:
                raise bad(f"cannot broadcast values {list(values.shape)} to {list(expected)}") from e
            if m == 0:
                return target
            return target.index_put((index,), vals.to(target.dtype), accumulate=False)
        if op == "concat":
            xs = [self._get(env, name) for name in a["inputs"]]
            ranks = {x.dim() for x in xs}
            if len(ranks) != 1:
                raise bad("inputs must have one rank")
            axis = axis_of(xs[0], a["axis"])
            for x in xs[1:]:
                if [d for i, d in enumerate(x.shape) if i != axis] != [d for i, d in enumerate(xs[0].shape) if i != axis]:
                    raise bad("inputs must agree in every dimension but the axis")
            return torch.cat(xs, axis)
        if op == "split":
            x = g("x")
            axis = axis_of(x, a["axis"])
            sizes = [int(s) for s in a["sizes"]]
            if sum(sizes) != x.shape[axis]:
                raise bad(f"sizes sum to {sum(sizes)} but the axis has {x.shape[axis]}")
            return torch.split(x, sizes, axis)[int(a["part"])]
        if op == "slice":
            x = g("x")
            axis = axis_of(x, a["axis"])
            window: list[Any] = [slice(None)] * x.dim()
            window[axis] = slice(int(a["start"]), None if a["stop"] is None else int(a["stop"]))
            return x[tuple(window)]
        if op == "pad":
            x = g("x")
            axis = axis_of(x, a["axis"])
            before, after = int(a["before"]), int(a["after"])
            if a["mode"][0] == "zeros":
                pads = [0, 0] * (x.dim() - 1 - axis) + [before, after]
                if x.dtype == torch.bool:
                    return F.pad(x.to(torch.uint8), pads).bool()
                return F.pad(x, pads)
            n = x.shape[axis]
            if n == 0:
                raise bad("an empty axis cannot be replicated")
            index_t = torch.arange(-before, n + after, device=x.device).clamp(0, n - 1)
            return x.index_select(axis, index_t)
        if op == "reshape":
            x = g("x")
            try:
                return x.reshape([int(d) for d in a["shape"]])
            except RuntimeError as e:
                raise bad(f"cannot reshape {list(x.shape)} to {list(a['shape'])}") from e
        if op == "permute":
            x = g("x")
            if len(a["axes"]) != x.dim():
                raise bad(f"axes has {len(a['axes'])} entries but the rank is {x.dim()}")
            return x.permute([int(d) for d in a["axes"]])
        if op == "broadcast":
            x, like = g("x"), g("like")
            try:
                return torch.broadcast_to(x, like.shape)
            except RuntimeError as e:
                raise bad(f"cannot broadcast {list(x.shape)} to {list(like.shape)}") from e
        if op == "where":
            return self._broadcast3(torch.where, g("cond"), g("a"), g("b"), bad)
        if op == "constant":
            tag, value = a["value"]
            return torch.tensor(value, dtype=torch_dtype(tag), device=self.device)
        if op == "cast":
            x = g("x")
            target = a["dtype"][0]
            if target == "boolean":
                return x != 0
            if target == "integer" and x.dtype.is_floating_point:
                if not bool(torch.isfinite(x).all()):
                    raise bad("cannot cast a non-finite float to integer")
                return x.trunc().to(torch.int64)
            return x.to(torch_dtype(target))
        if op == "shape_of":
            x = g("x")
            if x.dim() == 0:
                raise bad("x must have an axis")
            axis = axis_of(x, a["axis"])
            return torch.tensor(x.shape[axis], dtype=torch.int64, device=self.device)

        # ---- dense
        if op == "linear":
            x, w, b = g("x"), g("weight"), opt("bias")
            if x.dim() < 1 or w.dim() != 2:
                raise bad("x has a last dimension and weight is a matrix [out, in]")
            if x.shape[-1] != w.shape[1]:
                raise bad(f"x has {x.shape[-1]} columns but weight has {w.shape[1]}")
            if b is not None and tuple(b.shape) != (w.shape[0],):
                raise bad(f"bias must have {w.shape[0]} entries")
            return F.linear(x, w, b)
        if op == "einsum":
            xs = [self._get(env, name) for name in a["inputs"]]
            try:
                return torch.einsum(a["subscripts"], *xs)
            except RuntimeError as e:
                raise bad(str(e).splitlines()[0]) from e
        if op == "conv1d":
            x, w, b = g("x"), g("weight"), opt("bias")
            if x.dim() != 3 or w.dim() != 3:
                raise bad("x is [N, C_in, L] and weight is [C_out, C_in/groups, K]")
            groups = int(a["groups"])
            if x.shape[1] != w.shape[1] * groups or w.shape[0] % groups:
                raise bad(f"x has {x.shape[1]} channels but weight takes {w.shape[1]} × {groups} groups")
            length = (x.shape[2] - int(a["dilation"]) * (w.shape[2] - 1) - 1) // int(a["stride"]) + 1
            if length <= 0:
                raise bad(f"the kernel does not fit a length of {x.shape[2]}")
            return F.conv1d(x, w, b, stride=int(a["stride"]), dilation=int(a["dilation"]), groups=groups)
        if op == "conv2d":
            x, w, b = g("x"), g("weight"), opt("bias")
            if x.dim() != 4 or w.dim() != 4:
                raise bad("x is [N, C_in, H, W] and weight is [C_out, C_in/groups, KH, KW]")
            groups = int(a["groups"])
            if x.shape[1] != w.shape[1] * groups or w.shape[0] % groups:
                raise bad(f"x has {x.shape[1]} channels but weight takes {w.shape[1]} × {groups} groups")
            sh, sw = int(a["stride"][0]), int(a["stride"][1])
            dh, dw = int(a["dilation"][0]), int(a["dilation"][1])
            oh = (x.shape[2] - dh * (w.shape[2] - 1) - 1) // sh + 1
            ow = (x.shape[3] - dw * (w.shape[3] - 1) - 1) // sw + 1
            if oh <= 0 or ow <= 0:
                raise bad(f"the kernel does not fit a spatial size of [{x.shape[2]}, {x.shape[3]}]")
            return F.conv2d(x, w, b, stride=(sh, sw), dilation=(dh, dw), groups=groups)
        if op == "avg_pool1d":
            x = g("x")
            if x.dim() != 3:
                raise bad("x is [N, C, L]")
            if x.shape[2] < int(a["kernel"]):
                raise bad(f"the kernel does not fit a length of {x.shape[2]}")
            return F.avg_pool1d(x, int(a["kernel"]), int(a["stride"]))
        if op == "max_pool1d":
            x = g("x")
            if x.dim() != 3:
                raise bad("x is [N, C, L]")
            if x.shape[2] < int(a["kernel"]):
                raise bad(f"the kernel does not fit a length of {x.shape[2]}")
            return F.max_pool1d(x, int(a["kernel"]), int(a["stride"]))
        if op == "max_pool2d":
            x = g("x")
            if x.dim() != 4:
                raise bad("x is [N, C, H, W]")
            kh, kw = int(a["kernel"][0]), int(a["kernel"][1])
            sh, sw = int(a["stride"][0]), int(a["stride"][1])
            if x.shape[2] < kh or x.shape[3] < kw:
                raise bad(f"the kernel does not fit a spatial size of [{x.shape[2]}, {x.shape[3]}]")
            return F.max_pool2d(x, (kh, kw), (sh, sw))
        if op == "upsample_nearest":
            x = g("x")
            if x.dim() < 1:
                raise bad("x has a last dimension")
            return x.repeat_interleave(int(a["scale"]), dim=-1)
        if op == "upsample_linear":
            x = g("x")
            if x.dim() != 3:
                raise bad("x is [N, C, L]")
            if x.shape[2] < 1:
                raise bad("the last axis must not be empty")
            return F.interpolate(x, size=x.shape[2] * int(a["scale"]), mode="linear", align_corners=False)
        if op == "layer_norm":
            x, w, b = g("x"), opt("weight"), opt("bias")
            if x.dim() < 1:
                raise bad("x has a last dimension")
            d = x.shape[-1]
            for name, t in (("weight", w), ("bias", b)):
                if t is not None and tuple(t.shape) != (d,):
                    raise bad(f"{name} must have {d} entries")
            return F.layer_norm(x, (d,), w, b, float(a["eps"]))
        if op == "rms_norm":
            x, w = g("x"), opt("weight")
            if x.dim() < 1:
                raise bad("x has a last dimension")
            d = x.shape[-1]
            if w is not None and tuple(w.shape) != (d,):
                raise bad(f"weight must have {d} entries")
            return F.rms_norm(x, (d,), w, float(a["eps"]))
        if op == "group_norm":
            x, w, b = g("x"), opt("weight"), opt("bias")
            if x.dim() < 2:
                raise bad("x is [N, C, ...]")
            groups = int(a["groups"])
            if x.shape[1] % groups:
                raise bad(f"{x.shape[1]} channels are not a multiple of {groups} groups")
            for name, t in (("weight", w), ("bias", b)):
                if t is not None and tuple(t.shape) != (x.shape[1],):
                    raise bad(f"{name} must have {x.shape[1]} entries")
            return F.group_norm(x, groups, w, b, float(a["eps"]))

        # ---- element-wise
        if op in (
            "add", "sub", "mul", "div", "pow", "maximum", "minimum",
            "eq", "ne", "lt", "le", "gt", "ge", "logical_and", "logical_or",
        ):
            fns: dict[str, Callable[..., Any]] = {
                "add": torch.add, "sub": torch.sub, "mul": torch.mul, "div": torch.div, "pow": torch.pow,
                "maximum": torch.maximum, "minimum": torch.minimum,
                "eq": torch.eq, "ne": torch.ne, "lt": torch.lt, "le": torch.le, "gt": torch.gt, "ge": torch.ge,
                "logical_and": torch.logical_and, "logical_or": torch.logical_or,
            }
            return self._broadcast2(fns[op], g("a"), g("b"), bad)
        if op == "floor_div":
            x, y = g("a"), g("b")
            if y.numel() > 0 and bool((y == 0).any()):
                raise bad("integer division by zero")
            return self._broadcast2(lambda u, v: torch.div(u, v, rounding_mode="floor"), x, y, bad)
        if op == "remainder":
            x, y = g("a"), g("b")
            if not x.dtype.is_floating_point and y.numel() > 0 and bool((y == 0).any()):
                raise bad("integer division by zero")
            return self._broadcast2(torch.remainder, x, y, bad)
        if op == "neg":
            return -g("x")
        if op == "abs":
            return g("x").abs()
        if op == "floor":
            return torch.floor(g("x"))
        if op == "ceil":
            return torch.ceil(g("x"))
        if op == "round":
            return torch.round(g("x"))
        if op == "exp":
            return torch.exp(g("x"))
        if op == "expm1":
            return torch.expm1(g("x"))
        if op == "log":
            return torch.log(g("x"))
        if op == "log1p":
            return torch.log1p(g("x"))
        if op == "sqrt":
            return torch.sqrt(g("x"))
        if op == "erf":
            return torch.erf(g("x"))
        if op == "lgamma":
            return torch.lgamma(g("x"))
        if op == "softplus":
            return F.softplus(g("x"))
        if op == "sigmoid":
            return torch.sigmoid(g("x"))
        if op == "tanh":
            return torch.tanh(g("x"))
        if op == "relu":
            return F.relu(g("x"))
        if op == "gelu":
            return F.gelu(g("x"), approximate="tanh" if a["approximate"][0] == "tanh" else "none")
        if op == "silu":
            return F.silu(g("x"))
        if op == "clamp":
            return torch.clamp(g("x"), min=a["min"], max=a["max"])
        if op == "sin":
            return torch.sin(g("x"))
        if op == "cos":
            return torch.cos(g("x"))
        if op == "nan_to_num":
            return torch.nan_to_num(g("x"), nan=float(a["nan"]), posinf=float(a["posinf"]), neginf=float(a["neginf"]))
        if op == "is_nan":
            return torch.isnan(g("x"))
        if op == "is_finite":
            return torch.isfinite(g("x"))
        if op == "normal_cdf":
            return torch.special.ndtr(g("x"))
        if op == "log_normal_cdf":
            return torch.special.log_ndtr(g("x"))
        if op == "normal_quantile":
            return torch.special.ndtri(g("x"))
        if op == "log1mexp":
            x = g("x")
            small = x > -math.log(2.0)
            neg_one = torch.full_like(x, -1.0)
            return torch.where(
                small,
                torch.log(-torch.expm1(torch.where(small, x, neg_one))),
                torch.log1p(-torch.exp(torch.where(small, neg_one, x))),
            )
        if op == "logical_not":
            return torch.logical_not(g("x"))

        # ---- along an axis
        if op in AXIS_OPS:
            x = g("x")
            if x.dim() == 0:
                raise bad("x must have an axis")
            axis = axis_of(x, a["axis"])
            if op in ("max", "min", "argmax", "argmin") and x.shape[axis] == 0:
                raise bad("the axis is empty")
            if op == "sum":
                return x.sum(axis)
            if op == "mean":
                return x.mean(axis) if x.shape[axis] > 0 else x.sum(axis)
            if op == "max":
                return x.amax(axis)
            if op == "min":
                return x.amin(axis)
            if op == "logsumexp":
                return torch.logsumexp(x, axis)
            if op == "softmax":
                return torch.softmax(x, axis)
            if op == "log_softmax":
                return torch.log_softmax(x, axis)
            if op == "cumsum":
                return x.cumsum(axis)
            if op == "cummax":
                return x.cummax(axis).values
            if op == "cummin":
                return x.cummin(axis).values
            if op == "argmax":
                return x.argmax(axis)
            if op == "argmin":
                return x.argmin(axis)
        if op == "argsort":
            x = g("x")
            if x.dim() == 0:
                raise bad("x must have an axis")
            axis = axis_of(x, a["axis"])
            return torch.argsort(x, dim=axis, descending=bool(a["descending"]), stable=True)

        # ---- attention
        if op == "attention":
            return self._attention(plan, node, a, env, bad)
        if op == "rotary":
            x, positions = g("x"), g("positions")
            heads = int(a["heads"])
            if x.dim() < 2:
                raise bad("x is [..., T, d]")
            d = x.shape[-1]
            if d % heads:
                raise bad(f"d = {d} is not a multiple of heads = {heads}")
            dh = d // heads
            if dh % 2:
                raise bad(f"the head dimension {dh} is odd")
            if tuple(positions.shape) != tuple(x.shape[:-1]):
                raise bad(f"positions must be shaped {list(x.shape[:-1])}")
            half = dh // 2
            # the inverse frequencies in double, then the tensor's precision (§4): one value
            # on every runner for every head dimension, not only the powers of two
            inv = (float(a["base"]) ** (-torch.arange(half, device=x.device, dtype=torch.float64) * 2.0 / dh)).to(x.dtype)
            angle = positions.to(x.dtype).unsqueeze(-1) * inv
            cos = angle.cos().unsqueeze(-2)
            sin = angle.sin().unsqueeze(-2)
            xh = x.reshape(*x.shape[:-1], heads, dh)
            if a["convention"][0] == "interleaved":
                pairs = xh.reshape(*x.shape[:-1], heads, half, 2)
                x1, x2 = pairs[..., 0], pairs[..., 1]
                out = torch.stack([x1 * cos - x2 * sin, x2 * cos + x1 * sin], -1)
                return out.reshape(x.shape)
            x1, x2 = xh[..., :half], xh[..., half:]
            out = torch.cat([x1 * cos - x2 * sin, x2 * cos + x1 * sin], -1)
            return out.reshape(x.shape)

        # ---- training and noise
        if op == "dropout":
            x = g("x")
            p = float(a["p"])
            if not self.training or p == 0.0:
                return x
            keep = self._dropout_keep(plan, node, x, p)
            return x * keep.to(x.dtype) * (1.0 / (1.0 - p))
        if op == "stop_gradient":
            return g("x").detach()
        if op in ("random_normal", "random_uniform"):
            like = g("like")
            dt = "float" if a["dtype"] is None else a["dtype"][0]
            return self._draw(plan, node, like, opt("keys"), op == "random_normal", bad, dtype=dt)
        raise bad("unknown operation")

    # ---------------------------------------------------------------- helpers

    def _get_int_meta(self, t: Any, need_sorted: bool) -> IntMeta:
        import numpy as np
        import torch

        if t.numel() == 0:
            return IntMeta(empty=True, has_sorted=(t.dim() == 1), non_decreasing=True)
        tid = id(t)
        ver = int(t._version)
        if self._batch_int_meta is not None:
            bentry = self._batch_int_meta.get(tid)
            if bentry is not None and bentry[0] == ver:
                m = bentry[1]
                if not need_sorted or m.has_sorted:
                    return m
        rentry = self._run_int_meta.get(tid)
        if rentry is not None and rentry[1] == ver:
            m = rentry[2]
            if not need_sorted or m.has_sorted:
                return m
            if t.dim() == 1:
                if t.shape[0] <= 1:
                    m.non_decreasing = True
                elif t.device.type != "cuda":
                    arr = t.contiguous().numpy()
                    m.non_decreasing = bool(np.all(arr[1:] >= arr[:-1]))
                else:
                    with torch.no_grad():
                        m.non_decreasing = not bool((t[1:] < t[:-1]).any().item())
                m.has_sorted = True
            return m
        if t.device.type != "cuda":
            m = compute_cpu_int_meta(t)
        elif need_sorted and t.dim() == 1 and t.shape[0] > 1:
            with torch.no_grad():
                stats = torch.stack([t.min(), t.max(), (t[1:] < t[:-1]).any().to(torch.int64)]).cpu().tolist()
            m = IntMeta(
                empty=False, min_val=int(stats[0]), max_val=int(stats[1]),
                has_sorted=True, non_decreasing=(stats[2] == 0),
            )
        else:
            with torch.no_grad():
                stats = torch.stack([t.min(), t.max()]).cpu().tolist()
            m = IntMeta(
                empty=False, min_val=int(stats[0]), max_val=int(stats[1]),
                has_sorted=(t.dim() == 1 and t.shape[0] <= 1), non_decreasing=True,
            )
        if len(self._run_int_meta) < _MAX_RUN_CACHE_ENTRIES:
            self._run_int_meta[tid] = (t, ver, m)
        return m

    def _check_index(
        self, index: Any, n: int, bad: Callable[[str], NnError], what: str, need_sorted: bool = False,
    ) -> IntMeta:
        m = self._get_int_meta(index, need_sorted)
        if not m.empty and (m.min_val < 0 or m.max_val >= n):
            raise bad(f"{what} {m.min_val if m.min_val < 0 else m.max_val} is outside 0 .. {n - 1}")
        return m

    def _segment_csr(self, segments: Any, n_seg: int, non_decreasing: bool) -> tuple[Any, Any]:
        import torch

        key = (id(segments), n_seg)
        ver = int(segments._version)
        cached = self._run_seg_csr.get(key)
        if cached is not None and cached[1] == ver:
            return cached[2], cached[3]
        with torch.no_grad():
            if non_decreasing:
                perm = None
                offsets = torch.searchsorted(
                    segments.contiguous(), torch.arange(n_seg, dtype=torch.int64, device=segments.device)
                )
            else:
                sorted_seg, perm = torch.sort(segments, stable=True)
                offsets = torch.searchsorted(
                    sorted_seg, torch.arange(n_seg, dtype=torch.int64, device=segments.device)
                )
        if len(self._run_seg_csr) < _MAX_RUN_CACHE_ENTRIES:
            self._run_seg_csr[key] = (segments, ver, perm, offsets)
        return perm, offsets

    @staticmethod
    def _segments(size: Any, bad: Callable[[str], NnError]) -> int:
        if size.dim() == 0:
            raise bad("size must have a first dimension: the number of segments")
        return int(size.shape[0])

    @staticmethod
    def _broadcast2(f: Callable[..., Any], x: Any, y: Any, bad: Callable[[str], NnError]) -> Any:
        try:
            return f(x, y)
        except RuntimeError as e:
            raise bad(f"cannot broadcast {list(x.shape)} with {list(y.shape)}") from e

    @staticmethod
    def _broadcast3(f: Callable[..., Any], x: Any, y: Any, z: Any, bad: Callable[[str], NnError]) -> Any:
        try:
            return f(x, y, z)
        except RuntimeError as e:
            raise bad(f"cannot broadcast {list(x.shape)}, {list(y.shape)} and {list(z.shape)}") from e

    def _attention(
        self, plan: Plan, node: Node, a: dict[str, Any], env: dict[str, Any], bad: Callable[[str], NnError],
    ) -> Any:
        import torch
        import torch.nn.functional as F

        q, k, v = self._get(env, a["q"]), self._get(env, a["k"]), self._get(env, a["v"])
        heads = int(a["heads"])
        bias = None if a["bias"] is None else self._get(env, a["bias"])
        if q.dim() < 2 or k.dim() != q.dim() or v.dim() != q.dim():
            raise bad("q, k and v have one rank of at least 2")
        d = q.shape[-1]
        if d % heads:
            raise bad(f"d = {d} is not a multiple of heads = {heads}")
        dh = d // heads
        if k.shape[-1] != v.shape[-1]:
            raise bad("k and v share their last dimension")
        if dh == 0:
            if k.shape[-1] != 0:
                raise bad("q, k and v share their last dimension")
            kv_heads = heads
        else:
            if k.shape[-1] % dh != 0:
                raise bad(f"k and v last dimension {k.shape[-1]} is not a multiple of head dimension {dh}")
            kv_heads = k.shape[-1] // dh
            if kv_heads < 1 or heads % kv_heads != 0:
                raise bad(f"kv_heads = {kv_heads} must divide heads = {heads}")
        if k.shape[-2] != v.shape[-2]:
            raise bad("k and v have the same number of keys")
        if tuple(q.shape[:-2]) != tuple(k.shape[:-2]) or tuple(q.shape[:-2]) != tuple(v.shape[:-2]):
            raise bad("q, k and v share their leading dimensions")
        lead, tq, tk = tuple(q.shape[:-2]), q.shape[-2], k.shape[-2]
        scale = 1.0 / math.sqrt(dh) if a["scale"] is None else float(a["scale"])
        mask = a["mask"]
        tag = None if mask is None else mask[0]
        payload = None if mask is None else mask[1]
        drop = a["dropout"]
        drop_tag, drop_arg = ("none", 0.0) if drop is None else drop
        drop_p = 0.0 if drop_tag == "none" or not self.training else float(drop_arg)
        drop_mode = "none" if drop_p == 0.0 else drop_tag

        # Structured masks run in memory proportional to the allowed pairs (spec §4, Attention).
        if tag == "segments" and bias is None and drop_mode != "deterministic":
            assert payload is not None
            ids = self._segment_ids(payload, env, lead, tq, tk, bad)
            return self._attention_segments(
                q, k, v, heads, kv_heads, dh, ids, bool(payload["causal"]), scale,
                drop_p if drop_mode == "fused" else 0.0,
            )
        if tag == "key_sets":
            ptr, keys = self._key_sets(payload, env, lead, tq, tk, bad)
            total = keys.shape[0]
            if bias is None or (bias.dim() == 2 and bias.shape[0] == total and bias.shape[1] in (heads, 1)):
                return self._attention_key_sets(
                    plan, node, q, k, v, heads, kv_heads, dh, ptr, keys, scale,
                    bias, drop_mode, drop_p, bad,
                )

        qh = q.reshape(*lead, tq, heads, dh).transpose(-3, -2)
        kh = k.reshape(*lead, tk, kv_heads, dh).transpose(-3, -2)
        vh = v.reshape(*lead, tk, kv_heads, dh).transpose(-3, -2)
        if kv_heads != heads:
            rep = heads // kv_heads
            kh = kh.repeat_interleave(rep, dim=-3)
            vh = vh.repeat_interleave(rep, dim=-3)

        # Fused SDPA fast path for none/causal with fused dropout and no bias
        if tag in (None, "none", "causal") and bias is None and drop_mode == "fused" and tq > 0 and tk > 0:
            if tag == "causal" and tq != tk:
                raise bad("a causal mask needs Tq = Tk")
            out = F.scaled_dot_product_attention(
                qh, kh, vh, is_causal=(tag == "causal"), dropout_p=drop_p, scale=scale,
            )
            return out.transpose(-3, -2).reshape(*lead, tq, d)

        allowed = self._mask(tag, payload, env, lead, tq, tk, q.device, bad)
        scores = torch.matmul(qh, kh.transpose(-1, -2)) * scale
        if bias is not None:
            try:
                scores = scores + bias
            except RuntimeError as e:
                raise bad(f"cannot broadcast the bias {list(bias.shape)} to {list(scores.shape)}") from e
        any_allowed_scores = None
        if allowed is not None:
            any_allowed = allowed.any(-1)
            blocked = torch.logical_not(allowed) & any_allowed.unsqueeze(-1)
            scores = scores.masked_fill(blocked.unsqueeze(-3), float("-inf"))
        if bias is not None:
            valid = ~torch.isneginf(scores)
            any_valid = valid.any(-1)
            if not bool(any_valid.all()):
                any_allowed_scores = any_valid
                scores = torch.where(any_valid.unsqueeze(-1), scores, torch.zeros_like(scores))
        probs = torch.softmax(scores, -1)
        if any_allowed_scores is not None:
            probs = probs * any_allowed_scores.unsqueeze(-1).to(probs.dtype)
        if drop_mode == "fused":
            probs = F.dropout(probs, p=drop_p, training=True)
        elif drop_mode == "deterministic":
            keep = self._dropout_keep(plan, node, probs, drop_p)
            probs = probs * keep.to(probs.dtype) * (1.0 / (1.0 - drop_p))
        out = torch.matmul(probs, vh)
        if allowed is not None:
            out = out * any_allowed.unsqueeze(-2).unsqueeze(-1).to(out.dtype)
        return out.transpose(-3, -2).reshape(*lead, tq, d)

    def _segment_ids(
        self, payload: Any, env: dict[str, Any], lead: tuple[int, ...], tq: int, tk: int, bad: Callable[[str], NnError],
    ) -> Any:
        """A segments mask's ids, checked: shaped like the tokens, with Tq = Tk."""
        ids = self._get(env, payload["ids"])
        if tuple(ids.shape) != (*lead, tq) or tq != tk:
            raise bad(f"the mask's ids must be shaped {[*lead, tq]} with Tq = Tk")
        return ids

    def _key_sets(
        self, payload: Any, env: dict[str, Any], lead: tuple[int, ...], tq: int, tk: int, bad: Callable[[str], NnError],
    ) -> tuple[Any, Any]:
        """A key_sets mask's ptr and keys, checked: unbatched, CSR from 0, every
        key in range and no key listed twice for one query."""
        import torch

        ptr, keys = self._get(env, payload["ptr"]), self._get(env, payload["keys"])
        if lead:
            raise bad("a key_sets mask takes unbatched q, k and v")
        if ptr.dim() != 1 or ptr.shape[0] != tq + 1:
            raise bad(f"the mask's ptr must have {tq + 1} entries")
        if tq > 0 and (int(ptr[0].item()) != 0 or bool((ptr[1:] < ptr[:-1]).any())):
            raise bad("the mask's ptr must start at 0 and not decrease")
        total = int(ptr[-1].item()) if tq > 0 else 0
        if keys.dim() != 1 or keys.shape[0] != total:
            raise bad(f"the mask's keys must have {total} entries, ptr's last")
        self._check_index(keys, tk, bad, "the mask's key")
        if total > 1:
            qi = torch.repeat_interleave(torch.arange(tq, device=keys.device), ptr[1:] - ptr[:-1])
            pairs = torch.sort(qi * tk + keys).values
            twice = pairs[1:] == pairs[:-1]
            if bool(twice.any()):
                p = int(pairs[1:][twice][0].item())
                raise bad(f"the mask lists key {p % tk} twice for query {p // tk}")
        return ptr, keys

    def _mask(
        self, tag: str | None, payload: Any, env: dict[str, Any], lead: tuple[int, ...], tq: int, tk: int, device: Any,
        bad: Callable[[str], NnError],
    ) -> Any:
        """The dense boolean mask `[…, Tq, Tk]` (`None` for every key)."""
        import torch

        if tag is None or tag == "none":
            return None
        if tag == "causal":
            if tq != tk:
                raise bad("a causal mask needs Tq = Tk")
            return torch.ones(tq, tk, dtype=torch.bool, device=device).tril()
        if tag == "segments":
            ids = self._segment_ids(payload, env, lead, tq, tk, bad)
            allowed = ids.unsqueeze(-1) == ids.unsqueeze(-2)
            if payload["causal"]:
                allowed = allowed & torch.ones(tq, tk, dtype=torch.bool, device=device).tril()
            return allowed
        if tag == "key_sets":
            ptr, keys = self._key_sets(payload, env, lead, tq, tk, bad)
            allowed = torch.zeros(tq, tk, dtype=torch.bool, device=device)
            if keys.shape[0] > 0:
                qi = torch.repeat_interleave(torch.arange(tq, device=device), ptr[1:] - ptr[:-1])
                allowed[qi, keys] = True
            return allowed
        raise bad(f"unknown mask '{tag}'")

    @staticmethod
    def _attention_segments(
        q: Any, k: Any, v: Any, heads: int, kv_heads: int, dh: int, ids: Any,
        causal: bool, scale: float, dropout_p: float,
    ) -> Any:
        """Attention within the groups of equal ids (in any order, across any
        leading dimensions), each bucket of groups padded to the next power of
        two and run through the fused kernel: what the dense mask answers, in
        memory proportional to the allowed pairs (spec §4, Attention)."""
        import torch
        import torch.nn.functional as F

        t, d = q.shape[-2], q.shape[-1]
        kv_d = k.shape[-1]
        qf, kf, vf = q.reshape(-1, d), k.reshape(-1, kv_d), v.reshape(-1, kv_d)
        n = qf.shape[0]
        if n == 0:
            return torch.zeros_like(q)
        device = q.device
        arange = torch.arange(n, device=device)
        # one group per (leading index, id): the ids shifted to be non-negative
        # so a group key orders by the leading index first
        flat_ids = ids.reshape(-1)
        shifted = flat_ids - flat_ids.min()
        key = (arange // t) * (int(shifted.max().item()) + 1) + shifted
        _, group = torch.unique(key, return_inverse=True)
        counts = torch.bincount(group)
        order = torch.argsort(group, stable=True)  # tokens by group, each group in token order
        starts = torch.cumsum(counts, 0) - counts
        group_in_order = group[order]
        pos = arange - starts[group_in_order]
        # each group's bucket: its length rounded up to a power of two
        buckets: dict[int, list[int]] = {}
        for length in set(counts.tolist()):
            width = 1
            while width < length:
                width *= 2
            buckets.setdefault(width, []).append(length)
        local_of_group = torch.full((counts.shape[0],), -1, dtype=torch.int64, device=device)
        indices, rows = [], []
        rep = heads // kv_heads
        for width, lengths in sorted(buckets.items()):
            in_bucket = torch.zeros_like(counts, dtype=torch.bool)
            for length in lengths:
                in_bucket |= counts == length
            groups = torch.nonzero(in_bucket).reshape(-1)
            local_of_group.fill_(-1)
            local_of_group[groups] = torch.arange(groups.shape[0], device=device)
            local = local_of_group[group_in_order]
            sel = local >= 0
            padded = torch.full((groups.shape[0], width), -1, dtype=torch.int64, device=device)
            padded[local[sel], pos[sel]] = order[sel]
            valid = padded >= 0
            safe = padded.clamp(min=0)
            qp = qf[safe].reshape(groups.shape[0], width, heads, dh).transpose(1, 2)
            kp = kf[safe].reshape(groups.shape[0], width, kv_heads, dh).transpose(1, 2)
            vp = vf[safe].reshape(groups.shape[0], width, kv_heads, dh).transpose(1, 2)
            if rep != 1:
                kp = kp.repeat_interleave(rep, dim=1)
                vp = vp.repeat_interleave(rep, dim=1)
            attend = valid[:, None, None, :]
            if causal:
                attend = attend & torch.ones(width, width, dtype=torch.bool, device=device).tril()[None, None]
            # a padded query attends everywhere (finite, then dropped) so no row is empty
            attend = attend | torch.logical_not(valid)[:, None, :, None]
            out = F.scaled_dot_product_attention(qp, kp, vp, attn_mask=attend, dropout_p=dropout_p, scale=scale)
            rows.append(out.transpose(1, 2).reshape(groups.shape[0], width, d)[valid])
            indices.append(padded[valid])
        back = torch.argsort(torch.cat(indices))
        return torch.cat(rows)[back].reshape(q.shape)

    def _attention_key_sets(
        self, plan: Plan, node: Node, q: Any, k: Any, v: Any, heads: int, kv_heads: int, dh: int,
        ptr: Any, keys: Any, scale: float, sparse_bias: Any, drop_mode: str, drop_p: float,
        bad: Callable[[str], NnError],
    ) -> Any:
        """Attention over the listed (query, key) pairs: each pair scored by a
        gathered dot product in chunks, optional sparse per-pair bias added,
        softmax by segment operations over the query (with -inf masking),
        optional dropout, and values summed by index — in memory proportional
        to the pairs (spec §4, Attention)."""
        import torch
        import torch.nn.functional as F

        tq, d = q.shape
        tk = k.shape[0]
        total = keys.shape[0]
        out = torch.zeros(tq, heads, dh, dtype=q.dtype, device=q.device)
        if total == 0:
            return out.reshape(tq, d)
        qi = torch.repeat_interleave(torch.arange(tq, device=q.device), ptr[1:] - ptr[:-1])
        qh = q.reshape(tq, heads, dh)
        kh = k.reshape(tk, kv_heads, dh)
        vh = v.reshape(tk, kv_heads, dh)
        rep = heads // kv_heads
        chunks = range(0, total, KEY_SET_CHUNK)
        scores = torch.empty(total, heads, dtype=q.dtype, device=q.device)
        for c in chunks:
            k_chunk = kh[keys[c:c + KEY_SET_CHUNK]]
            if rep != 1:
                k_chunk = k_chunk.repeat_interleave(rep, dim=1)
            scores[c:c + KEY_SET_CHUNK] = (qh[qi[c:c + KEY_SET_CHUNK]] * k_chunk).sum(-1) * scale
        if sparse_bias is not None:
            scores = scores + sparse_bias
            valid_pair = ~torch.isneginf(scores)
            neg_inf = torch.full((tq, heads), float("-inf"), dtype=scores.dtype, device=scores.device)
            seg_max = neg_inf.scatter_reduce(
                0, qi.unsqueeze(-1).expand(-1, heads), scores.detach(), reduce="amax", include_self=True
            )
            safe_max = torch.where(torch.isneginf(seg_max), torch.zeros_like(seg_max), seg_max)
            zeros_s = torch.zeros_like(scores)
            shifted = torch.where(valid_pair, scores - safe_max[qi], zeros_s)
            e = torch.where(valid_pair, torch.exp(shifted), zeros_s)
            seg_sum = torch.zeros(tq, heads, dtype=scores.dtype, device=scores.device).index_add(0, qi, e)
            safe_denom = torch.where(seg_sum > 0, seg_sum, torch.ones_like(seg_sum))
            probs = e / safe_denom[qi]
        else:
            seg_max = torch.zeros(tq, heads, dtype=scores.dtype, device=scores.device).scatter_reduce(
                0, qi.unsqueeze(-1).expand(-1, heads), scores.detach(), reduce="amax", include_self=False
            )
            if torch.is_grad_enabled():
                e = torch.exp(scores - seg_max[qi])
                seg_sum = torch.zeros(tq, heads, dtype=scores.dtype, device=scores.device).index_add(0, qi, e)
                probs = e / seg_sum[qi]
            else:
                # inference: the softmax in place, so two [pairs, heads] tensors live at most
                scores.sub_(seg_max[qi]).exp_()
                seg_sum = torch.zeros(tq, heads, dtype=scores.dtype, device=scores.device).index_add(0, qi, scores)
                probs = scores.div_(seg_sum[qi])
        if drop_mode == "fused":
            probs = F.dropout(probs, p=drop_p, training=True)
        elif drop_mode == "deterministic":
            keep = self._dropout_keep(plan, node, probs, drop_p)
            probs = probs * keep.to(probs.dtype) * (1.0 / (1.0 - drop_p))
        for c in chunks:
            v_chunk = vh[keys[c:c + KEY_SET_CHUNK]]
            if rep != 1:
                v_chunk = v_chunk.repeat_interleave(rep, dim=1)
            weighted = probs[c:c + KEY_SET_CHUNK].unsqueeze(-1) * v_chunk
            out = out.index_add(0, qi[c:c + KEY_SET_CHUNK], weighted)
        return out.reshape(tq, d)

    def _precision_ctx(self, precision: tuple[str, Any] | None) -> Any:
        import torch

        if precision is None:
            return contextlib.nullcontext()
        if precision[0] == "f32":
            return torch.autocast(device_type=self.device.type, enabled=False)
        return torch.autocast(device_type=self.device.type, dtype=torch.bfloat16, enabled=True)

    def _call(
        self, plan: Plan, node: Node, env: dict[str, Any], prefix: str, wanted: set[str | None],
        bad: Callable[[str], NnError],
    ) -> dict[str, Any]:
        import torch

        a = node.args
        module = plan.find_module(a["module"])
        assert module is not None
        bound = {}
        for name, operand in a["inputs"].items():
            t = self._get(env, operand)
            spec = module.inputs[name]
            if t.dim() != spec.rank:
                raise bad(f"input '{name}' has rank {t.dim()} but the module declares rank {spec.rank}")
            bound[name] = t
        outputs = list(module.outputs) if None in wanted or not wanted else [s for s in wanted if s is not None]
        for out in outputs:
            if out not in module.outputs:
                raise bad(f"the module has no output '{out}'")
        operands = [module.outputs[out] for out in outputs]
        call_prefix = a["prefix"]
        sub_prefix = prefix if not call_prefix else prefix + call_prefix + "."
        # the call refines the draws' stream and may override training/precision (spec §4)
        outer_path = self.path
        outer_training = self.training
        inner_path = mix64(outer_path + (plan.index[node.name] + 1) * _GAMMA)
        inner_training = outer_training if a["training"] is None else bool(a["training"])
        precision = a["precision"]
        try:
            if outer_training and a["module"] in self.recompute and torch.is_grad_enabled():
                from torch.utils.checkpoint import checkpoint

                names = list(bound)

                def recomputed(*tensors: Any) -> tuple[Any, ...]:
                    saved_path = self.path
                    saved_training = self.training
                    self.path = inner_path
                    self.training = inner_training
                    self._cache_depth += 1
                    try:
                        with self._precision_ctx(precision):
                            values = self._eval(module, dict(zip(names, tensors, strict=True)), sub_prefix, operands)
                    finally:
                        self._cache_depth -= 1
                        if self._cache_depth == 0:
                            self._run_int_meta.clear()
                            self._run_seg_csr.clear()
                        self.path = saved_path
                        self.training = saved_training
                    return tuple(values[o] for o in operands)

                results = checkpoint(recomputed, *[bound[n] for n in names], use_reentrant=False)
                return dict(zip(outputs, results, strict=True))
            self.path = inner_path
            self.training = inner_training
            with self._precision_ctx(precision):
                values = self._eval(module, bound, sub_prefix, operands)
        finally:
            self.path = outer_path
            self.training = outer_training
        return {out: values[module.outputs[out]] for out in outputs}

    def _loop(self, plan: Plan, node: Node, env: dict[str, Any], prefix: str, bad: Callable[[str], NnError]) -> dict[str, Any]:
        import torch

        a = node.args
        body: Plan = a["body"]
        carried = {name: self._get(env, operand) for name, operand in a["carried"].items()}
        fixed = {name: self._get(env, operand) for name, operand in a["inputs"].items()}
        for name, t in list(carried.items()) + list(fixed.items()):
            if t.dim() != body.inputs[name].rank:
                raise bad(f"input '{name}' has rank {t.dim()} but the body declares rank {body.inputs[name].rank}")
        step_name = a["step"]
        tag, payload = a["steps"]
        stop_operand = body.outputs[payload["output"]] if tag == "until" else None
        operands = [body.outputs[name] for name in carried]
        if stop_operand is not None and stop_operand not in operands:
            operands = [*operands, stop_operand]
        limit = int(payload) if tag == "fixed" else int(payload["max"])
        outer = self.path
        loop_stream = mix64(outer + (plan.index[node.name] + 1) * _GAMMA)
        for i in range(limit):
            bound = {**carried, **fixed}
            if step_name is not None:
                bound[step_name] = torch.tensor(i, dtype=torch.int64, device=self.device)
            # each iteration refines the draws' stream (spec §4)
            self.path = mix64(loop_stream + (i + 1) * _GAMMA)
            try:
                values = self._eval(body, bound, prefix, operands)
            finally:
                self.path = outer
            for name in carried:
                t = values[body.outputs[name]]
                if t.dim() != body.inputs[name].rank:
                    raise bad(f"the body answers '{name}' with rank {t.dim()} but declares rank {body.inputs[name].rank}")
                carried[name] = t
            if stop_operand is not None:
                stop = values[stop_operand]
                if stop.dim() != 0:
                    raise bad(f"the stop output '{payload['output']}' must have rank 0")
                if bool(stop.item()):
                    break
        return carried


# ============================================================================
# Preparation
# ============================================================================


def prepare_weights(plan: Plan, weights: dict[str, Any], device: Any, fn: str, trainable: bool = False) -> dict[str, Any]:
    """Every weight the plan reaches as an f32 tensor on ``device``, its shape
    checked against the parameter's; ``trainable`` marks the trainable ones
    as requiring a gradient."""
    import numpy as np
    import torch

    specs = collect_weights(plan, fn)
    prepared: dict[str, Any] = {}
    for name in sorted(specs):
        spec = specs[name]
        if name not in weights:
            raise NnError(f"{fn}: the weights have no parameter '{name}'")
        shape, data = weights[name]
        if shape != spec.shape:
            raise NnError(f"{fn}: parameter '{name}' has shape {list(shape)} but the network declares {list(spec.shape)}")
        t = torch.from_numpy(np.array(data, dtype=np.float32)).reshape(shape).to(device)
        if trainable and spec.trainable:
            t = t.clone().requires_grad_(True)
        prepared[name] = t
    return prepared
