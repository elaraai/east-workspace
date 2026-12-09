#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""Pickles the model-blob specs hand to the readers, and how a refusal reads.

:func:`record_call` is a reduce target with a visible side effect: a pickle
built with :class:`CallsOnLoad` calls it when anything loads the pickle
unrestricted, so ``CALLS`` staying empty proves no reader ran the payload.
"""

from __future__ import annotations

import pickle
import re
from typing import Any

from east_py_datascience._blob_codec import LEGACY_RETRAIN_MESSAGE

#: What :func:`record_call` was called with: a blob's load that reached it.
CALLS: list[str] = []


def record_call(what: str) -> str:
    """A reduce target with a visible side effect."""
    CALLS.append(what)
    return what


class CallsOnLoad:
    """An object whose pickle calls ``target(*args)`` when it is loaded."""

    def __init__(self, target: Any, args: tuple[Any, ...]) -> None:
        self.target = target
        self.args = args

    def __reduce__(self) -> tuple[Any, tuple[Any, ...]]:
        return self.target, self.args


def calls_record(what: str, protocol: int = pickle.DEFAULT_PROTOCOL) -> bytes:
    """A pickle that calls :func:`record_call` with ``what`` when it is loaded."""
    return pickle.dumps(CallsOnLoad(record_call, (what,)), protocol=protocol)


def naming(module: str, name: str) -> bytes:
    """A protocol-4 pickle that names ``module.name`` and calls it with no arguments.

    How a blob of a module this release no longer has reads to a loader: its
    first global is a class of that module.
    """
    def short(text: str) -> bytes:
        data = text.encode()
        return b"\x8c" + bytes([len(data)]) + data  # SHORT_BINUNICODE

    return b"\x80\x04" + short(module) + short(name) + b"\x93" + b")R."  # STACK_GLOBAL, EMPTY_TUPLE, REDUCE, STOP


EARLIER_RELEASE = re.escape(LEGACY_RETRAIN_MESSAGE)
"""The one wording every reader refuses a blob it cannot read with, as a pattern."""


def refusal(fn: str, detail: str | None = None) -> str:
    """The pattern of ``fn``'s refusal: the one wording, then ``detail`` (a pattern) when given."""
    tail = "" if detail is None else rf" \({detail}\)"
    return rf"^{re.escape(fn)}: {EARLIER_RELEASE}{tail}$"


def names(fn: str, module: str, name: str) -> str:
    """The pattern of ``fn``'s refusal of a pickle naming ``module.name``."""
    return refusal(fn, rf"it names {re.escape(module)}\.{re.escape(name)}, which east-py-datascience does not read")


__all__ = [
    "CALLS",
    "CallsOnLoad",
    "EARLIER_RELEASE",
    "calls_record",
    "names",
    "naming",
    "record_call",
    "refusal",
]
