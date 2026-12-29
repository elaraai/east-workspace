#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""What fine-tuning does with what it is given: the adapter it starts from, the rewards, the seed and the examples."""

from __future__ import annotations

from collections.abc import Callable
from pathlib import Path
from typing import Any

import numpy as np
import pytest
import torch
from east import array, none, some, struct, variant
from east.types.types import BooleanType, IntegerType, StringType, StructType
from east_py_llm import (
    LlmBaseModelRefType,
    LlmGrpoConfigType,
    LlmInferConfigType,
    LlmLoraConfigType,
    LlmMessageType,
    LlmReasoningEffortType,
    LlmReasoningType,
    LlmSftConfigType,
    llm_export_gguf_lora,
    llm_finetune_grpo,
    llm_finetune_sft,
    llm_grpo_prompt_type,
    llm_score_logprobs,
    llm_sft_example_type,
)
from east_py_llm._gguf import decode_e3llm_blob, read_gguf_lora
from east_py_llm._model import GgufCausalLM
from east_py_llm._tokenizer import _END_TOKENS
from tiny_model import write_tiny_model

Answer = StructType([("ok", BooleanType), ("score", IntegerType)])
Example = llm_sft_example_type(Answer)
Prompt = llm_grpo_prompt_type(IntegerType)

LORA = {"rank": 4, "alpha": 8.0, "dropout": 0.0, "target_modules": ["q_proj", "v_proj"], "use_rslora": False}
SFT = {
    "device": variant("cpu", None),
    "max_seq_len": 512,
    "epochs": 2,
    "micro_batch_size": 2,
    "grad_accum_steps": 1,
    "learning_rate": 1e-2,
    "min_learning_rate": 1e-2,
    "warmup_ratio": 0.0,
    "weight_decay": 0.0,
    "max_grad_norm": 1.0,
    "assistant_only_loss": True,
    "gradient_checkpointing": False,
    "eval_every_steps": none,
    "seed": 7,
}
GRPO = {
    "device": variant("cpu", None),
    "max_prompt_len": 512,
    "max_completion_len": 8,
    "group_size": 2,
    "num_steps": 1,
    "prompts_per_step": 1,
    "learning_rate": 1e-2,
    "min_learning_rate": 1e-2,
    "warmup_ratio": 0.0,
    "weight_decay": 0.0,
    "max_grad_norm": 1.0,
    "kl_beta": 0.02,
    "clip_eps": 0.2,
    "temperature": 1.0,
    "top_p": 1.0,
    "reasoning_effort": none,
    "guided_decoding": False,
    "grammar_override": none,
    "gradient_checkpointing": False,
    "seed": 7,
}


@pytest.fixture(scope="module")
def tiny(tmp_path_factory: pytest.TempPathFactory) -> Path:
    return write_tiny_model(tmp_path_factory.mktemp("tuning") / "tiny.gguf")


def ref(path: Path, protocol: str = "chatml") -> Any:
    return struct(
        {"id": "tiny", "gguf_path": str(path), "sha256": none, "chat_protocol": variant(protocol, None)},
        LlmBaseModelRefType,
    )


def lora(**over: Any) -> Any:
    fields = {**LORA, **over}
    return struct({**fields, "target_modules": array(StringType, fields["target_modules"])}, LlmLoraConfigType)


def example(ask: str = "Status?", *, messages: list[Any] | None = None, reasoning: Any = none, name: str = "e1") -> dict:
    return {
        "id": name,
        "messages": array(LlmMessageType, messages or [variant("user", ask)]),
        "target": struct({"ok": True, "score": 7}, Answer),
        "reasoning": reasoning,
        "weight": 1.0,
    }


def sft(model: Any, start: Any = none, *, train: Any = None, held_out: Any = (), lora_with: Any = None, **over: Any) -> Any:
    config = struct({**SFT, "lora": lora(**(lora_with or {})), **over}, LlmSftConfigType)
    rows = [example(), example("And now?", name="e2")] if train is None else train
    return llm_finetune_sft(None, Answer)(model, start, array(Example, rows), array(Example, list(held_out)), config)


def grpo(
    model: Any,
    reward: Callable[[str, Any, int], float],
    start: Any = none,
    *,
    messages: list[Any] | None = None,
    lora_with: Any = None,
    **over: Any,
) -> Any:
    config = struct({**GRPO, "lora": lora(**(lora_with or {})), **over}, LlmGrpoConfigType)
    prompt = {"id": "p1", "messages": array(LlmMessageType, messages or [variant("user", "Go")]), "context": 0}
    return llm_finetune_grpo(None, Answer, IntegerType)(model, start, array(Prompt, [prompt]), reward, config)


def by_round(*means: float) -> Callable[[str, Any, int], float]:
    """Rewards whose mean in each round is as given, and whose spread, which is what trains, never changes."""
    rewards = iter([mean + side for mean in means for side in (0.25, -0.25)])
    return lambda _id, _candidate, _context: next(rewards)


def weights(trained: Any) -> dict[str, np.ndarray]:
    pairs = read_gguf_lora(decode_e3llm_blob(trained["adapter"].value, "test").gguf_lora_bytes)[2]
    return {f"{name}.{side}": pair[i] for name, pair in pairs.items() for i, side in enumerate("ab")}


def score(model: Any, adapter: Any) -> float:
    config = struct(
        {
            "device": variant("cpu", None),
            "n_gpu_layers": none,
            "n_ctx": 512,
            "n_batch": 512,
            "n_threads": none,
            "max_tokens": 1,
            "temperature": 0.0,
            "top_p": 1.0,
            "top_k": 0,
            "min_p": 0.0,
            "repeat_penalty": 1.0,
            "seed": 1,
            "reasoning_effort": none,
            "lora_scale": 1.0,
            "stop": array(StringType, []),
            "grammar_override": none,
        },
        LlmInferConfigType,
    )
    messages = array(
        LlmMessageType,
        [variant("user", "Status?"), variant("assistant", {"content": '{"ok":true,"score":"7"}', "reasoning": none})],
    )
    return float(sum(llm_score_logprobs(model, adapter, messages, config)))


# ============================================================================
# The adapter training starts from
# ============================================================================


@pytest.mark.parametrize("train", ["sft", "grpo"])
@pytest.mark.parametrize(
    ("over", "said"),
    [
        ({"rank": 2}, "has rank=4, where config.lora has rank=2 "),
        ({"alpha": 0.1}, "has alpha=8.0, where config.lora has alpha=0.1 "),
        (
            {"target_modules": ["q_proj", "o_proj"]},
            "has target_modules=[q_proj, v_proj], where config.lora has target_modules=[o_proj, q_proj] ",
        ),
        ({"use_rslora": True}, "has use_rslora=False, where config.lora has use_rslora=True "),
        ({"rank": 8, "alpha": 16.0}, "has rank=4, alpha=8.0, where config.lora has rank=8, alpha=16.0 "),
    ],
)
def test_a_config_that_is_not_the_adapters_own_is_refused(tiny: Path, train: str, over: dict, said: str) -> None:
    model = ref(tiny)
    start = some(sft(model, epochs=1)["adapter"])
    with pytest.raises(RuntimeError) as refused:
        if train == "sft":
            sft(model, start, lora_with=over)
        else:
            grpo(model, lambda *_: 0.5, start, lora_with=over)
    assert f"llm_finetune_{train}: the adapter to start from {said}" in str(refused.value)


@pytest.mark.parametrize("over", [{}, {"alpha": 0.1}, {"use_rslora": True}, {"target_modules": ["v_proj", "q_proj"]}])
def test_training_goes_on_from_what_the_adapter_learnt(tiny: Path, over: dict) -> None:
    model = ref(tiny)
    first = sft(model, epochs=8, lora_with=over)
    more = sft(model, some(first["adapter"]), epochs=1, learning_rate=0.0, min_learning_rate=0.0, lora_with=over)
    assert float(more["history"][0]["loss"]) < float(first["history"][0]["loss"])
    assert score(model, some(more["adapter"])) == pytest.approx(score(model, some(first["adapter"])), abs=1e-3)


@pytest.mark.parametrize("train", ["sft", "grpo"])
def test_an_adapters_own_scale_is_part_of_what_it_learnt(tiny: Path, train: str) -> None:
    model = ref(tiny)
    whole = sft(model, epochs=8)["adapter"]
    weak = llm_export_gguf_lora(whole, 0.25)
    still = {"learning_rate": 0.0, "min_learning_rate": 0.0}
    more = sft(model, some(weak), **still) if train == "sft" else grpo(model, by_round(1.0, 1.0), some(weak), **still)
    assert abs(score(model, some(weak)) - score(model, some(whole))) > 0.1
    assert score(model, some(more["adapter"])) == pytest.approx(score(model, some(weak)), abs=1e-3)
    if train == "grpo":  # the policy starts where its reference is
        assert float(more["history"][0]["kl"].value) == pytest.approx(0.0, abs=1e-9)


def test_an_adapter_of_another_model_is_refused(tiny: Path, tmp_path: Path) -> None:
    start = some(sft(ref(tiny), epochs=1)["adapter"])
    other = write_tiny_model(tmp_path / "qwen3.gguf", "qwen3")
    with pytest.raises(RuntimeError, match="is for a model of 'llama', and this one is 'qwen3'"):
        sft(ref(other), start)
    wider = write_tiny_model(
        tmp_path / "wider.gguf",
        header={"llama.attention.head_count_kv": 4},
        tensors={
            f"blk.{layer}.attn_{part}.weight": np.zeros((32, 32), np.float32) for layer in range(2) for part in "kv"
        },
    )
    with pytest.raises(RuntimeError, match=r"does not fit this model: see blk\.0\.attn_v\.weight"):
        sft(ref(wider), start)


# ============================================================================
# The policy GRPO returns, and what it learns from
# ============================================================================


def test_the_policy_kept_is_the_best_scored_and_the_last_step_is_scored(tiny: Path) -> None:
    """Each policy is scored by replies of its own: the one training starts from, and the one each step leaves."""
    model = ref(tiny)
    after_one = grpo(model, by_round(0.0, 1.0))
    assert (int(after_one["best_step"]), len(after_one["history"])) == (1, 1)
    assert any(np.any(w) for name, w in weights(after_one).items() if name.endswith(".b"))

    start = grpo(model, by_round(1.0, 0.0, 0.0), num_steps=2)
    assert int(start["best_step"]) == 0
    assert not any(np.any(w) for name, w in weights(start).items() if name.endswith(".b"))

    middle = grpo(model, by_round(0.0, 1.0, 0.0), num_steps=2)
    assert int(middle["best_step"]) == 1
    last = grpo(model, by_round(0.0, 0.0, 1.0), num_steps=2)
    assert int(last["best_step"]) == 2
    for name, trained in weights(after_one).items():
        np.testing.assert_array_equal(weights(middle)[name], trained)
    assert any(np.any(weights(last)[name] != trained) for name, trained in weights(after_one).items())

    level = grpo(model, by_round(0.5, 0.5, 0.5), num_steps=2)
    assert int(level["best_step"]) == 2  # as good, and it has learnt more


def test_a_reply_that_ends_itself_is_trained_to_its_end(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    # Weights so small that every token is about as likely, and one in 85 ends the reply
    small = np.random.default_rng(5).normal(0.0, 1e-3, (260, 32))
    path = write_tiny_model(tmp_path / "even.gguf", tensors={"output.weight": small})
    ends: set[int] = set()
    replies: list[tuple[list[int], str]] = []
    trained: list[list[int]] = []
    generate, logprobs = GgufCausalLM.generate_batch_tokens, GgufCausalLM.batch_completion_token_logprobs

    def generated(self: GgufCausalLM, prompts: Any, **rest: Any) -> Any:
        out = generate(self, prompts, **rest)
        ends.update(self.tokenizer.eos_ids)
        replies.extend((ids, why) for ids, _text, why in out)
        return out

    def scored(self: GgufCausalLM, rows: list[list[int]], starts: list[int], **rest: Any) -> Any:
        if rest["training"]:
            trained.extend(row[start:] for row, start in zip(rows, starts, strict=True))
        return logprobs(self, rows, starts, **rest)

    monkeypatch.setattr(GgufCausalLM, "generate_batch_tokens", generated)
    monkeypatch.setattr(GgufCausalLM, "batch_completion_token_logprobs", scored)
    texts: list[str] = []

    def reward(_id: str, candidate: Any, _context: int) -> float:
        texts.append(candidate["raw_json"])
        return float(len(texts) % 2)

    grpo(ref(path), reward, group_size=8, max_completion_len=96)
    round_one = replies[:8]
    ended = [ids for ids, why in round_one if why == "stop"]
    assert 0 < len(ended) < 8
    assert all(ids[-1] in ends and not ends.intersection(ids[:-1]) for ids in ended)
    assert trained == [ids for ids, _why in round_one]
    assert not any(end in text for text in texts for end in _END_TOKENS)


@pytest.mark.parametrize(("reward", "said"), [(float("nan"), "nan"), (float("inf"), "inf"), (float("-inf"), "-inf")])
def test_a_reward_that_is_not_finite_stops_the_run(
    tiny: Path, reward: float, said: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    steps: list[Any] = []
    monkeypatch.setattr(torch.optim.AdamW, "step", lambda self, closure=None: steps.append(self))
    rewards = iter([1.0, reward])
    with pytest.raises(RuntimeError, match=rf"the reward of a reply to prompt 'p1' is {said}, and it has to be"):
        grpo(ref(tiny), lambda *_: next(rewards))
    assert steps == []


# ============================================================================
# The seed, and the step that is returned
# ============================================================================


@pytest.mark.parametrize("checkpointed", [False, True])
@pytest.mark.parametrize("train", ["sft", "grpo"])
def test_the_same_seed_gives_the_same_bytes_with_dropout_on(tiny: Path, train: str, checkpointed: bool) -> None:
    def run(seed: int = 7, dropout: float = 0.2) -> bytes:
        over = {"lora_with": {"dropout": dropout}, "seed": seed, "gradient_checkpointing": checkpointed}
        if train == "sft":
            trained = sft(ref(tiny), **over)
        else:
            trained = grpo(ref(tiny), by_round(0.0, 0.0, 1.0), num_steps=2, **over)
        return bytes(trained["adapter"].value)

    before = torch.random.get_rng_state()
    first = run()
    after = torch.random.get_rng_state()
    torch.rand(3)
    assert run() == first
    assert run(seed=8) != first
    assert run(dropout=0.0) != first
    assert torch.equal(after, before)  # the caller's own draws are as they were


def test_with_nothing_evaluated_the_best_step_is_the_last(tiny: Path) -> None:
    model = ref(tiny)
    assert int(sft(model, held_out=[example()], epochs=3)["best_step"]) == 3
    assert int(sft(model, epochs=3)["best_step"]) == 3
    assert int(sft(model, held_out=[example()], epochs=3, eval_every_steps=some(1))["best_step"]) == 3
    # An evaluation still chooses: at this rate the first step's weights are the best
    worse = sft(model, held_out=[example()], epochs=3, eval_every_steps=some(1), learning_rate=5.0, min_learning_rate=5.0)
    losses = [float(step["eval_loss"].value) for step in worse["history"]]
    assert int(worse["best_step"]) == losses.index(min(losses)) + 1


# ============================================================================
# The examples
# ============================================================================


@pytest.mark.parametrize("protocol", ["chatml", "llama3", "raw"])
def test_reasoning_with_no_place_for_it_is_refused(tiny: Path, protocol: str) -> None:
    model = ref(tiny, protocol)
    why = struct({"effort": variant("low", None, LlmReasoningEffortType), "text": "Look it up."}, LlmReasoningType)
    said = f"has reasoning, which the '{protocol}' chat protocol has no place for"
    with pytest.raises(RuntimeError, match=f"message 1 of train example 'e1' {said}"):
        sft(model, train=[example(reasoning=some(why))])
    with pytest.raises(RuntimeError, match=f"message 1 of eval example 'e1' {said}"):
        sft(model, held_out=[example(reasoning=some(why))])
    told = [variant("user", "Go"), variant("assistant", {"content": "Gone", "reasoning": some("It said go.")})]
    with pytest.raises(RuntimeError, match=f"message 1 of prompt 'p1' {said}"):
        grpo(model, lambda *_: 0.5, messages=told)


def test_a_raw_prompt_may_end_in_punctuation(tmp_path: Path) -> None:
    # The vocabulary has a token across the question mark and the line after it, as Qwen's and Llama 3's do
    header = {"tokenizer.ggml.pre": "qwen2"}
    path = write_tiny_model(tmp_path / "merged.gguf", vocabulary=["?Ċ"], merges=["? Ċ"], header=header)
    for ask in ("What is the status?", "Status"):
        trained = sft(ref(path, "raw"), train=[example(ask)], epochs=1)
        assert int(trained["total_tokens"]) == len('\n{"ok":true,"score":"7"}')
