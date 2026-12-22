#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""Platform function implementations for ``LlmFinetuning`` (``east-py-datascience`` only).

Provides ``llm_export_gguf_lora``, ``llm_finetune_sft``, and ``llm_finetune_grpo``.
"""

from __future__ import annotations

import math
import os
import sys
import time
from collections.abc import Callable
from typing import TYPE_CHECKING, Any

from east import none, some
from east.runtime.platform import generic_platform_function, platform_function, platform_functions
from east.serialization.json import encode_json_for
from east.types.types import ArrayType, EastType, FloatType, FunctionType, OptionType, StringType
from east.types.values import EastArray, EastStruct, EastVariant

from east_py_datascience._common import expect_case
from east_py_datascience.llm._gguf import (
    E3LlmAdapter,
    decode_e3llm_blob,
    encode_e3llm_blob,
    read_gguf_lora,
)
from east_py_datascience.llm._grammar import (
    JsonSchemaPrefixValidator,
    decode_east_json_strict,
    schema_for_east_type,
)
from east_py_datascience.llm._runtime import (
    cosine_lr,
    get_cached_model,
    mk_array,
    mk_struct,
    mk_variant,
    pack_adapter_blob,
    parse_messages,
    parse_reasoning_effort,
    stop_strings_for_protocol,
    validate_adapter_for_model,
)
from east_py_datascience.llm._tokenizer import (
    ChatMessage,
    format_chat_segments,
    format_sft_example_tokens,
    split_atem_output,
)
from east_py_datascience.llm.types import (
    LlmBaseModelRefType,
    LlmGrpoConfigType,
    LlmModelBlobType,
    LlmSftConfigType,
    LlmTrainResultType,
    LlmTrainStepMetricType,
    _check_llm_support,
    llm_grpo_prompt_type,
    llm_sft_example_type,
    llm_typed_candidate_type,
)

if TYPE_CHECKING:
    from east_py_datascience.llm._model import _LoraParam

# ============================================================================
# 1. llm_export_gguf_lora
# ============================================================================


@platform_function(
    name="llm_export_gguf_lora",
    inputs=[LlmModelBlobType, FloatType],
    output=LlmModelBlobType,
)
def llm_export_gguf_lora(adapter: EastVariant, default_scale: float) -> EastVariant:
    """Validate an ``E3LLM001`` LoRA adapter blob and re-pack with a new default scale."""
    blob = expect_case(adapter, "llm_lora", "llm_export_gguf_lora")
    env = decode_e3llm_blob(blob, "llm_export_gguf_lora")
    # Deep-validate embedded GGUF LoRA tensors
    read_gguf_lora(env.gguf_lora_bytes)
    updated = E3LlmAdapter(
        base_model_id=env.base_model_id,
        base_sha256=env.base_sha256,
        chat_protocol=env.chat_protocol,
        default_lora_scale=float(default_scale),
        lora_rank=env.lora_rank,
        lora_alpha=env.lora_alpha,
        gguf_lora_bytes=env.gguf_lora_bytes,
        metadata_json=env.metadata_json,
    )
    return mk_variant("llm_lora", encode_e3llm_blob(updated), LlmModelBlobType)


# ============================================================================
# 2. llm_finetune_sft<T>
# ============================================================================


@generic_platform_function(
    type_parameters=["T"],
    name="llm_finetune_sft",
    inputs=[
        LlmBaseModelRefType,
        OptionType(LlmModelBlobType),
        ArrayType(llm_sft_example_type("T")),
        ArrayType(llm_sft_example_type("T")),
        LlmSftConfigType,
    ],
    output=LlmTrainResultType,
)
def llm_finetune_sft(
    _platform_list: Any, T: EastType  # noqa: N803
) -> Callable[[EastStruct, EastVariant, EastArray, EastArray, EastStruct], EastStruct]:
    """Run generic supervised LoRA fine-tuning (SFT) over typed East ``T`` targets."""
    # Validate T has a canonical JSON form up front (before loading model weights)
    schema_for_east_type(T, None)
    encode_target = encode_json_for(T)

    def _impl(
        model: EastStruct,
        init_adapter: EastVariant,
        train: EastArray,
        eval_examples: EastArray,
        config: EastStruct,
    ) -> EastStruct:
        _check_llm_support()
        import torch

        if len(train) == 0:
            raise RuntimeError("llm_finetune_sft: train examples must be non-empty")

        t_start = time.perf_counter()
        lm, _dev_label = get_cached_model(
            model, config["device"], "llm_finetune_sft", for_training=True
        )
        protocol = str(model["chat_protocol"].type)
        lora_cfg = config["lora"]
        rank = int(lora_cfg["rank"])
        alpha = float(lora_cfg["alpha"])
        dropout = float(lora_cfg["dropout"])
        target_modules = [str(x) for x in lora_cfg["target_modules"]]
        use_rslora = bool(lora_cfg["use_rslora"])
        seed = int(config["seed"])

        init_gguf: bytes | None = None
        init_inner = init_adapter.unwrap_or(None)
        if init_inner is not None:
            init_blob = expect_case(init_inner, "llm_lora", "llm_finetune_sft")
            init_env = decode_e3llm_blob(init_blob, "llm_finetune_sft")
            validate_adapter_for_model(init_env, model, "llm_finetune_sft")
            init_gguf = init_env.gguf_lora_bytes

        loras = lm.create_lora_params(
            rank=rank,
            alpha=alpha,
            dropout=dropout,
            target_modules=target_modules,
            use_rslora=use_rslora,
            seed=seed,
            init_gguf_bytes=init_gguf,
        )
        params = [p for lp in loras.values() for p in (lp.a, lp.b)]

        max_seq_len = int(config["max_seq_len"])
        if max_seq_len <= 0:
            raise RuntimeError(f"llm_finetune_sft: max_seq_len must be > 0, got {max_seq_len}")
        epochs = max(1, int(config["epochs"]))
        micro_bs = max(1, int(config["micro_batch_size"]))
        grad_accum = max(1, int(config["grad_accum_steps"]))
        base_lr = float(config["learning_rate"])
        min_lr = float(config["min_learning_rate"])
        warmup_ratio = float(config["warmup_ratio"])
        weight_decay = float(config["weight_decay"])
        max_grad_norm = float(config["max_grad_norm"])
        assistant_only = bool(config["assistant_only_loss"])
        grad_ckpt = bool(config["gradient_checkpointing"])
        eval_every = config["eval_every_steps"].unwrap_or(None)

        def encode_split(
            split: EastArray, split_name: str
        ) -> list[tuple[list[int], list[int], float]]:
            out_rows: list[tuple[list[int], list[int], float]] = []
            for ex in split:
                ex_id = str(ex["id"])
                msgs = parse_messages(ex["messages"])
                target_json = encode_target(ex["target"]).decode("utf-8")
                reas_opt = ex["reasoning"].unwrap_or(None)
                if reas_opt is None:
                    effort = "none"
                    reas_text: str | None = None
                else:
                    effort = str(reas_opt["effort"].type)
                    reas_text = str(reas_opt["text"])
                msgs.append(
                    ChatMessage(
                        role="assistant",
                        content=target_json,
                        reasoning=reas_text,
                    )
                )
                ids, lbls = format_sft_example_tokens(
                    lm.tokenizer, msgs, protocol, effort, assistant_only
                )
                if len(ids) > max_seq_len:
                    raise RuntimeError(
                        f"llm_finetune_sft: {split_name} example {ex_id!r} tokenized to {len(ids)} "
                        f"tokens, exceeding max_seq_len={max_seq_len} (raise config.max_seq_len or "
                        "shorten the conversation to avoid corrupting the target JSON / EOT)"
                    )
                if len(ids) >= 2:
                    w = float(ex["weight"])
                    if not math.isfinite(w) or w < 0.0:
                        raise RuntimeError(
                            f"llm_finetune_sft: example weight must be finite and non-negative, got {w}"
                        )
                    out_rows.append((ids, lbls, w))
            return out_rows

        train_rows = encode_split(train, "train")
        eval_rows = encode_split(eval_examples, "eval")
        if not train_rows:
            raise RuntimeError("llm_finetune_sft: no training examples produced >= 2 tokens")

        active_train_weights = [
            w for _ids, lbls, w in train_rows if any(t != -100 for t in lbls[1:])
        ]
        mean_train_weight = (
            sum(active_train_weights) / float(len(active_train_weights))
            if active_train_weights
            else 0.0
        )
        if mean_train_weight <= 0.0:
            raise RuntimeError("llm_finetune_sft: training example weights must sum to > 0")

        optimizer = torch.optim.AdamW(params, lr=base_lr, weight_decay=weight_decay)
        steps_per_epoch = max(1, math.ceil(len(train_rows) / float(micro_bs * grad_accum)))
        total_steps = epochs * steps_per_epoch

        rng = torch.Generator()
        rng.manual_seed(seed & 0x7FFFFFFF)

        history: list[EastStruct] = []
        best_step = 0
        best_metric = float("inf")
        best_state: dict[str, tuple[torch.Tensor, torch.Tensor]] | None = None
        total_tokens = 0
        global_step = 0

        pad_id = lm.tokenizer.bos_id if 0 <= lm.tokenizer.bos_id < lm.vocab_size else 0
        verbose = os.environ.get("EAST_LLM_VERBOSE") == "1"

        def _collate_right_pad(
            rows: list[tuple[list[int], list[int], float]]
        ) -> tuple[torch.Tensor, torch.Tensor, torch.Tensor]:
            max_len = max(len(r[0]) for r in rows)
            bsz = len(rows)
            it = torch.full((bsz, max_len), pad_id, device=lm.device, dtype=torch.long)
            lt = torch.full((bsz, max_len), -100, device=lm.device, dtype=torch.long)
            wt = torch.empty((bsz,), device=lm.device, dtype=torch.float32)
            for bi, (ids, lbls, w) in enumerate(rows):
                n = len(ids)
                it[bi, :n] = torch.tensor(ids, device=lm.device, dtype=torch.long)
                lt[bi, :n] = torch.tensor(lbls, device=lm.device, dtype=torch.long)
                wt[bi] = float(w)
            return it, lt, wt

        @torch.no_grad()
        def compute_eval_loss() -> float:
            if not eval_rows:
                return float("nan")
            loss_sum = 0.0
            tok_sum = 0
            eval_bs = max(1, min(micro_bs, 8))
            for start in range(0, len(eval_rows), eval_bs):
                chunk = eval_rows[start : start + eval_bs]
                it, lt, _wt = _collate_right_pad(chunk)
                lval, ntok = lm.chunked_causal_ce_loss(it, lt, loras, 1.0, training=False)
                loss_sum += float(lval.item()) * ntok
                tok_sum += ntok
            return loss_sum / float(max(1, tok_sum))

        for epoch_idx in range(epochs):
            perm = torch.randperm(len(train_rows), generator=rng).tolist()
            cursor = 0
            while cursor < len(perm):
                step_t0 = time.perf_counter()
                lr = cosine_lr(global_step, total_steps, base_lr, min_lr, warmup_ratio)
                for pg in optimizer.param_groups:
                    pg["lr"] = lr
                optimizer.zero_grad(set_to_none=True)

                step_batches: list[list[tuple[list[int], list[int], float]]] = []
                for _ in range(grad_accum):
                    if cursor >= len(perm):
                        break
                    batch_indices = perm[cursor : cursor + micro_bs]
                    cursor += micro_bs
                    step_batches.append([train_rows[idx] for idx in batch_indices])

                step_active = sum(
                    1
                    for batch_rows in step_batches
                    for _ids, lbls, _w in batch_rows
                    if any(t != -100 for t in lbls[1:])
                )
                step_active_weight = sum(
                    w
                    for batch_rows in step_batches
                    for _ids, lbls, w in batch_rows
                    if any(t != -100 for t in lbls[1:])
                )
                step_denom = float(step_active) * mean_train_weight

                step_loss_val = 0.0
                step_tokens = 0
                if step_denom > 0.0 and step_active_weight > 0.0:
                    for batch_rows in step_batches:
                        it, lt, wt = _collate_right_pad(batch_rows)
                        micro_loss, ntok = lm.chunked_causal_ce_loss(
                            it,
                            lt,
                            loras,
                            1.0,
                            training=True,
                            gradient_checkpointing=grad_ckpt,
                            sample_weights=wt,
                            weight_denom=step_denom,
                        )
                        if ntok > 0:
                            micro_loss.backward()
                            step_loss_val += float(micro_loss.item())
                            step_tokens += ntok

                if step_denom > 0.0 and step_active_weight > 0.0 and step_tokens > 0:
                    if max_grad_norm > 0.0:
                        torch.nn.utils.clip_grad_norm_(params, max_grad_norm)
                    optimizer.step()
                global_step += 1
                total_tokens += step_tokens
                mean_step_loss = step_loss_val
                step_dt = max(1e-6, time.perf_counter() - step_t0)

                ev_loss: float | None = None
                if (
                    eval_rows
                    and eval_every is not None
                    and int(eval_every) > 0
                    and (global_step % int(eval_every) == 0 or global_step == total_steps)
                ):
                    ev_loss = compute_eval_loss()

                if verbose:
                    ev_str = f" eval_loss={ev_loss:.4f}" if ev_loss is not None else ""
                    print(
                        f"[llm_sft] step {global_step}/{total_steps} "
                        f"ep={epoch_idx + min(1.0, cursor / float(len(perm))):.2f} "
                        f"loss={mean_step_loss:.4f}{ev_str} lr={lr:.2e} "
                        f"tok/s={step_tokens / step_dt:.1f} dt={step_dt:.1f}s",
                        file=sys.stderr,
                        flush=True,
                    )

                if ev_loss is not None:
                    if ev_loss < best_metric:
                        best_metric = ev_loss
                        best_step = global_step
                        best_state = {
                            k: (lp.a.detach().clone(), lp.b.detach().clone())
                            for k, lp in loras.items()
                        }
                elif not eval_rows:
                    best_step = global_step

                history.append(
                    mk_struct(
                        {
                            "step": int(global_step),
                            "epoch": float(epoch_idx + min(1.0, cursor / float(len(perm)))),
                            "loss": float(mean_step_loss),
                            "eval_loss": some(float(ev_loss)) if ev_loss is not None else none,
                            "mean_reward": none,
                            "reward_std": none,
                            "kl": none,
                            "learning_rate": float(lr),
                            "tokens_per_sec": float(step_tokens / step_dt),
                        },
                        LlmTrainStepMetricType,
                    )
                )

        if best_state is not None:
            with torch.no_grad():
                for k, (ba, bb) in best_state.items():
                    loras[k].a.copy_(ba)
                    loras[k].b.copy_(bb)

        gguf_bytes = lm.export_lora_gguf(loras, rank, alpha, use_rslora)
        adapter_val = pack_adapter_blob(
            model,
            protocol,
            rank,
            alpha,
            gguf_bytes,
            {
                "method": "sft",
                "runner": "east-py-datascience",
                "steps": global_step,
                "best_step": best_step,
                "target_modules": target_modules,
                "use_rslora": use_rslora,
            },
        )
        return mk_struct(
            {
                "adapter": adapter_val,
                "history": mk_array(LlmTrainStepMetricType, history),
                "best_step": int(best_step),
                "total_tokens": int(total_tokens),
                "wall_seconds": float(time.perf_counter() - t_start),
            },
            LlmTrainResultType,
        )

    return _impl


# ============================================================================
# 3. llm_finetune_grpo<T, C>
# ============================================================================


@generic_platform_function(
    type_parameters=["T", "C"],
    name="llm_finetune_grpo",
    inputs=[
        LlmBaseModelRefType,
        OptionType(LlmModelBlobType),
        ArrayType(llm_grpo_prompt_type("C")),
        FunctionType([StringType, llm_typed_candidate_type("T"), "C"], FloatType),  # type: ignore[list-item]
        LlmGrpoConfigType,
    ],
    output=LlmTrainResultType,
)
def llm_finetune_grpo(
    _platform_list: Any, T: EastType, C: EastType  # noqa: N803
) -> Callable[
    [EastStruct, EastVariant, EastArray, Callable[[str, EastStruct, Any], float], EastStruct],
    EastStruct,
]:
    """Run generic GRPO over East output type ``T`` and verifier context ``C``."""
    _ = C
    # Validate T has a JSON form up front before loading model weights
    default_schema = schema_for_east_type(T, None)
    cand_type = llm_typed_candidate_type(T)

    def _impl(
        model: EastStruct,
        init_adapter: EastVariant,
        prompts: EastArray,
        reward_fn: Callable[[str, EastStruct, Any], float],
        config: EastStruct,
    ) -> EastStruct:
        _check_llm_support()
        import torch

        if len(prompts) == 0:
            raise RuntimeError("llm_finetune_grpo: prompts must be non-empty")

        t_start = time.perf_counter()
        lm, _dev_label = get_cached_model(
            model, config["device"], "llm_finetune_grpo", for_training=True
        )
        protocol = str(model["chat_protocol"].type)
        lora_cfg = config["lora"]
        rank = int(lora_cfg["rank"])
        alpha = float(lora_cfg["alpha"])
        dropout = float(lora_cfg["dropout"])
        target_modules = [str(x) for x in lora_cfg["target_modules"]]
        use_rslora = bool(lora_cfg["use_rslora"])
        seed = int(config["seed"])

        init_gguf: bytes | None = None
        init_inner = init_adapter.unwrap_or(None)
        if init_inner is not None:
            init_blob = expect_case(init_inner, "llm_lora", "llm_finetune_grpo")
            init_env = decode_e3llm_blob(init_blob, "llm_finetune_grpo")
            validate_adapter_for_model(init_env, model, "llm_finetune_grpo")
            init_gguf = init_env.gguf_lora_bytes

        loras = lm.create_lora_params(
            rank=rank,
            alpha=alpha,
            dropout=dropout,
            target_modules=target_modules,
            use_rslora=use_rslora,
            seed=seed,
            init_gguf_bytes=init_gguf,
        )
        # When warm-starting GRPO from an SFT adapter, anchor the KL penalty to a compact frozen
        # snapshot of the SFT policy (not the untuned base model). Without a warm-start, use
        # zero-extra-copy `lora_scale=0.0` (base model).
        ref_loras: dict[str, _LoraParam] | None = (
            lm.load_frozen_lora(init_gguf) if init_gguf is not None else None
        )
        params = [p for lp in loras.values() for p in (lp.a, lp.b)]

        max_prompt_len = int(config["max_prompt_len"])
        max_comp_len = max(1, int(config["max_completion_len"]))
        group_size = max(2, int(config["group_size"]))
        num_steps = max(1, int(config["num_steps"]))
        prompts_per_step = max(1, int(config["prompts_per_step"]))
        base_lr = float(config["learning_rate"])
        min_lr = float(config["min_learning_rate"])
        warmup_ratio = float(config["warmup_ratio"])
        weight_decay = float(config["weight_decay"])
        max_grad_norm = float(config["max_grad_norm"])
        kl_beta = float(config["kl_beta"])
        clip_eps = float(config["clip_eps"])
        temperature = float(config["temperature"])
        top_p = float(config["top_p"])
        effort = parse_reasoning_effort(config["reasoning_effort"])
        grad_ckpt = bool(config["gradient_checkpointing"])
        guided_decoding = bool(config["guided_decoding"])
        override_raw = config["grammar_override"].unwrap_or(None)
        grammar: JsonSchemaPrefixValidator | None = None
        if guided_decoding:
            schema = (
                schema_for_east_type(T, str(override_raw))
                if override_raw is not None
                else default_schema
            )
            grammar = JsonSchemaPrefixValidator(schema)
        stop_strings = stop_strings_for_protocol([], protocol)
        lazy_trigger = (
            "to=user<|message|>"
            if (grammar is not None and protocol == "atem" and effort != "none")
            else None
        )

        optimizer = torch.optim.AdamW(params, lr=base_lr, weight_decay=weight_decay)
        history: list[EastStruct] = []
        best_step = 1
        best_reward = float("-inf")
        best_state: dict[str, tuple[torch.Tensor, torch.Tensor]] | None = None
        total_tokens = 0
        n_prompts = len(prompts)
        verbose = os.environ.get("EAST_LLM_VERBOSE") == "1"

        # Deterministic seeded epoch-shuffled prompt schedule (matching SFT) + fail-fast token check.
        rng = torch.Generator()
        rng.manual_seed(seed & 0x7FFFFFFF)
        total_draws = num_steps * prompts_per_step
        draw_indices: list[int] = []
        while len(draw_indices) < total_draws:
            draw_indices.extend(torch.randperm(n_prompts, generator=rng).tolist())
        draw_indices = draw_indices[:total_draws]

        encoded_prompts: dict[int, tuple[str, Any, list[int]]] = {}
        for idx in dict.fromkeys(draw_indices):
            pr = prompts[idx]
            pr_id = str(pr["id"])
            pr_ctx = pr["context"]
            pr_msgs = parse_messages(pr["messages"])
            pr_segs = format_chat_segments(
                pr_msgs, protocol, effort, add_generation_prompt=True
            )
            pr_ids = lm.tokenizer.encode_segments(pr_segs, add_bos=True)
            if max_prompt_len > 0 and len(pr_ids) > max_prompt_len:
                raise RuntimeError(
                    f"llm_finetune_grpo: prompt {pr_id!r} tokenized to {len(pr_ids)} tokens, "
                    f"exceeding max_prompt_len={max_prompt_len} (raise config.max_prompt_len or "
                    "shorten the prompt to avoid truncating the system prompt)"
                )
            encoded_prompts[idx] = (pr_id, pr_ctx, pr_ids)

        for step in range(num_steps):
            step_t0 = time.perf_counter()
            lr = cosine_lr(step, num_steps, base_lr, min_lr, warmup_ratio)
            for pg in optimizer.param_groups:
                pg["lr"] = lr
            optimizer.zero_grad(set_to_none=True)

            step_rewards: list[float] = []
            step_kls: list[float] = []
            step_tokens = 0
            total_loss_terms = 0
            loss_scalar_sum = 0.0

            for p_idx in range(prompts_per_step):
                pr_idx = draw_indices[step * prompts_per_step + p_idx]
                pr_id, pr_ctx, pr_ids = encoded_prompts[pr_idx]

                # Prefill prompt ONCE and decode all `group_size` rollouts in ONE batched GPU sweep!
                roll_seeds = [
                    seed + step * 10007 + p_idx * 131 + g_idx for g_idx in range(group_size)
                ]
                prefix_kv, prefix_last_h = lm.prefill_prefix(pr_ids, loras=loras, lora_scale=1.0)
                batch_gens = lm.generate_batch_tokens(
                    [pr_ids] * group_size,
                    max_tokens=max_comp_len,
                    temperature=max(temperature, 1e-4),
                    top_p=top_p,
                    top_k=0,
                    min_p=0.0,
                    repeat_penalty=1.0,
                    seeds=roll_seeds,
                    stop_strings=stop_strings,
                    loras=loras,
                    lora_scale=1.0,
                    grammar=grammar,
                    lazy_grammar_trigger=lazy_trigger,
                    shared_prefix_len=len(pr_ids),
                    shared_prefix_kv=prefix_kv,
                    shared_prefix_last_hidden=prefix_last_h,
                )
                del prefix_kv, prefix_last_h

                group_r: list[float] = []
                valid_full_ids: list[list[int]] = []
                valid_rewards: list[float] = []
                for gen_ids, raw_out, _fin in batch_gens:
                    reas, raw_json = split_atem_output(raw_out, protocol)
                    ok, decoded, err_msg, err_ptr = decode_east_json_strict(T, raw_json)
                    cand_struct = mk_struct(
                        {
                            "value": some(decoded) if ok else none,
                            "parse_error": none if ok else some(str(err_msg or "parse error")),
                            "parse_pointer": none if ok else some(str(err_ptr or "")),
                            "raw_json": raw_json,
                            "reasoning": some(reas) if reas is not None else none,
                        },
                        cand_type,
                    )
                    # Direct in-process call into compiled typed East reward closure!
                    r_val = float(reward_fn(pr_id, cand_struct, pr_ctx))
                    group_r.append(r_val)
                    step_rewards.append(r_val)
                    if gen_ids:
                        valid_full_ids.append(pr_ids + gen_ids)
                        valid_rewards.append(r_val)
                        step_tokens += len(gen_ids)

                if not valid_full_ids:
                    continue

                p_lens = [len(pr_ids)] * len(valid_full_ids)
                with torch.no_grad():
                    old_lps = lm.batch_completion_token_logprobs(
                        valid_full_ids, p_lens, loras=loras, lora_scale=1.0, training=False
                    )
                    ref_lps = lm.batch_completion_token_logprobs(
                        valid_full_ids,
                        p_lens,
                        loras=ref_loras if ref_loras is not None else loras,
                        lora_scale=1.0 if ref_loras is not None else 0.0,
                        training=False,
                    )

                r_mean = sum(group_r) / float(len(group_r))
                r_var = sum((r - r_mean) ** 2 for r in group_r) / float(len(group_r))
                r_std = math.sqrt(r_var)

                # Accumulate gradients per micro-batch of 2 rollouts so VRAM stays bounded on 30B
                denom_est = float(max(1, prompts_per_step * len(valid_full_ids)))
                train_chunk = 2 if (grad_ckpt and lm.device.type == "cuda") else 1
                for c_start in range(0, len(valid_full_ids), train_chunk):
                    c_end = min(c_start + train_chunk, len(valid_full_ids))
                    cur_lps = lm.batch_completion_token_logprobs(
                        valid_full_ids[c_start:c_end],
                        p_lens[c_start:c_end],
                        loras=loras,
                        lora_scale=1.0,
                        training=True,
                        gradient_checkpointing=grad_ckpt,
                    )
                    chunk_loss = torch.zeros((), device=lm.device, dtype=torch.float32)
                    for off, cur_lp in enumerate(cur_lps):
                        idx = c_start + off
                        adv = (valid_rewards[idx] - r_mean) / (r_std + 1e-8)
                        old_lp = old_lps[idx]
                        ref_lp = ref_lps[idx]
                        log_ratio = cur_lp - old_lp
                        ratio = torch.exp(torch.clamp(log_ratio, -10.0, 10.0))
                        clipped = torch.clamp(ratio, 1.0 - clip_eps, 1.0 + clip_eps)
                        surr = torch.minimum(ratio * adv, clipped * adv)
                        # Non-negative Schulman KL estimator: exp(ref - cur) - (ref - cur) - 1
                        kl_diff = torch.clamp(ref_lp - cur_lp, -10.0, 10.0)
                        kl_tok = torch.exp(kl_diff) - kl_diff - 1.0
                        term_loss = -(surr - kl_beta * kl_tok).mean()
                        chunk_loss = chunk_loss + term_loss
                        loss_scalar_sum += float(term_loss.detach().item())
                        total_loss_terms += 1
                        step_kls.append(float(kl_tok.detach().mean().item()))
                    (chunk_loss / denom_est).backward()

            mean_r = sum(step_rewards) / float(max(1, len(step_rewards)))
            var_r = sum((r - mean_r) ** 2 for r in step_rewards) / float(max(1, len(step_rewards)))
            std_r = math.sqrt(var_r)
            mean_kl = sum(step_kls) / float(max(1, len(step_kls)))

            # Snapshot pre-step weights (the exact policy scored by `mean_r`) BEFORE `optimizer.step()`!
            if mean_r >= best_reward:
                best_reward = mean_r
                best_step = step + 1
                best_state = {
                    k: (lp.a.detach().clone(), lp.b.detach().clone()) for k, lp in loras.items()
                }

            loss_scalar = 0.0
            if total_loss_terms > 0:
                if max_grad_norm > 0.0:
                    torch.nn.utils.clip_grad_norm_(params, max_grad_norm)
                optimizer.step()
                loss_scalar = loss_scalar_sum / float(total_loss_terms)

            total_tokens += step_tokens
            step_dt = max(1e-6, time.perf_counter() - step_t0)

            if verbose:
                print(
                    f"[llm_grpo] step {step + 1}/{num_steps} reward={mean_r:.4f}±{std_r:.4f} "
                    f"kl={mean_kl:.4f} loss={loss_scalar:.4f} lr={lr:.2e} "
                    f"tok/s={step_tokens / step_dt:.1f} dt={step_dt:.1f}s",
                    file=sys.stderr,
                    flush=True,
                )

            history.append(
                mk_struct(
                    {
                        "step": int(step + 1),
                        "epoch": float((step + 1) * prompts_per_step / float(n_prompts)),
                        "loss": float(loss_scalar),
                        "eval_loss": none,
                        "mean_reward": some(float(mean_r)),
                        "reward_std": some(float(std_r)),
                        "kl": some(float(mean_kl)),
                        "learning_rate": float(lr),
                        "tokens_per_sec": float(step_tokens / step_dt),
                    },
                    LlmTrainStepMetricType,
                )
            )

        if best_state is not None:
            with torch.no_grad():
                for k, (ba, bb) in best_state.items():
                    loras[k].a.copy_(ba)
                    loras[k].b.copy_(bb)

        gguf_bytes = lm.export_lora_gguf(loras, rank, alpha, use_rslora)
        adapter_val = pack_adapter_blob(
            model,
            protocol,
            rank,
            alpha,
            gguf_bytes,
            {
                "method": "grpo",
                "runner": "east-py-datascience",
                "steps": num_steps,
                "best_step": best_step,
                "target_modules": target_modules,
                "use_rslora": use_rslora,
            },
        )
        return mk_struct(
            {
                "adapter": adapter_val,
                "history": mk_array(LlmTrainStepMetricType, history),
                "best_step": int(best_step),
                "total_tokens": int(total_tokens),
                "wall_seconds": float(time.perf_counter() - t_start),
            },
            LlmTrainResultType,
        )

    return _impl


llm_finetuning_impl = platform_functions(__name__)

__all__ = [
    "llm_export_gguf_lora",
    "llm_finetune_grpo",
    "llm_finetune_sft",
    "llm_finetuning_impl",
]
