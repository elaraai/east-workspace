#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""GGUF-native BPE/SPM tokenizer and chat-protocol formatting (ATEM, ChatML, Llama3, Raw).

Mirrors the chat formatting and ATEM ``to=self`` / ``to=user`` response
separation in ``east-c-llm/src/llm_common.h``.
"""

from __future__ import annotations

import re
from collections import OrderedDict
from dataclasses import dataclass

from east_py_llm._gguf import GgufFile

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


# Pre-tokenizer regexes matching llama.cpp `tokenizer.ggml.pre` dispatch (full Unicode via `\w`/`\d`)
_PRE_GPT4O_RE = re.compile(
    r"""(?:[^\r\n\w]|_)?[A-ZÀ-ÖØ-Þ]*(?:[a-zß-öø-ÿ]|[^\W\d_A-Za-zÀ-ÖØ-öø-ÿ])+(?:'[sStTdDmM]|'[rR][eE]|'[vV][eE]|'[lL][lL])?"""
    r"""|(?:[^\r\n\w]|_)?[A-ZÀ-ÖØ-Þ]+(?:[a-zß-öø-ÿ]|[^\W\d_A-Za-zÀ-ÖØ-öø-ÿ])*(?:'[sStTdDmM]|'[rR][eE]|'[vV][eE]|'[lL][lL])?"""
    r"""|\d{1,3}"""
    r"""| ?(?:[^\s\w]|_)+[\r\n/]*"""
    r"""|\s*[\r\n]+"""
    r"""|\s+(?!\S)"""
    r"""|\s+"""
)

_PRE_LLAMA3_RE = re.compile(
    r"""(?:'[sStTdDmM]|'[rR][eE]|'[vV][eE]|'[lL][lL])"""
    r"""|(?:[^\r\n\w]|_)?[^\W\d_]+"""
    r"""|\d{1,3}"""
    r"""| ?(?:[^\s\w]|_)+[\r\n]*"""
    r"""|\s*[\r\n]+"""
    r"""|\s+(?!\S)"""
    r"""|\s+"""
)

_PRE_QWEN2_RE = re.compile(
    r"""(?:'[sStTdDmM]|'[rR][eE]|'[vV][eE]|'[lL][lL])"""
    r"""|(?:[^\r\n\w]|_)?[^\W\d_]+"""
    r"""|\d"""
    r"""| ?(?:[^\s\w]|_)+[\r\n]*"""
    r"""|\s*[\r\n]+"""
    r"""|\s+(?!\S)"""
    r"""|\s+"""
)

_PRE_GPT2_RE = re.compile(
    r"""'s|'t|'re|'ve|'m|'ll|'d"""
    r"""| ?[^\W\d_]+"""
    r"""| ?\d+"""
    r"""| ?(?:[^\s\w]|_)+"""
    r"""|\s+(?!\S)"""
    r"""|\s+"""
)


def _select_pre_tokenizer(pre_type: str) -> re.Pattern[str]:
    p = pre_type.lower()
    if p in ("gpt-2", "gpt2", "mpt", "falcon", "default"):
        return _PRE_GPT2_RE
    if p in ("llama3", "llama-bpe", "smollm", "bpe", "dbrx"):
        return _PRE_LLAMA3_RE
    if p in ("qwen2", "deepseek-llm", "deepseek-coder"):
        return _PRE_QWEN2_RE
    return _PRE_GPT4O_RE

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

        self.model_type: str = str(kv.get("tokenizer.ggml.model", "gpt2"))
        self.pre_type: str = str(kv.get("tokenizer.ggml.pre", ""))
        self._pre_re: re.Pattern[str] = _select_pre_tokenizer(self.pre_type)
        self.ignore_merges: bool = self.pre_type in ("inkling2", "granite-embed-multi-97m")
        self.bos_id: int = int(kv.get("tokenizer.ggml.bos_token_id", 1))
        self.eos_id: int = int(kv.get("tokenizer.ggml.eos_token_id", 2))
        self.add_bos: bool = bool(kv.get("tokenizer.ggml.add_bos_token", True))
        self.add_space_prefix: bool = bool(kv.get("tokenizer.ggml.add_space_prefix", True))
        self._bpe_cache: dict[str, list[int]] = {}
        self._seg_cache: OrderedDict[tuple[str, bool, bool], list[int]] = OrderedDict()

        raw_types = kv.get("tokenizer.ggml.token_type")
        self.token_types: list[int] = (
            [int(x) for x in raw_types]
            if isinstance(raw_types, list) and len(raw_types) == self.vocab_size
            else [_TOKEN_TYPE_NORMAL] * self.vocab_size
        )

        raw_scores = kv.get("tokenizer.ggml.scores")
        self.scores: list[float] = (
            [float(x) for x in raw_scores]
            if isinstance(raw_scores, list) and len(raw_scores) == self.vocab_size
            else [0.0] * self.vocab_size
        )

        # Special/control token regex for atomic matching + GGUF EOG detection
        specials: list[str] = []
        self.eos_ids: set[int] = {self.eos_id}
        eot_id = kv.get("tokenizer.ggml.eot_token_id")
        if isinstance(eot_id, int) and 0 <= eot_id < self.vocab_size:
            self.eos_ids.add(eot_id)
        max_spm_len = 1
        for i, (tok, ttype) in enumerate(zip(self.tokens, self.token_types, strict=True)):
            if ttype == _TOKEN_TYPE_NORMAL and len(tok) > max_spm_len:
                max_spm_len = len(tok)
            if ttype in (_TOKEN_TYPE_CONTROL, _TOKEN_TYPE_USER_DEFINED) and tok:
                specials.append(tok)
                if tok in ("<|eot|>", "<|eot_id|>", "<|im_end|>", "</s>", "<|endoftext|>"):
                    self.eos_ids.add(i)
        self._max_spm_len = min(max_spm_len, 64)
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

        # Byte fallback lookup (`<0xHH>` for SPM, byte-unicode for GPT-2 BPE)
        self._byte_tokens: dict[int, int] = {}
        for b in range(256):
            hex_tok = f"<0x{b:02X}>"
            if hex_tok in self.tok_to_id:
                self._byte_tokens[b] = self.tok_to_id[hex_tok]
            elif _BYTE_TO_UNI[b] in self.tok_to_id:
                self._byte_tokens[b] = self.tok_to_id[_BYTE_TO_UNI[b]]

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
        if self.model_type == "gpt2":
            bs = bytearray()
            for ch in tok:
                bv = _UNI_TO_BYTE.get(ch)
                if bv is not None:
                    bs.append(bv)
                else:
                    bs.extend(ch.encode("utf-8"))
            return bytes(bs)
        # SentencePiece uses U+2581 (▁) for space
        return tok.replace("\u2581", " ").encode("utf-8")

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
        if self.ignore_merges:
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
            else:
                for b in s.encode("utf-8"):
                    if b in self._byte_tokens:
                        ids.append(self._byte_tokens[b])
        if len(self._bpe_cache) < 65536:
            self._bpe_cache[piece] = ids
        return ids

    def _encode_spm_viterbi(self, text: str, *, is_start: bool) -> list[int]:
        """SentencePiece Unigram Viterbi DP using ``self.scores`` with byte fallback."""
        has_sp = "\u2581" in self.tok_to_id
        if has_sp:
            norm = text.replace(" ", "\u2581")
            if is_start and self.add_space_prefix and not norm.startswith("\u2581"):
                norm = "\u2581" + norm
        else:
            norm = text

        n = len(norm)
        if n == 0:
            return []
        neg_inf = float("-inf")
        dp = [neg_inf] * (n + 1)
        dp[0] = 0.0
        back: list[tuple[int, list[int]] | None] = [None] * (n + 1)
        max_len = self._max_spm_len

        for i in range(n):
            cur = dp[i]
            if cur == neg_inf:
                continue
            limit = min(n, i + max_len)
            matched_single = False
            for end in range(i + 1, limit + 1):
                tid = self.tok_to_id.get(norm[i:end])
                if tid is not None and self.token_types[tid] == _TOKEN_TYPE_NORMAL:
                    if end == i + 1:
                        matched_single = True
                    sc = cur + self.scores[tid]
                    if sc > dp[end]:
                        dp[end] = sc
                        back[end] = (i, [tid])
            if not matched_single:
                byte_ids = [
                    self._byte_tokens[b]
                    for b in norm[i].encode("utf-8")
                    if b in self._byte_tokens
                ]
                fb_sc = cur - 100.0 * max(1, len(byte_ids))
                if fb_sc > dp[i + 1]:
                    dp[i + 1] = fb_sc
                    back[i + 1] = (i, byte_ids)

        rev: list[list[int]] = []
        pos = n
        while pos > 0:
            step = back[pos]
            if step is None:
                break
            prev, toks = step
            rev.append(toks)
            pos = prev
        out: list[int] = []
        for chunk in reversed(rev):
            out.extend(chunk)
        return out

    def _encode_bpe_chunk(self, text: str, *, is_start: bool = False) -> list[int]:
        if not text:
            return []
        if self.model_type == "gpt2":
            ids: list[int] = []
            for m in self._pre_re.finditer(text):
                ids.extend(self._encode_bpe_piece(m.group(0)))
            return ids
        return self._encode_spm_viterbi(text, is_start=is_start)

    def encode(
        self,
        text: str,
        *,
        add_bos: bool = True,
        parse_special: bool = True,
        is_start: bool = True,
    ) -> list[int]:
        """Encode ``text`` into token IDs, matching special/control tokens only when ``parse_special=True``."""
        ids: list[int] = []
        if add_bos and self.add_bos and 0 <= self.bos_id < self.vocab_size:
            ids.append(self.bos_id)
        if not text:
            return ids
        if not parse_special or self._special_re is None:
            ids.extend(self._encode_bpe_chunk(text, is_start=is_start))
            return ids
        pos = 0
        for m in self._special_re.finditer(text):
            if m.start() > pos:
                ids.extend(
                    self._encode_bpe_chunk(
                        text[pos : m.start()], is_start=(is_start and pos == 0)
                    )
                )
            ids.append(self.tok_to_id[m.group(0)])
            pos = m.end()
        if pos < len(text):
            ids.extend(self._encode_bpe_chunk(text[pos:], is_start=(is_start and pos == 0)))
        return ids

    def _encode_segment(self, seg_text: str, allow_special: bool, is_start: bool) -> list[int]:
        key = (seg_text, allow_special, is_start)
        cached = self._seg_cache.get(key)
        if cached is not None:
            self._seg_cache.move_to_end(key)
            return cached
        seg_ids = self.encode(
            seg_text,
            add_bos=False,
            parse_special=allow_special,
            is_start=is_start,
        )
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
        is_start: bool = True,
    ) -> list[int]:
        """Encode typed ``(text, allow_special)`` prompt segments so message text cannot forge control tokens."""
        ids: list[int] = []
        if add_bos and self.add_bos and 0 <= self.bos_id < self.vocab_size:
            ids.append(self.bos_id)
        seen_any = not is_start
        for seg_text, allow_special in segments:
            if not seg_text:
                continue
            ids.extend(self._encode_segment(seg_text, allow_special, is_start=(not seen_any)))
            seen_any = True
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
        joined = "\n".join(m.content for m in messages)
        return [(joined, False)] if joined else []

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
    if protocol != "raw":
        n_prefix = len(prefix_segs)
        if full_segs[:n_prefix] != prefix_segs:
            raise RuntimeError(
                f"format_sft_example_tokens: prompt prefix segments diverge from full {protocol!r} "
                "conversation (ensure no system message follows the final assistant turn)"
            )
        # Single-pass encoding: tokenize shared prefix once, then continue with assistant completion.
        prefix_ids = tokenizer.encode_segments(prefix_segs, add_bos=True)
        prefix_nonempty = any(bool(seg_text) for seg_text, _ in prefix_segs)
        suffix_ids = tokenizer.encode_segments(
            full_segs[n_prefix:], add_bos=False, is_start=(not prefix_nonempty)
        )
        full_ids = prefix_ids + suffix_ids
    else:
        full_ids = tokenizer.encode_segments(full_segs, add_bos=True)
        prefix_ids = tokenizer.encode_segments(prefix_segs, add_bos=True)
        if full_ids[: len(prefix_ids)] != prefix_ids:
            raise RuntimeError(
                "format_sft_example_tokens: raw prompt prefix tokens do not align with full sequence"
            )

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
