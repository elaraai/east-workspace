#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""GGUF-native BPE tokenizer and chat-protocol formatting (ATEM, ChatML, Llama3, Raw).

A vocabulary is read as llama.cpp reads it, or refused: a splitting rule
(``tokenizer.ggml.pre``) is one of :data:`_PRE_TOKENIZERS`, each held to where
llama.cpp cuts a text by ``tests/test_llm_models.py``.

Mirrors the chat formatting and ATEM ``to=self`` / ``to=user`` response
separation in ``east-c-llm/src/llm_common.h``.
"""

from __future__ import annotations

import functools
import itertools
import re
import sys
import unicodedata
from collections import OrderedDict
from dataclasses import dataclass

from east_py_llm._gguf import GgufFile, refusal

# GGUF token_type constants (llama.h llama_token_type)
_TOKEN_TYPE_NORMAL = 1
_TOKEN_TYPE_CONTROL = 3
_TOKEN_TYPE_USER_DEFINED = 4
_TOKEN_TYPE_BYTE = 6


def _gpt2_bytes_to_unicode() -> dict[int, str]:
    """Standard GPT-2 / Tiktoken reversible byte-to-unicode mapping."""
    bs = (
        list(range(ord("!"), ord("~") + 1))
        + list(range(ord("¡"), ord("¬") + 1))
        + list(range(ord("®"), ord("ÿ") + 1))
    )
    cs = list(bs)
    n = 0
    for b in range(256):
        if b not in bs:
            bs.append(b)
            cs.append(256 + n)
            n += 1
    return dict(zip(bs, [chr(c) for c in cs], strict=True))


_BYTE_TO_UNI = _gpt2_bytes_to_unicode()
_UNI_TO_BYTE = {v: k for k, v in _BYTE_TO_UNI.items()}


# White space as Unicode has it. Python's ``\s`` has four control characters more.
_SPACE = r"\t-\r \x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000"


@functools.cache
def _split_rules() -> dict[str, tuple[re.Pattern[str], ...]]:
    """How a text is cut into the pieces that are merged alone, by the name of the rule.

    The patterns of ``llama_vocab_get_bpe_pre`` in llama.cpp's ``llama-vocab.cpp``. Each cuts
    what the one before it left, and what it does not match is a piece as well.
    """
    # Every character outside ASCII whose Unicode category starts with the letter, as a class's ranges
    ranges: dict[str, str] = {}
    codes = range(0x80, sys.maxunicode + 1)
    for kind, run in itertools.groupby(codes, key=lambda code: unicodedata.category(chr(code))[0]):
        members = list(run)
        ranges[kind] = ranges.get(kind, "") + f"\\U{members[0]:08x}-\\U{members[-1]:08x}"
    letter = "A-Za-z" + ranges["L"]
    number = "0-9" + ranges["N"]
    punctuation = r"!-#%-*,-/:;?@\[-\]_{}" + ranges["P"]
    # Only the ASCII letters have a case, and a mark goes with its letter
    upper, lower = (ascii_ + ranges["L"] + ranges["M"] for ascii_ in ("A-Z", "a-z"))

    short = "'s|'t|'re|'ve|'m|'ll|'d"
    before = rf"[^\r\n{letter}{number}]?"
    other = rf" ?[^{_SPACE}{letter}{number}]+"
    spaces = rf"[{_SPACE}]+(?![^{_SPACE}])|[{_SPACE}]+"
    lines = rf"[{_SPACE}]*[\r\n]+|{spaces}"
    gpt2 = rf"{short}| ?[{letter}]+| ?[{number}]+|{other}|{spaces}"
    patterns: dict[str, tuple[str, ...]] = {
        "default": (rf"[{punctuation}$+<=>^~|]+", gpt2, rf"[{number}]+", "[0-9]{3}"),
        "gpt-2": (gpt2,),
        "smollm": (rf"[{number}]", gpt2),
        "qwen2": (rf"(?i:{short})|{before}[{letter}]+|[{number}]|{other}[\r\n]*|{lines}",),
        "llama3": (rf"(?i:{short})|{before}[{letter}]+|[{number}]{{1,3}}|{other}[\r\n]*|{lines}",),
        "gpt-4o": (
            rf"{before}[{upper}]*[{lower}]+(?i:{short})?|{before}[{upper}]+[{lower}]*(?i:{short})?"
            rf"|[{number}]{{1,3}}|{other}[\r\n/]*|{lines}",
        ),
    }
    return {name: tuple(re.compile(pattern) for pattern in each) for name, each in patterns.items()}


def split_text(text: str, rule: str) -> list[str]:
    """The pieces of ``text`` under one of :func:`_split_rules`, which joined are the text again."""
    pieces = [text]
    for pattern in _split_rules()[rule]:
        cut: list[str] = []
        for piece in pieces:
            at = 0
            for match in pattern.finditer(piece):
                cut += [piece[at : match.start()], match[0]]
                at = match.end()
            cut.append(piece[at:])
        pieces = [piece for piece in cut if piece]
    return pieces


@dataclass(frozen=True)
class _PreTokenizer:
    """What llama.cpp takes a ``tokenizer.ggml.pre`` to say."""

    rule: str
    # A piece that is a token itself is that token, whatever its letters merge to
    whole_pieces: bool = False
    # Where the header does not say whether a text opens with the start token, and which it is
    add_bos: bool = False
    bos_id: int = 11


_LLAMA3 = _PreTokenizer("llama3", whole_pieces=True, add_bos=True)

_PRE_TOKENIZERS: dict[str, _PreTokenizer] = {
    "default": _PreTokenizer("default"),
    "gpt-2": _PreTokenizer("gpt-2"),
    "smollm": _PreTokenizer("smollm"),
    "qwen2": _PreTokenizer("qwen2"),
    "deepseek-r1-qwen": _PreTokenizer("qwen2"),
    "llama-bpe": _LLAMA3,
    "llama3": _LLAMA3,
    "llama-v3": _LLAMA3,
    "smaug-bpe": _PreTokenizer("llama3"),
    "gpt-4o": _PreTokenizer("gpt-4o"),
    "llama4": _PreTokenizer("gpt-4o"),
    "inkling2": _PreTokenizer("gpt-4o", whole_pieces=True, bos_id=-1),
}

# The tokenizer.* headers that are read below, and then those that say nothing of the tokens a
# prompt or an answer is: what a chat protocol or a BPE vocabulary leaves unused.
_TOKENIZER_KEYS: frozenset[str] = frozenset(
    f"tokenizer.ggml.{name}"
    for name in (
        *("model", "pre", "tokens", "token_type", "merges", "add_bos_token"),
        *("bos_token_id", "eos_token_id", "eot_token_id", "eom_token_id"),
        *("fim_pad_token_id", "fim_rep_token_id", "fim_sep_token_id"),
        *("fim_pre_token_id", "fim_suf_token_id", "fim_mid_token_id"),
        *("prefix_token_id", "suffix_token_id", "middle_token_id"),
        *("unknown_token_id", "seperator_token_id", "padding_token_id", "cls_token_id", "mask_token_id"),
        *("add_eos_token", "add_sep_token", "add_space_prefix", "token_type_count", "scores"),
    )
) | {"tokenizer.chat_template", "tokenizer.chat_templates", "tokenizer.huggingface.json"}

# The tokens that end a reply wherever a vocabulary has them, as llama.cpp finds them by their text
_END_TOKENS: frozenset[str] = frozenset(
    {
        *("<|eot_id|>", "<|eot|>", "<|im_end|>", "<|end|>", "<|return|>", "<|call|>", "<|flush|>"),
        *("<|calls|>", "<end_of_turn>", "<|endoftext|>", "</s>", "<|eom_id|>", "<EOT>", "_<EOT>"),
        *("[EOT]", "[EOS]", "<|end_of_text|>", "<end_of_utterance>", "<eos>", "<turn|>"),
        *("<|tool_response>", "<｜end▁of▁sentence｜>"),
        *("<|fim_pad|>", "<fim-pad>", "<fim_pad>", "<PAD>", "[PAD]"),
        *("<|fim_repo|>", "<|repo_name|>", "<fim-repo>", "<REPO>", "<reponame>", "<|file_sep|>"),
    }
)

# Official Muse Glimmer 1.5 ATEM reasoning_effort -> integer reasoning strength mapping
_ATEM_STRENGTH_MAP: dict[str, int] = {
    "none": 8,
    "low": 8,
    "medium": 32,
    "high": 256,
    "xhigh": 512,
}


class GgufTokenizer:
    """Lightweight tokenizer driven solely from a GGUF file's embedded metadata."""

    def __init__(self, gf: GgufFile) -> None:
        kv = gf.kv
        raw_tokens = kv.get("tokenizer.ggml.tokens")
        if not isinstance(raw_tokens, list) or len(raw_tokens) == 0:
            raise RuntimeError(f"GGUF model '{gf.path}' has no tokenizer.ggml.tokens")
        self.tokens: list[str] = [str(t) for t in raw_tokens]
        self.vocab_size: int = len(self.tokens)
        self.tok_to_id: dict[str, int] = {t: i for i, t in enumerate(self.tokens)}

        model_type = str(kv.get("tokenizer.ggml.model", ""))
        if model_type != "gpt2":
            raise refusal(gf.path, f"has a {model_type!r} vocabulary (tokenizer.ggml.model), not a 'gpt2' one")
        name = str(kv.get("tokenizer.ggml.pre", ""))
        pre = _PRE_TOKENIZERS.get(name)
        if pre is None:
            raise refusal(
                gf.path,
                f"splits text by a rule the engine does not have: tokenizer.ggml.pre is {name!r}, "
                f"and it has {', '.join(_PRE_TOKENIZERS)}",
            )
        for key in kv:
            if key.startswith("tokenizer.") and key not in _TOKENIZER_KEYS:
                raise refusal(gf.path, f"has a header the engine does not know: {key}")
        if "tokenizer.ggml.eos_token_id" not in kv:
            raise refusal(gf.path, "does not say what ends a reply: it has no tokenizer.ggml.eos_token_id")
        self._pre = pre
        self.bos_id: int = int(kv.get("tokenizer.ggml.bos_token_id", pre.bos_id))
        self.add_bos: bool = bool(kv.get("tokenizer.ggml.add_bos_token", pre.add_bos))
        self._bpe_cache: dict[str, list[int]] = {}
        self._seg_cache: OrderedDict[tuple[str, bool], list[int]] = OrderedDict()

        raw_types = kv.get("tokenizer.ggml.token_type")
        self.token_types: list[int] = (
            [int(x) for x in raw_types]
            if isinstance(raw_types, list) and len(raw_types) == self.vocab_size
            else [_TOKEN_TYPE_NORMAL] * self.vocab_size
        )

        # What ends a reply: the tokens the header names, and those named so by their text
        self.eos_ids: set[int] = {
            int(kv[key])
            for key in (f"tokenizer.ggml.{name}_token_id" for name in ("eos", "eot", "eom", "fim_pad", "fim_rep", "fim_sep"))
            if key in kv
        }
        for text in _END_TOKENS & self.tok_to_id.keys():
            self.eos_ids.add(self.tok_to_id[text])
            self.token_types[self.tok_to_id[text]] = _TOKEN_TYPE_CONTROL

        # Special/control token regex for atomic matching
        specials = [
            tok
            for tok, ttype in zip(self.tokens, self.token_types, strict=True)
            if ttype in (_TOKEN_TYPE_CONTROL, _TOKEN_TYPE_USER_DEFINED) and tok
        ]
        specials.sort(key=len, reverse=True)
        self._special_re = (
            re.compile("|".join(re.escape(s) for s in specials)) if specials else None
        )

        # BPE merge rank table
        self._merges: dict[tuple[str, str], int] = {}
        raw_merges = kv.get("tokenizer.ggml.merges")
        if isinstance(raw_merges, list):
            for rank, m in enumerate(raw_merges):
                parts = str(m).split(" ", 1)
                if len(parts) == 2:
                    self._merges[(parts[0], parts[1])] = rank

        # Pre-computed raw piece bytes & strings for fast decoding and byte-aware grammar masking
        self.piece_bytes: list[bytes] = [self._piece_to_bytes(i) for i in range(self.vocab_size)]
        self.piece_strings: list[str] = [
            b.decode("utf-8", errors="replace") for b in self.piece_bytes
        ]

    def _piece_to_bytes(self, tid: int) -> bytes:
        tok = self.tokens[tid]
        ttype = self.token_types[tid]
        if ttype in (_TOKEN_TYPE_CONTROL, _TOKEN_TYPE_USER_DEFINED):
            return b""
        if ttype == _TOKEN_TYPE_BYTE and len(tok) == 6 and tok.startswith("<0x") and tok.endswith(">"):
            try:
                return bytes([int(tok[3:5], 16)])
            except ValueError:
                return b""
        bs = bytearray()
        for ch in tok:
            bv = _UNI_TO_BYTE.get(ch)
            if bv is not None:
                bs.append(bv)
            else:
                bs.extend(ch.encode("utf-8"))
        return bytes(bs)

    def token_bytes(self, tid: int, *, skip_special: bool = True) -> bytes:
        """Return exact raw bytes for one token (including control token text when ``skip_special=False``)."""
        if tid < 0 or tid >= self.vocab_size:
            return b""
        if not skip_special and self.token_types[tid] in (
            _TOKEN_TYPE_CONTROL,
            _TOKEN_TYPE_USER_DEFINED,
        ):
            return self.tokens[tid].encode("utf-8")
        return self.piece_bytes[tid]

    def _encode_bpe_piece(self, piece: str) -> list[int]:
        cached = self._bpe_cache.get(piece)
        if cached is not None:
            return cached
        raw_bytes = piece.encode("utf-8")
        encoded_str = "".join(_BYTE_TO_UNI[b] for b in raw_bytes)
        if self._pre.whole_pieces:
            direct = self.tok_to_id.get(encoded_str)
            if direct is not None:
                res = [direct]
                if len(self._bpe_cache) < 65536:
                    self._bpe_cache[piece] = res
                return res
        syms = list(encoded_str)
        if self._merges and len(syms) > 1:
            while len(syms) > 1:
                best_rank: int | None = None
                best_idx = -1
                for i in range(len(syms) - 1):
                    r = self._merges.get((syms[i], syms[i + 1]))
                    if r is not None and (best_rank is None or r < best_rank):
                        best_rank = r
                        best_idx = i
                if best_idx < 0:
                    break
                merged = syms[best_idx] + syms[best_idx + 1]
                syms = syms[:best_idx] + [merged] + syms[best_idx + 2 :]

        ids: list[int] = []
        for s in syms:
            tid = self.tok_to_id.get(s)
            if tid is not None:
                ids.append(tid)
            else:  # its ASCII characters alone, as llama.cpp has it
                ids.extend(self.tok_to_id[ch] for ch in s if ch.isascii() and ch in self.tok_to_id)
        if len(self._bpe_cache) < 65536:
            self._bpe_cache[piece] = ids
        return ids

    def _encode_plain(self, text: str) -> list[int]:
        return [tid for piece in split_text(text, self._pre.rule) for tid in self._encode_bpe_piece(piece)]

    def encode(
        self,
        text: str,
        *,
        add_bos: bool = True,
        parse_special: bool = True,
    ) -> list[int]:
        """Encode ``text`` into token IDs, matching special/control tokens only when ``parse_special=True``."""
        ids: list[int] = []
        if add_bos and self.add_bos and 0 <= self.bos_id < self.vocab_size:
            ids.append(self.bos_id)
        if not text:
            return ids
        if not parse_special or self._special_re is None:
            ids.extend(self._encode_plain(text))
            return ids
        pos = 0
        for m in self._special_re.finditer(text):
            ids.extend(self._encode_plain(text[pos : m.start()]))
            ids.append(self.tok_to_id[m.group(0)])
            pos = m.end()
        ids.extend(self._encode_plain(text[pos:]))
        return ids

    def _encode_segment(self, seg_text: str, allow_special: bool) -> list[int]:
        key = (seg_text, allow_special)
        cached = self._seg_cache.get(key)
        if cached is not None:
            self._seg_cache.move_to_end(key)
            return cached
        seg_ids = self.encode(seg_text, add_bos=False, parse_special=allow_special)
        if len(seg_text) <= 65536:
            self._seg_cache[key] = seg_ids
            if len(self._seg_cache) > 1024:
                self._seg_cache.popitem(last=False)
        return seg_ids

    def encode_segments(
        self,
        segments: list[tuple[str, bool]],
        *,
        add_bos: bool = True,
    ) -> list[int]:
        """Encode typed ``(text, allow_special)`` prompt segments so message text cannot forge control tokens."""
        ids: list[int] = []
        if add_bos and self.add_bos and 0 <= self.bos_id < self.vocab_size:
            ids.append(self.bos_id)
        for seg_text, allow_special in segments:
            ids.extend(self._encode_segment(seg_text, allow_special))
        return ids

    def decode_bytes(self, ids: list[int], *, skip_special: bool = True) -> bytes:
        """Decode token IDs to raw UTF-8 bytes without replacing incomplete trailing sequences."""
        buf = bytearray()
        for tid in ids:
            buf.extend(self.token_bytes(tid, skip_special=skip_special))
        return bytes(buf)

    def decode(
        self,
        ids: list[int],
        *,
        skip_special: bool = True,
        drop_incomplete_tail: bool = False,
    ) -> str:
        """Decode token IDs back to valid UTF-8 text."""
        raw = self.decode_bytes(ids, skip_special=skip_special)
        if drop_incomplete_tail:
            return decode_utf8_drop_incomplete_tail(raw)
        return raw.decode("utf-8", errors="replace")


def trim_incomplete_utf8_bytes(data: bytes) -> bytes:
    """Drop an incomplete trailing multi-byte UTF-8 sequence (e.g. cut by ``max_tokens``)."""
    n = len(data)
    if n == 0 or data[-1] < 0x80:
        return data
    # Count up to 3 trailing continuation bytes (0x80..0xBF)
    cont = 0
    while cont < 3 and cont < n and 0x80 <= data[n - 1 - cont] <= 0xBF:
        cont += 1
    if cont == n:
        return data
    lead_idx = n - 1 - cont
    lead = data[lead_idx]
    expected = 0
    if 0xC2 <= lead <= 0xDF:
        expected = 2
    elif 0xE0 <= lead <= 0xEF:
        expected = 3
    elif 0xF0 <= lead <= 0xF4:
        expected = 4
    if expected > 0 and (n - lead_idx) < expected:
        return data[:lead_idx]
    return data


def decode_utf8_drop_incomplete_tail(data: bytes) -> str:
    """Drop any incomplete trailing UTF-8 sequence and decode to valid UTF-8."""
    return trim_incomplete_utf8_bytes(data).decode("utf-8", errors="replace")


# ============================================================================
# Chat Protocol Formatting & ATEM Response Parsing
# ============================================================================


@dataclass(frozen=True)
class ChatMessage:
    role: str
    content: str
    reasoning: str | None = None


def check_reasoning(messages: list[ChatMessage], protocol: str, fn: str, what: str) -> None:
    """Raise for reasoning in a protocol that would leave it out: ATEM alone has a place for it."""
    for i, m in enumerate(messages):
        if m.reasoning and protocol != "atem":
            raise RuntimeError(
                f"{fn}: message {i} of {what} has reasoning, which the {protocol!r} chat protocol has no place for"
            )


def format_chat_segments(
    messages: list[ChatMessage],
    protocol: str,
    reasoning_effort: str,
    *,
    add_generation_prompt: bool = True,
) -> list[tuple[str, bool]]:
    """Render a message sequence into ``(text, allow_special)`` segments.

    Template delimiters are marked ``allow_special=True``; message content and
    reasoning are always ``allow_special=False`` so user text cannot forge turns.
    Mirrors ``format_chat_segments`` in ``east-c-llm/src/llm_common.h``.
    """
    if protocol == "raw":
        # A line to a message. An assistant's opens a segment, as it opens after a prompt that is a text of its own
        parts: list[str] = []
        for i, m in enumerate(messages):
            line = m.content if i == 0 else "\n" + m.content
            if parts and m.role != "assistant":
                parts[-1] += line
            else:
                parts.append(line)
        return [(part, False) for part in parts if part]

    if protocol == "atem":
        sys_msgs: list[str] = []
        rest: list[ChatMessage] = []
        for m in messages:
            if m.role == "system":
                if m.content:
                    sys_msgs.append(m.content)
            else:
                rest.append(m)
        sys_text = "\n\n".join(sys_msgs)
        strength = _ATEM_STRENGTH_MAP.get(reasoning_effort, 8)
        sys_parts: list[str] = [
            "You are an open source large language model trained by Meta Superintelligence Labs",
            "Knowledge cutoff: 2026-02-28.",
        ]
        if sys_text:
            sys_parts.append(sys_text)
        sys_parts.append(f"Reasoning strength: {strength}.")
        sys_parts.append(
            "Use the appropriate recipient for each message:\n\n"
            '- "self": private reasoning and tool planning.\n'
            '- "commentary": user-visible intermediate updates while the assistant will continue working, including messages sent to the user before or between tool calls.\n'
            '- "user": messages that end the assistant turn, such as a completed response or clarification question that waits for the user\'s reply; do not use for pre-tool updates or partial responses.\n\n'
            '# Valid recipients: "self", "commentary", "user".'
        )
        sys_block = "\n\n".join(sys_parts)

        segs: list[tuple[str, bool]] = [
            ("<|start|>system<|message|>", True),
            (sys_block, False),
            ("<|eot|>", True),
        ]
        for m in rest:
            if m.role in ("user", "tool"):
                segs.append((f"<|start|>{m.role}<|message|>", True))
                if m.content:
                    segs.append((m.content, False))
                segs.append(("<|eot|>", True))
            elif m.role == "assistant":
                if m.reasoning:
                    segs.append(("<|start|>assistant to=self<|message|>", True))
                    segs.append((m.reasoning, False))
                    segs.append(("<|eom|>", True))
                segs.append(("<|start|>assistant to=user<|message|>", True))
                if m.content:
                    segs.append((m.content, False))
                segs.append(("<|eot|>", True))
        if add_generation_prompt:
            if reasoning_effort == "none":
                segs.append(("<|start|>assistant to=user<|message|>", True))
            else:
                segs.append(("<|start|>assistant to=self<|message|>", True))
        return segs

    if protocol == "chatml":
        segs = []
        for m in messages:
            segs.append((f"<|im_start|>{m.role}\n", True))
            if m.content:
                segs.append((m.content, False))
            segs.append(("<|im_end|>\n", True))
        if add_generation_prompt:
            segs.append(("<|im_start|>assistant\n", True))
        return segs

    if protocol == "llama3":
        segs = []
        for m in messages:
            segs.append((f"<|start_header_id|>{m.role}<|end_header_id|>\n\n", True))
            if m.content:
                segs.append((m.content, False))
            segs.append(("<|eot_id|>", True))
        if add_generation_prompt:
            segs.append(("<|start_header_id|>assistant<|end_header_id|>\n\n", True))
        return segs

    raise RuntimeError(f"Unsupported chat protocol: {protocol!r}")


def format_chat_prompt(
    messages: list[ChatMessage],
    protocol: str,
    reasoning_effort: str,
    *,
    add_generation_prompt: bool = True,
) -> str:
    """Render a message sequence according to ``atem``, ``chatml``, ``llama3``, or ``raw``."""
    return "".join(
        seg
        for seg, _ in format_chat_segments(
            messages, protocol, reasoning_effort, add_generation_prompt=add_generation_prompt
        )
    )


def format_sft_example_tokens(
    tokenizer: GgufTokenizer,
    messages: list[ChatMessage],
    protocol: str,
    reasoning_effort: str,
    assistant_only_loss: bool,
) -> tuple[list[int], list[int]]:
    """Tokenize an SFT conversation into ``(input_ids, labels)`` with ``-100`` masked prompt tokens."""
    last_asst = -1
    for i, m in enumerate(messages):
        if m.role == "assistant":
            last_asst = i

    if protocol == "atem" and last_asst >= 0:
        has_reasoning = bool(messages[last_asst].reasoning)
        if reasoning_effort == "none" and has_reasoning:
            raise RuntimeError(
                "format_sft_example_tokens: ATEM example has non-empty final assistant reasoning "
                "with reasoning_effort='none' (inference opens `to=user`, not `to=self`)"
            )
        if reasoning_effort != "none" and not has_reasoning:
            raise RuntimeError(
                f"format_sft_example_tokens: ATEM example sets reasoning_effort={reasoning_effort!r} "
                "with empty final assistant reasoning (inference opens `to=self`, not `to=user`)"
            )

    full_segs = format_chat_segments(
        messages, protocol, reasoning_effort, add_generation_prompt=False
    )
    if not assistant_only_loss or last_asst <= 0:
        full_ids = tokenizer.encode_segments(full_segs, add_bos=True)
        return full_ids, list(full_ids)

    prefix_segs = format_chat_segments(
        messages[:last_asst], protocol, reasoning_effort, add_generation_prompt=True
    )
    n_prefix = len(prefix_segs)
    if full_segs[:n_prefix] != prefix_segs:
        raise RuntimeError(
            f"format_sft_example_tokens: prompt prefix segments diverge from full {protocol!r} "
            "conversation (ensure no system message follows the final assistant turn)"
        )
    # Single-pass encoding: tokenize shared prefix once, then continue with assistant completion.
    prefix_ids = tokenizer.encode_segments(prefix_segs, add_bos=True)
    full_ids = prefix_ids + tokenizer.encode_segments(full_segs[n_prefix:], add_bos=False)

    if len(prefix_ids) >= len(full_ids):
        raise RuntimeError(
            f"format_sft_example_tokens: masked prefix ({len(prefix_ids)} tokens) leaves no "
            f"assistant completion tokens in sequence of length {len(full_ids)}"
        )
    mask_len = len(prefix_ids)
    labels = [-100] * mask_len + full_ids[mask_len:]
    return full_ids, labels


def opens_reasoning(protocol: str, reasoning_effort: str) -> bool:
    """Whether the generation prompt leaves the model in its private reasoning, not its answer."""
    return protocol == "atem" and reasoning_effort != "none"


def split_atem_output(raw_output: str, protocol: str, *, reasoning_opened: bool) -> tuple[str | None, str]:
    """Separate ATEM ``to=self`` private reasoning from ``to=user`` final answer.

    A reply that ends before its answer opens is all reasoning where the prompt opened it
    (:func:`opens_reasoning`), and its answer is empty.
    Byte-identical to ``split_atem_output`` in ``east-c-llm/src/llm_common.h``.
    """

    def strip_trailing(s: str) -> str:
        for mk in ("<|eot|>", "<|im_end|>", "<|eot_id|>"):
            pos = s.find(mk)
            if pos >= 0:
                s = s[:pos]
        return s

    if protocol != "atem":
        return None, strip_trailing(raw_output)

    user_mk = "to=user<|message|>"
    pos = raw_output.find(user_mk)
    if pos < 0 and not reasoning_opened:
        return None, strip_trailing(raw_output)

    reasoning = raw_output[:pos] if pos >= 0 else strip_trailing(raw_output)
    for tok in ("<|start|>assistant to=self<|message|>", "<|eom|>", "<|start|>assistant"):
        reasoning = reasoning.replace(tok, "")
    reasoning_clean = reasoning.strip()
    r_opt: str | None = reasoning_clean if reasoning_clean else None
    answer = strip_trailing(raw_output[pos + len(user_mk) :]) if pos >= 0 else ""
    return r_opt, answer
