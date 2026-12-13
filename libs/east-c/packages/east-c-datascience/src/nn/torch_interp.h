/*
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under the Business Source License 1.1. See LICENSE.md for details.
 */
/* The interpreter of a network plan on libtorch (docs/neural-networks.md §4,
 * §5): the same ATen kernels the python interpreter runs on, CPU or CUDA by
 * the build linked, with autograd for training. The twin of
 * east_py_datascience/nn/_torch.py and nn_impl.py's trainer. */
#ifndef EAST_DATASCIENCE_NN_TORCH_INTERP_H
#define EAST_DATASCIENCE_NN_TORCH_INTERP_H

#include "plan.h"

#include "../value_util.h"

#include <ATen/autocast_mode.h>
#include <torch/torch.h>

#include <cstdint>
#include <functional>
#include <map>
#include <optional>
#include <set>
#include <string>
#include <unordered_map>
#include <vector>

namespace east_ds::nn
{

/* Scoped bfloat16 autocast override: saves and restores enclosing autocast state. */
struct AutocastGuard {
    c10::DeviceType type_;
    bool prev_enabled_;
    at::ScalarType prev_dtype_;
    bool changed_;

    AutocastGuard(torch::Device device, std::optional<bool> enable_bf16)
        : type_(device.type()), prev_enabled_(at::autocast::is_autocast_enabled(type_)),
          prev_dtype_(at::autocast::get_autocast_dtype(type_)), changed_(enable_bf16.has_value())
    {
        if (!changed_) return;
        at::autocast::set_autocast_enabled(type_, *enable_bf16);
        if (*enable_bf16) at::autocast::set_autocast_dtype(type_, at::kBFloat16);
    }

    ~AutocastGuard()
    {
        if (!changed_) return;
        at::autocast::clear_cache();
        at::autocast::set_autocast_enabled(type_, prev_enabled_);
        at::autocast::set_autocast_dtype(type_, prev_dtype_);
    }

    AutocastGuard(const AutocastGuard &) = delete;
    AutocastGuard &operator=(const AutocastGuard &) = delete;
};

using Tensors = std::map<std::string, torch::Tensor>;

/* Precomputed range & monotonicity metadata for an int64 tensor, so CUDA ops
 * (gather, embedding_bag, segment_reduce, scatter_*) validate bounds and
 * choose sorted vs unsorted CSR without per-op GPU->CPU syncs. */
struct IntMeta {
    bool empty = true;
    int64_t min_val = 0;
    int64_t max_val = 0;
    bool has_sorted = false;
    bool non_decreasing = true;
};

struct IntMetaEntry {
    int64_t version = 0;
    IntMeta meta;
};

using IntMetaMap = std::unordered_map<const c10::TensorImpl *, IntMetaEntry>;

/* Compute min, max and (for 1-D tensors) non-decreasing flag in one pass over
 * a CPU int64 tensor. */
IntMeta compute_cpu_int_meta(const torch::Tensor &t);

/* float / integer / boolean of a tensor's scalar type. */
DType dtype_of_tensor(const torch::Tensor &t);
torch::ScalarType scalar_type_of(DType d);

class Interpreter
{
  public:
    Interpreter(std::string fn, torch::Device device, bool training, uint64_t seed,
                std::set<std::string> recompute = {});

    /* The tensors the operands name, given the batch's inputs (checked against
     * the plan) and the prepared weights. */
    Tensors run(const Plan &plan, const Tensors &weights, const Tensors &inputs,
                const std::vector<std::string> &operands);

    struct Value {
        bool many = false;
        torch::Tensor one;
        Tensors several;
    };
    using Env = std::map<std::string, Value>;

  private:
    Tensors eval(const Plan &plan, const Tensors &bound, const std::string &prefix,
                 const std::vector<std::string> &operands);
    torch::Tensor get(const Env &env, const std::string &operand);
    Value node(const Plan &plan, const Node &node, Env &env, const std::string &prefix,
               const std::set<std::string> &wanted);
    Value call(const Plan &plan, const Node &node, Env &env, const std::string &prefix,
               const std::set<std::string> &wanted);
    Value loop(const Plan &plan, const Node &node, Env &env, const std::string &prefix);
    torch::Tensor attention(const Plan &plan, const Node &node, Env &env);
    torch::Tensor attention_key_sets(const Plan &plan, const Node &nd, const torch::Tensor &q,
                                     const torch::Tensor &k, const torch::Tensor &v, int64_t heads,
                                     int64_t kv_heads, int64_t dh, const torch::Tensor &ptr,
                                     const torch::Tensor &keys, double scale,
                                     const torch::Tensor &sparse_bias, const std::string &drop_mode,
                                     double drop_p);
    /* The node's draws shaped like `like` (§4, Training and noise): one row per
     * key (`keys` an integer [rows], or undefined for the row positions),
     * uniform on [0, 1) or standard normal, computed directly on `like`'s device
     * as f32 (or f64 when dtype == DType::Float64). */
    torch::Tensor draw(const Plan &plan, const Node &node, const torch::Tensor &like,
                       const torch::Tensor &keys, bool normal, DType dtype = DType::Float);
    /* Boolean keep mask for dropout, computed directly on `like`'s device in
     * int64 without allocating a float64 buffer. */
    torch::Tensor dropout_keep(const Plan &plan, const Node &node, const torch::Tensor &like,
                               double p);
    /* Apply SplitMix64 dropout to `x`: uses the single-pass fused CUDA PTX
     * kernel when available on CUDA (f32/f64/bf16/f16), falling back to the
     * bit-identical ATen `dropout_keep` path otherwise. */
    torch::Tensor apply_dropout(const Plan &plan, const Node &node, const torch::Tensor &x,
                                double p);
    /* Look up or compute range/sortedness metadata for an int64 tensor. */
    IntMeta get_int_meta(const torch::Tensor &t, bool need_sorted);
    /* Validate index bounds [0, n) using cached IntMeta; optionally populate
     * sortedness metadata when `need_sorted` is true. */
    IntMeta check_index_fast(const torch::Tensor &index, int64_t n,
                             const std::function<Error(const std::string &)> &bad,
                             const std::string &what, bool need_sorted = false);
    /* Cached (perm, offsets) CSR representation for a 1-D `segments` tensor and
     * bag count `n_seg` (cleared at the end of `run()`). */
    std::pair<torch::Tensor, torch::Tensor> segment_csr(const torch::Tensor &segments,
                                                        int64_t n_seg, bool non_decreasing);

    /* A recomputed call (§5, recompute): the module run again in the backward
     * pass from its inputs and weights, its draws replayed. */
    Value recomputed_call(const Plan &module, const Node &nd, const Tensors &bound,
                          const std::string &sub_prefix, const std::vector<std::string> &outputs,
                          const std::vector<std::string> &operands);

    struct CachedIntMeta {
        torch::Tensor ref; /* keeps TensorImpl* alive while cached */
        int64_t version = 0;
        IntMeta meta;
    };
    struct CachedSegCsr {
        torch::Tensor seg_ref; /* keeps TensorImpl* alive while cached */
        int64_t seg_version = 0;
        torch::Tensor perm;    /* undefined when segments already non-decreasing */
        torch::Tensor offsets; /* [n_seg] int64 CSR offsets */
    };
    struct SegCsrKey {
        const c10::TensorImpl *impl;
        int64_t n_seg;
        bool operator==(const SegCsrKey &o) const
        {
            return impl == o.impl && n_seg == o.n_seg;
        }
    };
    struct SegCsrKeyHash {
        size_t operator()(const SegCsrKey &k) const noexcept
        {
            size_t h1 = std::hash<const void *>{}(k.impl);
            size_t h2 = std::hash<int64_t>{}(k.n_seg);
            return h1 ^ (h2 + 0x9e3779b97f4a7c15ULL + (h1 << 6) + (h1 >> 2));
        }
    };

    std::string fn_;
    torch::Device device_;
    bool training_;
    uint64_t seed_;
    int64_t step_ = 0;
    uint64_t path_ = 0; /* the draws' stream at this point of the evaluation (§4) */
    std::set<std::string> recompute_;
    const Tensors *weights_ = nullptr;
    const IntMetaMap *batch_int_meta_ = nullptr;
    int cache_depth_ = 0;
    c10::DeviceIndex cuda_splitmix_ready_dev_ = -2; /* cached positive device index, -2 unset */
    std::unordered_map<const c10::TensorImpl *, CachedIntMeta> run_int_meta_;
    std::unordered_map<SegCsrKey, CachedSegCsr, SegCsrKeyHash> run_seg_csr_;
    bool has_cuda_splitmix(torch::Device dev);
    friend struct RecomputeFn;

  public:
    /* Scoped binding of precomputed CPU IntMeta for the current batch's device
     * inputs (stays valid across forward + recomputed backward). */
    struct BatchIntMetaGuard {
        Interpreter &interp;
        const IntMetaMap *prev;
        BatchIntMetaGuard(Interpreter &i, const IntMetaMap *m) : interp(i), prev(i.batch_int_meta_)
        {
            interp.batch_int_meta_ = m;
        }
        ~BatchIntMetaGuard()
        {
            interp.batch_int_meta_ = prev;
        }
        BatchIntMetaGuard(const BatchIntMetaGuard &) = delete;
        BatchIntMetaGuard &operator=(const BatchIntMetaGuard &) = delete;
    };

    /* The training step from 1 (0 outside training): what every draw's stream
     * starts from, with the seed. */
    void set_step(int64_t step);
};

/* SplitMix64's finaliser, unsigned 64-bit (§4, Training and noise). */
uint64_t mix64(uint64_t z);

/* Every weight the plan reaches, moved to `device` as f32 and checked against
 * its parameter's shape (§6); `trainable` makes the trainable ones leaves
 * requiring a gradient. */
Tensors prepare_weights(const Plan &plan, const Tensors &weights, torch::Device device,
                        const std::string &fn, bool trainable);

/* The initial value of a parameter (§5, nn_init): f64 on the CPU, drawn from
 * `generator` as the python runner draws it. */
torch::Tensor init_tensor(const ParamSpec &spec, torch::Generator &generator,
                          const std::string &fn);

struct MetricSpec {
    std::string value;
    std::optional<std::string> weight;
};

struct TrainConfig {
    std::string loss;
    std::optional<std::string> loss_weight;
    /* The validation: Σ value / Σ weight over the validation batches (§5). */
    std::optional<std::string> validation, validation_weight;
    std::map<std::string, MetricSpec> metrics;
    double lr = 1e-3, beta1 = 0.9, beta2 = 0.999, eps = 1e-8, weight_decay = 0.0;
    std::string schedule = "constant";
    int64_t warmup_steps = 0;
    double min_lr = 0.0;
    bool per_epoch = false; /* the schedule's unit: epochs rather than steps */
    bool per_step = false;
    double plateau_factor = 0.5, plateau_min_lr = 0.0, plateau_threshold = 0.0;
    int64_t plateau_patience = 1;
    std::optional<double> clip_norm, ema_decay;
    bool ema_warmup = false;
    bool shuffle = false;
    int64_t epochs = 1;
    std::optional<int64_t> patience;
    bool select_last = false;
    int64_t grad_accum_steps = 1;
    bool bf16 = false;
    int64_t seed = 0;
    torch::Device device = torch::kCPU;
    std::set<std::string> recompute;
    std::optional<int64_t> progress;
};

/* The epoch's permutation of `n` batch indices (§5): Fisher–Yates on SplitMix64
 * from the state `seed + epoch × 0x9E3779B97F4A7C15`, unsigned 64-bit. */
std::vector<int64_t> shuffle_order(int64_t seed, int64_t epoch, int64_t n);

struct HistoryEntry {
    int64_t epoch;
    double loss;
    std::optional<double> validation;
    std::map<std::string, std::optional<double> > metrics;
    double learning_rate;
};

struct TrainResult {
    Tensors weights; /* the best epoch's, f64 on the CPU */
    std::vector<HistoryEntry> history;
    int64_t best_epoch = 0;
};

/* nn_train (§5): AdamW over the trainable weights under the schedule, with
 * clipping, an EMA and early stopping as configured. */
TrainResult train(const Plan &plan, const Tensors &weights, const std::vector<Tensors> &batches,
                  const std::vector<Tensors> &validation, const TrainConfig &config,
                  const std::string &fn);

} // namespace east_ds::nn

#endif
