/*
 * The scikit-learn utilities family (part 1 — 22 functions):
 *   - Splitting & overlap: sklearn_split, sklearn_overlap
 *   - Scalers (E3SCL001): sklearn_standard_scaler_{fit,transform},
 *     sklearn_min_max_scaler_{fit,transform}, sklearn_robust_scaler_{fit,transform}
 *   - Encoders (E3ENC001): sklearn_label_encoder_{fit,transform,inverse_transform},
 *     sklearn_ordinal_encoder_{fit,transform}
 *   - Metrics & weights: sklearn_compute_class_weight, sklearn_confusion_matrix,
 *     sklearn_roc_auc_score, sklearn_log_loss, sklearn_silhouette_score,
 *     sklearn_compute_metrics, sklearn_compute_metrics_multi,
 *     sklearn_compute_classification_metrics,
 *     sklearn_compute_classification_metrics_multi
 */
#include "blob_codec.h"
#include "value_util.h"

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <limits>
#include <map>
#include <numeric>
#include <random>
#include <set>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <vector>

namespace
{

using namespace east_ds;

constexpr char SCALER_MAGIC[8] = {'E', '3', 'S', 'C', 'L', '0', '0', '1'};
constexpr char ENCODER_MAGIC[8] = {'E', '3', 'E', 'N', 'C', '0', '0', '1'};

constexpr uint8_t SCALER_STANDARD = 0;
constexpr uint8_t SCALER_MINMAX = 1;
constexpr uint8_t SCALER_ROBUST = 2;

constexpr uint8_t ENCODER_LABEL = 0;
constexpr uint8_t ENCODER_ORDINAL = 1;

struct IntMatrix {
    size_t rows = 0, cols = 0;
    std::vector<int64_t> data;
};

IntMatrix matrix_integers(EastValue *v, const char *fn)
{
    if (!v || v->kind != EAST_VAL_MATRIX || !v->data.matrix.elem_type ||
        unwrap(v->data.matrix.elem_type)->kind != EAST_TYPE_INTEGER)
        throw Error(msg(fn, "expected a Matrix<Integer>"));
    IntMatrix m;
    m.rows = v->data.matrix.rows;
    m.cols = v->data.matrix.cols;
    const int64_t *d = static_cast<const int64_t *>(v->data.matrix.data);
    m.data.assign(d, d + m.rows * m.cols);
    return m;
}

double percentile_sorted(const std::vector<double> &s, double q)
{
    const size_t n = s.size();
    if (n == 0 || std::isnan(q)) return std::numeric_limits<double>::quiet_NaN();
    if (n == 1) return s[0];
    double pos = std::clamp(q, 0.0, 100.0) / 100.0 * static_cast<double>(n - 1);
    size_t lo = static_cast<size_t>(std::floor(pos));
    size_t hi = std::min(lo + 1, n - 1);
    double frac = pos - static_cast<double>(lo);
    return s[lo] + frac * (s[hi] - s[lo]);
}

EastValue *expect_sklearn_case(EastValue *v, const char *tag, const char *fn)
{
    const char *got = case_of(v, fn);
    if (std::strcmp(got, tag) != 0)
        throw Error(msg(fn, std::string("Expected ") + tag + ", got " + got));
    return payload(v);
}

Matrix gather_rows(const Matrix &M, const std::vector<size_t> &rows)
{
    Matrix out;
    out.rows = rows.size();
    out.cols = M.cols;
    out.data.resize(out.rows * out.cols);
    for (size_t i = 0; i < rows.size(); i++) {
        if (M.cols > 0) {
            std::memcpy(out.data.data() + i * M.cols, M.data.data() + rows[i] * M.cols,
                        M.cols * sizeof(double));
        }
    }
    return out;
}

/* ---- sklearn_split & sklearn_overlap ---------------------------------- */

std::vector<int64_t> combine_stratify(const std::vector<std::vector<int64_t> > &cols)
{
    if (cols.empty()) return {};
    const size_t n = cols[0].size();
    if (n == 0) return {};
    if (cols.size() == 1) return cols[0];
    // Assign unique lexicographical IDs to each tuple across columns so
    // stratum iteration order matches mixed-radix encoding without signed overflow.
    std::map<std::vector<int64_t>, int64_t> tuple_ids;
    std::vector<int64_t> key(cols.size());
    for (size_t i = 0; i < n; i++) {
        for (size_t c = 0; c < cols.size(); c++)
            key[c] = cols[c][i];
        tuple_ids.emplace(key, 0);
    }
    int64_t next_id = 0;
    for (auto &kv : tuple_ids)
        kv.second = next_id++;
    std::vector<int64_t> out(n, 0);
    for (size_t i = 0; i < n; i++) {
        for (size_t c = 0; c < cols.size(); c++)
            key[c] = cols[c][i];
        out[i] = tuple_ids[key];
    }
    return out;
}

/* Portable 128-bit unsigned arithmetic (avoids non-standard __int128). */
struct U128 {
    uint64_t hi = 0;
    uint64_t lo = 0;
};

U128 u128_add(U128 a, U128 b)
{
    uint64_t lo = a.lo + b.lo;
    uint64_t carry = lo < a.lo ? 1ULL : 0ULL;
    return {a.hi + b.hi + carry, lo};
}

U128 u128_mul(U128 a, U128 b)
{
    uint64_t a0 = a.lo & 0xffffffffULL, a1 = a.lo >> 32;
    uint64_t b0 = b.lo & 0xffffffffULL, b1 = b.lo >> 32;
    uint64_t p00 = a0 * b0;
    uint64_t p01 = a0 * b1;
    uint64_t p10 = a1 * b0;
    uint64_t p11 = a1 * b1;
    uint64_t mid = (p00 >> 32) + (p01 & 0xffffffffULL) + (p10 & 0xffffffffULL);
    uint64_t lo = (p00 & 0xffffffffULL) | (mid << 32);
    uint64_t hi = p11 + (p01 >> 32) + (p10 >> 32) + (mid >> 32) + a.hi * b.lo + a.lo * b.hi;
    return {hi, lo};
}

/* NumPy-compatible SeedSequence + PCG64 + Fisher-Yates shuffle so
 * sklearn_split with random_state produces identical splits across east-py
 * and east-c. */
struct NumpyPCG64 {
    U128 state{0, 0};
    U128 inc{0, 0};
    bool has_uint32 = false;
    uint32_t uinteger = 0;

    static constexpr U128 kMult{2549297995355413924ULL, 4865540595714422341ULL};

    void step()
    {
        state = u128_add(u128_mul(state, kMult), inc);
    }

    explicit NumpyPCG64(uint64_t seed)
    {
        // NumPy SeedSequence(seed) with pool_size = 4
        std::vector<uint32_t> ent;
        ent.push_back(static_cast<uint32_t>(seed & 0xffffffffULL));
        uint32_t hi = static_cast<uint32_t>(seed >> 32);
        if (hi != 0) ent.push_back(hi);

        uint32_t hash_const = 0x43b0d7e5u;
        auto hashmix = [&](uint32_t v) -> uint32_t {
            v ^= hash_const;
            hash_const *= 0x931e8875u;
            v *= hash_const;
            v ^= v >> 16;
            return v;
        };
        auto mix = [](uint32_t x, uint32_t y) -> uint32_t {
            uint32_t r = 0xca01f9ddu * x - 0x4973f715u * y;
            r ^= r >> 16;
            return r;
        };

        uint32_t pool[4] = {0, 0, 0, 0};
        for (size_t i = 0; i < 4; i++)
            pool[i] = hashmix(i < ent.size() ? ent[i] : 0u);
        for (size_t i = 0; i < 4; i++) {
            for (size_t j = 0; j < 4; j++) {
                if (i != j) pool[j] = mix(pool[j], hashmix(pool[i]));
            }
        }
        for (size_t i = 4; i < ent.size(); i++) {
            for (size_t j = 0; j < 4; j++)
                pool[j] = mix(pool[j], hashmix(ent[i]));
        }

        uint32_t out32[8];
        uint32_t hc = 0x8b51f9ddu;
        for (size_t i = 0; i < 8; i++) {
            uint32_t v = pool[i % 4];
            v ^= hc;
            hc *= 0x58f38dedu;
            v *= hc;
            v ^= v >> 16;
            out32[i] = v;
        }
        auto u64_at = [&](size_t k) -> uint64_t {
            return static_cast<uint64_t>(out32[2 * k]) |
                   (static_cast<uint64_t>(out32[2 * k + 1]) << 32);
        };
        U128 init_state{u64_at(0), u64_at(1)};
        U128 init_seq{u64_at(2), u64_at(3)};

        state = {0, 0};
        inc = {(init_seq.hi << 1) | (init_seq.lo >> 63), (init_seq.lo << 1) | 1ULL};
        step();
        state = u128_add(state, init_state);
        step();
    }

    uint64_t next64()
    {
        step();
        uint64_t x = state.hi ^ state.lo;
        unsigned rot = static_cast<unsigned>(state.hi >> 58);
        return (x >> rot) | (x << ((-rot) & 63u));
    }

    uint32_t next32()
    {
        if (has_uint32) {
            has_uint32 = false;
            return uinteger;
        }
        uint64_t v = next64();
        has_uint32 = true;
        uinteger = static_cast<uint32_t>(v >> 32);
        return static_cast<uint32_t>(v & 0xffffffffULL);
    }

    uint64_t interval(uint64_t max_val)
    {
        if (max_val == 0) return 0;
        uint64_t mask = max_val;
        mask |= mask >> 1;
        mask |= mask >> 2;
        mask |= mask >> 4;
        mask |= mask >> 8;
        mask |= mask >> 16;
        mask |= mask >> 32;
        if (max_val <= 0xffffffffULL) {
            while (true) {
                uint64_t v = next32() & mask;
                if (v <= max_val) return v;
            }
        }
        while (true) {
            uint64_t v = next64() & mask;
            if (v <= max_val) return v;
        }
    }

    template <typename T> void shuffle(std::vector<T> &a)
    {
        for (size_t i = a.size(); i > 1; i--) {
            size_t j = static_cast<size_t>(interval(static_cast<uint64_t>(i - 1)));
            std::swap(a[i - 1], a[j]);
        }
    }
};

EvalResult split(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "sklearn_split";
    (void)num_args;
    Matrix X = matrix_floats(args[0], fn);
    Matrix Y = matrix_floats(args[1], fn);
    EastValue *cfg = args[2];

    if (X.rows != Y.rows) {
        throw Error(msg(fn, "X has " + std::to_string(X.rows) + " samples but Y has " +
                                std::to_string(Y.rows) + " samples"));
    }

    EastValue *sizes_arr = field(cfg, "split_sizes", fn);
    const size_t n_splits = length(sizes_arr, fn);
    if (n_splits < 2) throw Error(msg(fn, "split_sizes must have at least 2 elements"));
    std::vector<double> split_sizes(n_splits);
    double sum_sizes = 0.0;
    for (size_t i = 0; i < n_splits; i++) {
        double s = as_float(at(sizes_arr, i), fn);
        if (!std::isfinite(s) || s < 0.0 || s > 1.0)
            throw Error(msg(fn, "each split_size must be finite and in [0, 1]"));
        split_sizes[i] = s;
        sum_sizes += s;
    }
    if (!(std::abs(sum_sizes - 1.0) <= 0.01)) {
        throw Error(msg(fn, "split_sizes must sum to 1.0, got " + python_float(sum_sizes)));
    }

    bool has_seed = false;
    uint64_t seed = 0;
    if (EastValue *v = some_value(field(cfg, "random_state", fn), fn)) {
        int64_t sv = as_integer(v, fn);
        if (sv < 0) throw Error(msg(fn, "random_state must be non-negative"));
        has_seed = true;
        seed = static_cast<uint64_t>(sv);
    }
    bool shuffle = true;
    if (EastValue *v = some_value(field(cfg, "shuffle", fn), fn)) shuffle = as_boolean(v, fn);
    size_t min_overlap = n_splits;
    if (EastValue *v = some_value(field(cfg, "min_overlap", fn), fn))
        min_overlap = static_cast<size_t>(std::max<int64_t>(0, as_integer(v, fn)));

    const size_t n_samples = X.rows;
    std::vector<size_t> orig_idx(n_samples);
    std::iota(orig_idx.begin(), orig_idx.end(), 0);
    std::vector<int64_t> rejected;

    bool has_stratify = false;
    std::vector<int64_t> stratify_arr;
    if (EastValue *sv = some_value(field(cfg, "stratify", fn), fn)) {
        IntMatrix sm = matrix_integers(sv, fn);
        if (sm.rows > 0) {
            std::vector<std::vector<int64_t> > cols(sm.rows);
            for (size_t c = 0; c < sm.rows; c++) {
                if (sm.cols != n_samples) {
                    throw Error(msg(fn, "stratify column " + std::to_string(c) + " has " +
                                            std::to_string(sm.cols) + " labels but X has " +
                                            std::to_string(n_samples) + " samples"));
                }
                cols[c].assign(sm.data.begin() + static_cast<ptrdiff_t>(c * sm.cols),
                               sm.data.begin() + static_cast<ptrdiff_t>((c + 1) * sm.cols));
            }
            stratify_arr = combine_stratify(cols);
            has_stratify = true;
        }
    }

    bool has_overlap = false;
    std::vector<std::vector<int64_t> > overlap_cols;
    if (EastValue *ov = some_value(field(cfg, "overlap", fn), fn)) {
        IntMatrix om = matrix_integers(ov, fn);
        overlap_cols.resize(om.rows);
        for (size_t c = 0; c < om.rows; c++) {
            if (om.cols != n_samples) {
                throw Error(msg(fn, "overlap column " + std::to_string(c) + " has " +
                                        std::to_string(om.cols) + " labels but X has " +
                                        std::to_string(n_samples) + " samples"));
            }
            overlap_cols[c].assign(om.data.begin() + static_cast<ptrdiff_t>(c * om.cols),
                                   om.data.begin() + static_cast<ptrdiff_t>((c + 1) * om.cols));
        }
        has_overlap = true;

        std::vector<bool> keep(n_samples, true);
        for (const auto &col : overlap_cols) {
            std::unordered_map<int64_t, size_t> cnt;
            for (int64_t v : col)
                cnt[v]++;
            for (size_t i = 0; i < n_samples; i++)
                if (cnt[col[i]] < min_overlap) keep[i] = false;
        }
        std::vector<size_t> kept;
        for (size_t i = 0; i < n_samples; i++) {
            if (keep[i])
                kept.push_back(i);
            else
                rejected.push_back(static_cast<int64_t>(orig_idx[i]));
        }
        if (kept.size() < n_samples) {
            X = gather_rows(X, kept);
            Y = gather_rows(Y, kept);
            std::vector<size_t> new_orig(kept.size());
            for (size_t i = 0; i < kept.size(); i++)
                new_orig[i] = orig_idx[kept[i]];
            orig_idx = std::move(new_orig);
            if (has_stratify) {
                std::vector<int64_t> ns(kept.size());
                for (size_t i = 0; i < kept.size(); i++)
                    ns[i] = stratify_arr[kept[i]];
                stratify_arr = std::move(ns);
            }
            for (auto &col : overlap_cols) {
                std::vector<int64_t> nc(kept.size());
                for (size_t i = 0; i < kept.size(); i++)
                    nc[i] = col[kept[i]];
                col = std::move(nc);
            }
        }
    }

    bool has_multi_overlap = false;
    std::vector<std::vector<std::vector<int64_t> > > multi_cols;
    if (EastValue *mv = some_value(field(cfg, "multi_overlap", fn), fn)) {
        const size_t n_mc = length(mv, fn);
        multi_cols.resize(n_mc);
        for (size_t c = 0; c < n_mc; c++) {
            EastValue *col_arr = at(mv, c);
            const size_t col_len = length(col_arr, fn);
            if (col_len != n_samples) {
                throw Error(msg(fn, "multi_overlap column " + std::to_string(c) + " has " +
                                        std::to_string(col_len) + " samples but X has " +
                                        std::to_string(n_samples) + " samples"));
            }
            multi_cols[c].resize(orig_idx.size());
            for (size_t i = 0; i < orig_idx.size(); i++) {
                multi_cols[c][i] = vector_integers(at(col_arr, orig_idx[i]), fn);
            }
        }
        has_multi_overlap = true;

        const size_t cur_n = X.rows;
        std::vector<bool> keep(cur_n, true);
        for (const auto &col : multi_cols) {
            std::unordered_map<int64_t, size_t> cnt;
            for (const auto &sv : col) {
                std::unordered_set<int64_t> uniq(sv.begin(), sv.end());
                for (int64_t v : uniq)
                    cnt[v]++;
            }
            std::unordered_set<int64_t> rare;
            for (const auto &[v, k] : cnt)
                if (k < min_overlap) rare.insert(v);
            if (!rare.empty()) {
                for (size_t i = 0; i < cur_n; i++) {
                    if (!col[i].empty()) {
                        bool all_rare = true;
                        for (int64_t v : col[i])
                            if (!rare.count(v)) all_rare = false;
                        if (all_rare) keep[i] = false;
                    }
                }
            }
        }
        std::vector<size_t> kept;
        for (size_t i = 0; i < cur_n; i++) {
            if (keep[i])
                kept.push_back(i);
            else
                rejected.push_back(static_cast<int64_t>(orig_idx[i]));
        }
        if (kept.size() < cur_n) {
            X = gather_rows(X, kept);
            Y = gather_rows(Y, kept);
            std::vector<size_t> new_orig(kept.size());
            for (size_t i = 0; i < kept.size(); i++)
                new_orig[i] = orig_idx[kept[i]];
            orig_idx = std::move(new_orig);
            if (has_stratify) {
                std::vector<int64_t> ns(kept.size());
                for (size_t i = 0; i < kept.size(); i++)
                    ns[i] = stratify_arr[kept[i]];
                stratify_arr = std::move(ns);
            }
            if (has_overlap) {
                for (auto &col : overlap_cols) {
                    std::vector<int64_t> nc(kept.size());
                    for (size_t i = 0; i < kept.size(); i++)
                        nc[i] = col[kept[i]];
                    col = std::move(nc);
                }
            }
            for (auto &col : multi_cols) {
                std::vector<std::vector<int64_t> > nc(kept.size());
                for (size_t i = 0; i < kept.size(); i++)
                    nc[i] = std::move(col[kept[i]]);
                col = std::move(nc);
            }
        }
    }

    const size_t cur_n = X.rows;
    NumpyPCG64 rng(has_seed ? seed : static_cast<uint64_t>(std::random_device{}()));
    std::vector<std::vector<size_t> > idx_splits(n_splits);

    if (has_stratify) {
        std::map<int64_t, std::vector<size_t> > by_stratum;
        for (size_t i = 0; i < cur_n; i++)
            by_stratum[stratify_arr[i]].push_back(i);
        for (auto &[s, vec] : by_stratum) {
            if (shuffle) rng.shuffle(vec);
            const size_t ns = vec.size();
            size_t alloc = 0;
            for (size_t i = 0; i < n_splits; i++) {
                size_t count = 0;
                if (i + 1 == n_splits) {
                    count = ns - alloc;
                } else {
                    size_t raw = static_cast<size_t>(
                        std::nearbyint(static_cast<double>(ns) * split_sizes[i]));
                    count = ns >= n_splits ? std::max<size_t>(1, raw) : raw;
                    size_t reserve = n_splits - i - 1;
                    if (alloc + reserve >= ns) {
                        count = 0;
                    } else {
                        count = std::min(count, ns - alloc - reserve);
                    }
                }
                for (size_t k = 0; k < count; k++)
                    idx_splits[i].push_back(vec[alloc + k]);
                alloc += count;
            }
        }
    } else {
        std::vector<size_t> all(cur_n);
        std::iota(all.begin(), all.end(), 0);
        if (shuffle) rng.shuffle(all);
        size_t alloc = 0;
        for (size_t i = 0; i < n_splits; i++) {
            size_t count = (i + 1 == n_splits) ? (cur_n - alloc)
                                               : static_cast<size_t>(std::nearbyint(
                                                     static_cast<double>(cur_n) * split_sizes[i]));
            count = std::min(count, cur_n - alloc);
            idx_splits[i].assign(all.begin() + static_cast<ptrdiff_t>(alloc),
                                 all.begin() + static_cast<ptrdiff_t>(alloc + count));
            alloc += count;
        }
    }

    // Iterative post-split validation for overlap & multi_overlap
    if (has_overlap || has_multi_overlap) {
        for (int iter = 0; iter < 100; iter++) {
            size_t rejected_iter = 0;
            if (has_overlap) {
                for (size_t c = 0; c < overlap_cols.size(); c++) {
                    std::unordered_set<int64_t> common;
                    bool first = true;
                    for (size_t s = 0; s < n_splits; s++) {
                        if (idx_splits[s].empty()) continue;
                        std::unordered_set<int64_t> sv;
                        for (size_t idx : idx_splits[s])
                            sv.insert(overlap_cols[c][idx]);
                        if (first) {
                            common = std::move(sv);
                            first = false;
                        } else {
                            for (auto it = common.begin(); it != common.end();) {
                                if (!sv.count(*it))
                                    it = common.erase(it);
                                else
                                    ++it;
                            }
                        }
                    }
                    for (size_t s = 0; s < n_splits; s++) {
                        std::vector<size_t> kept;
                        for (size_t idx : idx_splits[s]) {
                            if (common.count(overlap_cols[c][idx])) {
                                kept.push_back(idx);
                            } else {
                                rejected.push_back(static_cast<int64_t>(orig_idx[idx]));
                                rejected_iter++;
                            }
                        }
                        idx_splits[s] = std::move(kept);
                    }
                }
            }
            if (has_multi_overlap) {
                for (size_t c = 0; c < multi_cols.size(); c++) {
                    std::unordered_set<int64_t> common;
                    bool all_nonempty = true;
                    bool first = true;
                    for (size_t s = 0; s < n_splits; s++) {
                        std::unordered_set<int64_t> sv;
                        for (size_t idx : idx_splits[s])
                            for (int64_t v : multi_cols[c][idx])
                                sv.insert(v);
                        if (sv.empty()) {
                            all_nonempty = false;
                            break;
                        }
                        if (first) {
                            common = std::move(sv);
                            first = false;
                        } else {
                            for (auto it = common.begin(); it != common.end();) {
                                if (!sv.count(*it))
                                    it = common.erase(it);
                                else
                                    ++it;
                            }
                        }
                    }
                    if (!all_nonempty) common.clear();
                    for (size_t s = 0; s < n_splits; s++) {
                        std::vector<size_t> kept;
                        for (size_t idx : idx_splits[s]) {
                            bool ok = true;
                            for (int64_t v : multi_cols[c][idx])
                                if (!common.count(v)) ok = false;
                            if (ok) {
                                kept.push_back(idx);
                            } else {
                                rejected.push_back(static_cast<int64_t>(orig_idx[idx]));
                                rejected_iter++;
                            }
                        }
                        idx_splits[s] = std::move(kept);
                    }
                }
            }
            if (rejected_iter == 0) break;
        }
    }

    std::sort(rejected.begin(), rejected.end());
    rejected.erase(std::unique(rejected.begin(), rejected.end()), rejected.end());

    EastType *x_splits_t = field_type(output_type, "X_splits", fn);
    EastType *y_splits_t = field_type(output_type, "Y_splits", fn);
    EastType *rej_t = field_type(output_type, "rejected_indices", fn);

    ValuePtr x_arr(array(x_splits_t, fn, n_splits));
    ValuePtr y_arr(array(y_splits_t, fn, n_splits));
    for (size_t s = 0; s < n_splits; s++) {
        Matrix xs = gather_rows(X, idx_splits[s]);
        Matrix ys = gather_rows(Y, idx_splits[s]);
        push(x_arr.get(), float_matrix(xs.rows, xs.cols, xs.data));
        push(y_arr.get(), float_matrix(ys.rows, ys.cols, ys.data));
    }

    StructBuilder sb(output_type, fn);
    sb.set("X_splits", x_arr.release());
    sb.set("Y_splits", y_arr.release());
    sb.set("rejected_indices", integer_array(rej_t, rejected, fn));
    return eval_ok(sb.build());
}

EvalResult overlap(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "sklearn_overlap";
    (void)num_args;
    Matrix X_ref = matrix_floats(args[0], fn);
    EastValue *X_targets = args[1];
    EastValue *Y_targets = args[2];
    std::vector<int64_t> cat_indices = vector_integers(field(args[3], "cat_indices", fn), fn);

    std::vector<std::set<int64_t> > known(cat_indices.size());
    for (size_t k = 0; k < cat_indices.size(); k++) {
        if (cat_indices[k] < 0 || static_cast<size_t>(cat_indices[k]) >= X_ref.cols)
            throw Error(msg(fn, "cat_indices out of bounds"));
        size_t ci = static_cast<size_t>(cat_indices[k]);
        for (size_t r = 0; r < X_ref.rows; r++)
            known[k].insert(static_cast<int64_t>(X_ref.data[r * X_ref.cols + ci]));
    }

    const size_t n_targets = length(X_targets, fn);
    if (length(Y_targets, fn) != n_targets) {
        throw Error(msg(fn, "X_targets and Y_targets must have the same length"));
    }
    EastType *xf_t = field_type(output_type, "X_filtered", fn);
    EastType *yf_t = field_type(output_type, "Y_filtered", fn);
    EastType *kc_t = field_type(output_type, "known_categories", fn);

    ValuePtr xf_arr(array(xf_t, fn, n_targets));
    ValuePtr yf_arr(array(yf_t, fn, n_targets));
    std::vector<int64_t> rej_counts(n_targets, 0);

    for (size_t t = 0; t < n_targets; t++) {
        Matrix Xt = matrix_floats(at(X_targets, t), fn);
        Matrix Yt = matrix_floats(at(Y_targets, t), fn);
        if (Xt.rows != Yt.rows) {
            throw Error(msg(fn, "target " + std::to_string(t) + " X and Y row count mismatch"));
        }
        for (size_t k = 0; k < cat_indices.size(); k++) {
            if (static_cast<size_t>(cat_indices[k]) >= Xt.cols)
                throw Error(msg(fn, "cat_indices out of bounds for target " + std::to_string(t)));
        }
        std::vector<size_t> kept;
        for (size_t r = 0; r < Xt.rows; r++) {
            bool ok = true;
            for (size_t k = 0; k < cat_indices.size(); k++) {
                int64_t val = static_cast<int64_t>(
                    Xt.data[r * Xt.cols + static_cast<size_t>(cat_indices[k])]);
                if (!known[k].count(val)) {
                    ok = false;
                    break;
                }
            }
            if (ok)
                kept.push_back(r);
            else
                rej_counts[t]++;
        }
        Matrix xf = gather_rows(Xt, kept);
        Matrix yf = gather_rows(Yt, kept);
        push(xf_arr.get(), float_matrix(xf.rows, xf.cols, xf.data));
        push(yf_arr.get(), float_matrix(yf.rows, yf.cols, yf.data));
    }

    ValuePtr kc_arr(array(kc_t, fn, cat_indices.size()));
    for (size_t k = 0; k < cat_indices.size(); k++) {
        std::vector<int64_t> cats(known[k].begin(), known[k].end());
        push(kc_arr.get(), integer_vector(cats));
    }

    StructBuilder sb(output_type, fn);
    sb.set("X_filtered", xf_arr.release());
    sb.set("Y_filtered", yf_arr.release());
    sb.set("rejected_counts", integer_vector(rej_counts));
    sb.set("known_categories", kc_arr.release());
    return eval_ok(sb.build());
}

/* ---- Scalers (E3SCL001) ----------------------------------------------- */

EastValue *pack_scaler_blob(uint8_t kind, const std::vector<double> &offset,
                            const std::vector<double> &scale)
{
    BlobWriter w(SCALER_MAGIC);
    w.u8(kind);
    w.f64_vec(offset);
    w.f64_vec(scale);
    return w.to_blob();
}

EvalResult scaler_transform_impl(EastValue *model_blob, EastValue *X_val, const char *tag,
                                 uint8_t expected_kind, const char *fn)
{
    EastValue *p = expect_sklearn_case(model_blob, tag, fn);
    std::string_view raw = blob_bytes(field(p, "onnx", fn), fn);
    BlobReader r(raw, SCALER_MAGIC, fn);
    uint8_t kind = r.u8();
    std::vector<double> offset = r.f64_vec();
    std::vector<double> scale = r.f64_vec();
    r.finish();
    if (kind != expected_kind) throw Error(msg(fn, "scaler blob kind mismatch"));
    if (scale.size() != offset.size())
        throw Error(msg(fn, "corrupted scaler blob: scale/offset length mismatch"));

    Matrix X = matrix_floats(X_val, fn);
    if (X.cols != offset.size())
        throw Error(msg(fn, "X has " + std::to_string(X.cols) + " features, expected " +
                                std::to_string(offset.size())));
    std::vector<double> out(X.rows * X.cols);
    for (size_t i = 0; i < X.rows; i++) {
        for (size_t j = 0; j < X.cols; j++) {
            out[i * X.cols + j] = (X.data[i * X.cols + j] - offset[j]) / scale[j];
        }
    }
    return eval_ok(float_matrix(X.rows, X.cols, out));
}

EvalResult standard_scaler_fit(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "sklearn_standard_scaler_fit";
    (void)num_args;
    Matrix X = matrix_floats(args[0], fn);
    if (X.rows == 0) throw Error(msg(fn, "cannot fit on empty matrix"));
    std::vector<double> mean(X.cols, 0.0), scale(X.cols, 1.0);
    for (size_t j = 0; j < X.cols; j++) {
        double s = 0.0;
        for (size_t i = 0; i < X.rows; i++)
            s += X.data[i * X.cols + j];
        mean[j] = s / static_cast<double>(X.rows);
        double v = 0.0;
        for (size_t i = 0; i < X.rows; i++) {
            double d = X.data[i * X.cols + j] - mean[j];
            v += d * d;
        }
        double sd = std::sqrt(v / static_cast<double>(X.rows));
        scale[j] = sd == 0.0 ? 1.0 : sd;
    }
    EastType *pt = case_type(output_type, "standard_scaler", fn);
    StructBuilder sb(pt, fn);
    sb.set("onnx", pack_scaler_blob(SCALER_STANDARD, mean, scale));
    sb.set("n_features", east_integer(static_cast<int64_t>(X.cols)));
    return eval_ok(variant(output_type, "standard_scaler", sb.build()));
}

EvalResult standard_scaler_transform(EastValue **args, size_t num_args, EastType *output_type)
{
    (void)num_args;
    (void)output_type;
    return scaler_transform_impl(args[0], args[1], "standard_scaler", SCALER_STANDARD,
                                 "sklearn_standard_scaler_transform");
}

EvalResult min_max_scaler_fit(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "sklearn_min_max_scaler_fit";
    (void)num_args;
    Matrix X = matrix_floats(args[0], fn);
    if (X.rows == 0) throw Error(msg(fn, "cannot fit on empty matrix"));
    std::vector<double> mn(X.cols), range(X.cols);
    for (size_t j = 0; j < X.cols; j++) {
        double lo = X.data[j], hi = X.data[j];
        for (size_t i = 1; i < X.rows; i++) {
            double v = X.data[i * X.cols + j];
            if (v < lo) lo = v;
            if (v > hi) hi = v;
        }
        mn[j] = lo;
        double r = hi - lo;
        range[j] = r == 0.0 ? 1.0 : r;
    }
    EastType *pt = case_type(output_type, "min_max_scaler", fn);
    StructBuilder sb(pt, fn);
    sb.set("onnx", pack_scaler_blob(SCALER_MINMAX, mn, range));
    sb.set("n_features", east_integer(static_cast<int64_t>(X.cols)));
    return eval_ok(variant(output_type, "min_max_scaler", sb.build()));
}

EvalResult min_max_scaler_transform(EastValue **args, size_t num_args, EastType *output_type)
{
    (void)num_args;
    (void)output_type;
    return scaler_transform_impl(args[0], args[1], "min_max_scaler", SCALER_MINMAX,
                                 "sklearn_min_max_scaler_transform");
}

EvalResult robust_scaler_fit(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "sklearn_robust_scaler_fit";
    (void)num_args;
    Matrix X = matrix_floats(args[0], fn);
    if (X.rows == 0) throw Error(msg(fn, "cannot fit on empty matrix"));
    std::vector<double> center(X.cols), scale(X.cols);
    std::vector<double> col(X.rows);
    for (size_t j = 0; j < X.cols; j++) {
        for (size_t i = 0; i < X.rows; i++)
            col[i] = X.data[i * X.cols + j];
        std::sort(col.begin(), col.end(), nan_safe_less);
        center[j] = percentile_sorted(col, 50.0);
        double iqr = percentile_sorted(col, 75.0) - percentile_sorted(col, 25.0);
        scale[j] = iqr == 0.0 ? 1.0 : iqr;
    }
    EastType *pt = case_type(output_type, "robust_scaler", fn);
    StructBuilder sb(pt, fn);
    sb.set("onnx", pack_scaler_blob(SCALER_ROBUST, center, scale));
    sb.set("n_features", east_integer(static_cast<int64_t>(X.cols)));
    return eval_ok(variant(output_type, "robust_scaler", sb.build()));
}

EvalResult robust_scaler_transform(EastValue **args, size_t num_args, EastType *output_type)
{
    (void)num_args;
    (void)output_type;
    return scaler_transform_impl(args[0], args[1], "robust_scaler", SCALER_ROBUST,
                                 "sklearn_robust_scaler_transform");
}

/* ---- Encoders (E3ENC001) ---------------------------------------------- */

EvalResult label_encoder_fit(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "sklearn_label_encoder_fit";
    (void)num_args;
    std::vector<int64_t> y = vector_integers(args[0], fn);
    std::set<int64_t> uniq(y.begin(), y.end());
    std::vector<int64_t> classes(uniq.begin(), uniq.end());

    BlobWriter w(ENCODER_MAGIC);
    w.u8(ENCODER_LABEL);
    w.i64_vec(classes);

    EastType *pt = case_type(output_type, "label_encoder", fn);
    StructBuilder sb(pt, fn);
    sb.set("data", w.to_blob());
    sb.set("n_classes", east_integer(static_cast<int64_t>(classes.size())));
    return eval_ok(variant(output_type, "label_encoder", sb.build()));
}

std::vector<int64_t> read_label_classes(EastValue *blob_val, const char *fn)
{
    EastValue *p = expect_sklearn_case(blob_val, "label_encoder", fn);
    BlobReader r(blob_bytes(field(p, "data", fn), fn), ENCODER_MAGIC, fn);
    if (r.u8() != ENCODER_LABEL) throw Error(msg(fn, "expected label_encoder blob"));
    std::vector<int64_t> classes = r.i64_vec();
    r.finish();
    return classes;
}

EvalResult label_encoder_transform(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "sklearn_label_encoder_transform";
    (void)num_args;
    (void)output_type;
    std::vector<int64_t> classes = read_label_classes(args[0], fn);
    std::vector<int64_t> y = vector_integers(args[1], fn);
    std::vector<int64_t> out(y.size());
    for (size_t i = 0; i < y.size(); i++) {
        auto it = std::lower_bound(classes.begin(), classes.end(), y[i]);
        if (it == classes.end() || *it != y[i])
            throw Error(msg(fn, "Transform failed - unseen label " + std::to_string(y[i])));
        out[i] = static_cast<int64_t>(it - classes.begin());
    }
    return eval_ok(integer_vector(out));
}

EvalResult label_encoder_inverse_transform(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "sklearn_label_encoder_inverse_transform";
    (void)num_args;
    (void)output_type;
    std::vector<int64_t> classes = read_label_classes(args[0], fn);
    std::vector<int64_t> y = vector_integers(args[1], fn);
    std::vector<int64_t> out(y.size());
    for (size_t i = 0; i < y.size(); i++) {
        if (y[i] < 0 || static_cast<size_t>(y[i]) >= classes.size())
            throw Error(msg(fn, "Inverse transform failed - out-of-range index"));
        out[i] = classes[static_cast<size_t>(y[i])];
    }
    return eval_ok(integer_vector(out));
}

EvalResult ordinal_encoder_fit(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "sklearn_ordinal_encoder_fit";
    (void)num_args;
    Matrix X = matrix_floats(args[0], fn);

    BlobWriter w(ENCODER_MAGIC);
    w.u8(ENCODER_ORDINAL);
    w.u64(static_cast<uint64_t>(X.cols));
    for (size_t j = 0; j < X.cols; j++) {
        std::vector<double> vals(X.rows);
        for (size_t i = 0; i < X.rows; i++)
            vals[i] = X.data[i * X.cols + j];
        std::sort(vals.begin(), vals.end(), nan_safe_less);
        vals.erase(std::unique(vals.begin(), vals.end()), vals.end());
        w.f64_vec(vals);
    }

    EastType *pt = case_type(output_type, "ordinal_encoder", fn);
    StructBuilder sb(pt, fn);
    sb.set("data", w.to_blob());
    sb.set("n_features", east_integer(static_cast<int64_t>(X.cols)));
    return eval_ok(variant(output_type, "ordinal_encoder", sb.build()));
}

EvalResult ordinal_encoder_transform(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "sklearn_ordinal_encoder_transform";
    (void)num_args;
    (void)output_type;
    EastValue *p = expect_sklearn_case(args[0], "ordinal_encoder", fn);
    BlobReader r(blob_bytes(field(p, "data", fn), fn), ENCODER_MAGIC, fn);
    if (r.u8() != ENCODER_ORDINAL) throw Error(msg(fn, "expected ordinal_encoder blob"));
    size_t n_feat = r.checked_count(r.u64(), sizeof(uint64_t));
    std::vector<std::vector<double> > cats(n_feat);
    for (size_t j = 0; j < n_feat; j++)
        cats[j] = r.f64_vec();
    r.finish();

    Matrix X = matrix_floats(args[1], fn);
    if (X.cols != n_feat) throw Error(msg(fn, "Transform failed - feature count mismatch"));

    std::vector<double> out(X.rows * X.cols);
    for (size_t j = 0; j < n_feat; j++) {
        const auto &cj = cats[j];
        for (size_t i = 0; i < X.rows; i++) {
            double v = X.data[i * X.cols + j];
            auto it = std::lower_bound(cj.begin(), cj.end(), v);
            if (it == cj.end() || *it != v)
                throw Error(
                    msg(fn, "Transform failed - unknown category in column " + std::to_string(j)));
            out[i * X.cols + j] = static_cast<double>(it - cj.begin());
        }
    }
    return eval_ok(float_matrix(X.rows, X.cols, out));
}

/* ---- Class weights, confusion matrix, ROC-AUC, log-loss, silhouette --- */

EvalResult compute_class_weight(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "sklearn_compute_class_weight";
    (void)num_args;
    (void)output_type;
    const char *mode = case_of(args[0], fn);
    if (std::strcmp(mode, "balanced") != 0)
        throw Error(msg(fn, std::string("Unknown mode type: ") + mode));
    std::vector<int64_t> y = vector_integers(args[1], fn);
    std::map<int64_t, size_t> counts;
    for (int64_t v : y)
        counts[v]++;
    std::vector<double> w;
    w.reserve(counts.size());
    double num = static_cast<double>(y.size());
    double n_cls = static_cast<double>(counts.size());
    for (const auto &[cls, cnt] : counts)
        w.push_back(num / (n_cls * static_cast<double>(cnt)));
    return eval_ok(float_vector(w));
}

EvalResult confusion_matrix(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "sklearn_confusion_matrix";
    (void)num_args;
    std::vector<int64_t> yt = vector_integers(args[0], fn);
    std::vector<int64_t> yp = vector_integers(args[1], fn);
    if (yt.size() != yp.size()) {
        throw Error(msg(fn, "y_true has " + std::to_string(yt.size()) + " samples but y_pred has " +
                                std::to_string(yp.size()) + " samples"));
    }
    std::set<int64_t> uniq(yt.begin(), yt.end());
    uniq.insert(yp.begin(), yp.end());
    std::vector<int64_t> classes(uniq.begin(), uniq.end());
    std::map<int64_t, size_t> idx;
    for (size_t i = 0; i < classes.size(); i++)
        idx[classes[i]] = i;

    const size_t c = classes.size();
    std::vector<double> mat(c * c, 0.0);
    for (size_t i = 0; i < yt.size(); i++)
        mat[idx[yt[i]] * c + idx[yp[i]]] += 1.0;

    StructBuilder sb(output_type, fn);
    sb.set("matrix", float_matrix(c, c, mat));
    sb.set("classes", integer_vector(classes));
    return eval_ok(sb.build());
}

double binary_roc_auc(const std::vector<uint8_t> &y_bin, const std::vector<double> &scores)
{
    const size_t n = y_bin.size();
    std::vector<size_t> ord(n);
    std::iota(ord.begin(), ord.end(), 0);
    std::sort(ord.begin(), ord.end(),
              [&](size_t a, size_t b) { return nan_safe_less(scores[b], scores[a]); });
    double n_pos = 0.0, n_neg = 0.0;
    for (uint8_t b : y_bin)
        (b ? n_pos : n_neg) += 1.0;
    if (n_pos == 0.0 || n_neg == 0.0) throw Error("Only one class present in y_true");

    double tp = 0.0, fp = 0.0;
    double prev_tp = 0.0, prev_fp = 0.0;
    double area = 0.0;
    size_t i = 0;
    while (i < n) {
        size_t j = i + 1;
        while (j < n && scores[ord[j]] == scores[ord[i]])
            j++;
        for (size_t k = i; k < j; k++) {
            if (y_bin[ord[k]])
                tp += 1.0;
            else
                fp += 1.0;
        }
        area += (fp - prev_fp) * 0.5 * (tp + prev_tp);
        prev_tp = tp;
        prev_fp = fp;
        i = j;
    }
    return area / (n_pos * n_neg);
}

EvalResult roc_auc_score(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "sklearn_roc_auc_score";
    (void)num_args;
    (void)output_type;
    std::vector<int64_t> yt = vector_integers(args[0], fn);
    Matrix yp = matrix_floats(args[1], fn);
    EastValue *cfg = args[2];
    if (yt.size() != yp.rows) {
        throw Error(msg(fn, "y_true has " + std::to_string(yt.size()) +
                                " samples but y_proba has " + std::to_string(yp.rows) +
                                " samples"));
    }
    std::string multi_class = "ovr";
    if (EastValue *v = some_value(field(cfg, "multi_class", fn), fn)) multi_class = case_of(v, fn);
    std::string average = "macro";
    if (EastValue *v = some_value(field(cfg, "average", fn), fn)) average = case_of(v, fn);

    std::set<int64_t> uniq(yt.begin(), yt.end());
    std::vector<int64_t> classes(uniq.begin(), uniq.end());
    const size_t C = classes.size();
    if (C < 2) throw Error(msg(fn, "Computing score failed - fewer than 2 classes"));

    if (C == 2) {
        if (yp.cols < 2) throw Error(msg(fn, "y_proba must have 2 columns for binary ROC-AUC"));
        std::vector<uint8_t> y_bin(yt.size());
        std::vector<double> sc(yt.size());
        for (size_t i = 0; i < yt.size(); i++) {
            y_bin[i] = yt[i] == classes[1] ? 1 : 0;
            sc[i] = yp.data[i * yp.cols + 1];
        }
        return eval_ok(east_float(binary_roc_auc(y_bin, sc)));
    }

    if (yp.cols != C) throw Error(msg(fn, "y_proba column count must match number of classes"));
    if (multi_class == "ovo") {
        if (average == "micro")
            throw Error(msg(fn, "average='micro' is not supported for multi_class='ovo'"));
        double sum = 0.0, wsum = 0.0;
        for (size_t a = 0; a < C; a++) {
            for (size_t b = a + 1; b < C; b++) {
                std::vector<uint8_t> ya, yb;
                std::vector<double> sa, sb_v;
                for (size_t i = 0; i < yt.size(); i++) {
                    if (yt[i] == classes[a] || yt[i] == classes[b]) {
                        ya.push_back(yt[i] == classes[a] ? 1 : 0);
                        yb.push_back(yt[i] == classes[b] ? 1 : 0);
                        sa.push_back(yp.data[i * C + a]);
                        sb_v.push_back(yp.data[i * C + b]);
                    }
                }
                double pair_auc = 0.5 * (binary_roc_auc(ya, sa) + binary_roc_auc(yb, sb_v));
                double w = average == "weighted" ? static_cast<double>(ya.size()) : 1.0;
                sum += w * pair_auc;
                wsum += w;
            }
        }
        return eval_ok(east_float(sum / wsum));
    }

    // OVR
    if (average == "micro") {
        std::vector<uint8_t> y_flat(yt.size() * C, 0);
        std::vector<double> s_flat(yt.size() * C);
        for (size_t i = 0; i < yt.size(); i++) {
            for (size_t c = 0; c < C; c++) {
                y_flat[i * C + c] = yt[i] == classes[c] ? 1 : 0;
                s_flat[i * C + c] = yp.data[i * C + c];
            }
        }
        return eval_ok(east_float(binary_roc_auc(y_flat, s_flat)));
    }
    double sum = 0.0, wsum = 0.0;
    for (size_t c = 0; c < C; c++) {
        std::vector<uint8_t> y_bin(yt.size());
        std::vector<double> sc(yt.size());
        size_t cnt = 0;
        for (size_t i = 0; i < yt.size(); i++) {
            bool pos = yt[i] == classes[c];
            y_bin[i] = pos ? 1 : 0;
            if (pos) cnt++;
            sc[i] = yp.data[i * C + c];
        }
        double w = average == "weighted" ? static_cast<double>(cnt) : 1.0;
        sum += w * binary_roc_auc(y_bin, sc);
        wsum += w;
    }
    return eval_ok(east_float(sum / wsum));
}

EvalResult log_loss(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "sklearn_log_loss";
    (void)num_args;
    (void)output_type;
    std::vector<int64_t> yt = vector_integers(args[0], fn);
    Matrix yp = matrix_floats(args[1], fn);
    if (yt.size() != yp.rows) {
        throw Error(msg(fn, "y_true has " + std::to_string(yt.size()) +
                                " samples but y_proba has " + std::to_string(yp.rows) +
                                " samples"));
    }
    if (yt.empty() || yp.cols == 0) throw Error(msg(fn, "empty inputs"));

    std::set<int64_t> uniq(yt.begin(), yt.end());
    std::vector<int64_t> classes(uniq.begin(), uniq.end());
    std::map<int64_t, size_t> col_of;
    if (classes.size() == yp.cols) {
        for (size_t c = 0; c < classes.size(); c++)
            col_of[classes[c]] = c;
    } else {
        for (int64_t c : classes) {
            if (c < 0 || static_cast<size_t>(c) >= yp.cols)
                throw Error(msg(fn, "class label out of bounds for y_proba columns"));
            col_of[c] = static_cast<size_t>(c);
        }
    }

    const double eps = std::numeric_limits<double>::epsilon();
    double total = 0.0;
    for (size_t i = 0; i < yt.size(); i++) {
        double row_sum = 0.0;
        for (size_t c = 0; c < yp.cols; c++)
            row_sum += yp.data[i * yp.cols + c];
        double p = yp.data[i * yp.cols + col_of[yt[i]]];
        if (row_sum > 0.0) p /= row_sum;
        p = std::clamp(p, eps, 1.0 - eps);
        total -= std::log(p);
    }
    return eval_ok(east_float(total / static_cast<double>(yt.size())));
}

EvalResult silhouette_score(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "sklearn_silhouette_score";
    (void)num_args;
    (void)output_type;
    Matrix X = matrix_floats(args[0], fn);
    std::vector<int64_t> labels = vector_integers(args[1], fn);
    if (X.rows != labels.size()) {
        throw Error(msg(fn, "X has " + std::to_string(X.rows) + " samples but labels has " +
                                std::to_string(labels.size()) + " samples"));
    }
    const size_t n = X.rows;
    std::map<int64_t, std::vector<size_t> > clusters;
    for (size_t i = 0; i < n; i++)
        clusters[labels[i]].push_back(i);
    if (clusters.size() < 2 || clusters.size() >= n) {
        throw Error(msg(fn, "Computing score failed - number of labels must be in [2, n-1]"));
    }

    auto dist = [&](size_t i, size_t j) {
        double s = 0.0;
        for (size_t d = 0; d < X.cols; d++) {
            double df = X.data[i * X.cols + d] - X.data[j * X.cols + d];
            s += df * df;
        }
        return std::sqrt(s);
    };

    double sum_s = 0.0;
    for (size_t i = 0; i < n; i++) {
        const auto &own = clusters[labels[i]];
        if (own.size() <= 1) continue;
        double a = 0.0;
        for (size_t j : own)
            if (j != i) a += dist(i, j);
        a /= static_cast<double>(own.size() - 1);

        double b = std::numeric_limits<double>::infinity();
        for (const auto &[cid, members] : clusters) {
            if (cid == labels[i]) continue;
            double dsum = 0.0;
            for (size_t j : members)
                dsum += dist(i, j);
            double mean_d = dsum / static_cast<double>(members.size());
            if (mean_d < b) b = mean_d;
        }
        double denom = std::max(a, b);
        sum_s += denom > 0.0 ? (b - a) / denom : 0.0;
    }
    return eval_ok(east_float(sum_s / static_cast<double>(n)));
}

/* ---- Regression & Classification Metrics ------------------------------ */

double reg_metric_value(const std::string &name, const std::vector<double> &yt,
                        const std::vector<double> &yp, double param, const char *fn)
{
    const size_t n = yt.size();
    if (n == 0) throw Error(msg(fn, "empty arrays"));

    if (name == "mse" || name == "rmse") {
        double s = 0.0;
        for (size_t i = 0; i < n; i++) {
            double d = yt[i] - yp[i];
            s += d * d;
        }
        double mse = s / static_cast<double>(n);
        return name == "rmse" ? std::sqrt(mse) : mse;
    }
    if (name == "mae") {
        double s = 0.0;
        for (size_t i = 0; i < n; i++)
            s += std::abs(yt[i] - yp[i]);
        return s / static_cast<double>(n);
    }
    if (name == "r2") {
        if (n < 2) return std::numeric_limits<double>::quiet_NaN();
        double mean = std::accumulate(yt.begin(), yt.end(), 0.0) / static_cast<double>(n);
        double ss_res = 0.0, ss_tot = 0.0;
        for (size_t i = 0; i < n; i++) {
            double r = yt[i] - yp[i];
            double t = yt[i] - mean;
            ss_res += r * r;
            ss_tot += t * t;
        }
        if (ss_tot == 0.0) return ss_res == 0.0 ? 1.0 : 0.0;
        return 1.0 - ss_res / ss_tot;
    }
    if (name == "mape") {
        double s = 0.0;
        size_t cnt = 0;
        for (size_t i = 0; i < n; i++) {
            if (yt[i] != 0.0) {
                s += std::abs((yt[i] - yp[i]) / yt[i]);
                cnt++;
            }
        }
        return cnt > 0 ? (s / static_cast<double>(cnt)) * 100.0 : 0.0;
    }
    if (name == "explained_variance") {
        double mean_y = std::accumulate(yt.begin(), yt.end(), 0.0) / static_cast<double>(n);
        double mean_e = 0.0;
        for (size_t i = 0; i < n; i++)
            mean_e += (yt[i] - yp[i]);
        mean_e /= static_cast<double>(n);
        double var_y = 0.0, var_e = 0.0;
        for (size_t i = 0; i < n; i++) {
            double dy = yt[i] - mean_y;
            double de = (yt[i] - yp[i]) - mean_e;
            var_y += dy * dy;
            var_e += de * de;
        }
        if (var_y == 0.0) return var_e == 0.0 ? 1.0 : 0.0;
        return 1.0 - var_e / var_y;
    }
    if (name == "max_error") {
        double mx = 0.0;
        for (size_t i = 0; i < n; i++)
            mx = std::max(mx, std::abs(yt[i] - yp[i]));
        return mx;
    }
    if (name == "median_ae") {
        std::vector<double> ae(n);
        for (size_t i = 0; i < n; i++)
            ae[i] = std::abs(yt[i] - yp[i]);
        std::sort(ae.begin(), ae.end(), nan_safe_less);
        return percentile_sorted(ae, 50.0);
    }
    if (name == "mean_error") {
        double s = 0.0;
        for (size_t i = 0; i < n; i++)
            s += (yp[i] - yt[i]);
        return s / static_cast<double>(n);
    }
    if (name == "pinball_loss") {
        double alpha = param;
        double s = 0.0;
        for (size_t i = 0; i < n; i++) {
            double diff = yt[i] - yp[i];
            s += diff >= 0.0 ? alpha * diff : (alpha - 1.0) * diff;
        }
        return s / static_cast<double>(n);
    }
    if (name == "huber") {
        double delta = param;
        double s = 0.0;
        for (size_t i = 0; i < n; i++) {
            double a = std::abs(yp[i] - yt[i]);
            double q = std::min(a, delta);
            s += 0.5 * q * q + delta * (a - q);
        }
        return s / static_cast<double>(n);
    }
    if (name == "mean_tweedie_deviance") {
        double p = param;
        if (p > 0.0 && p < 1.0)
            throw Error(msg(fn, "Tweedie deviance is only defined for power <= 0 or power >= 1"));
        double s = 0.0;
        if (p == 0.0) {
            for (size_t i = 0; i < n; i++) {
                double d = yt[i] - yp[i];
                s += d * d;
            }
            return s / static_cast<double>(n);
        }
        for (size_t i = 0; i < n; i++) {
            if (p == 1.0) {
                if (yt[i] < 0.0 || yp[i] <= 0.0)
                    throw Error(msg(fn, "Mean Tweedie deviance with power=1 requires y_true >= 0 "
                                        "and y_pred > 0"));
                double term = yt[i] > 0.0 ? yt[i] * std::log(yt[i] / yp[i]) : 0.0;
                s += 2.0 * (term + yp[i] - yt[i]);
            } else if (p == 2.0) {
                if (yt[i] <= 0.0 || yp[i] <= 0.0)
                    throw Error(msg(fn, "Mean Tweedie deviance with power=2 requires strictly "
                                        "positive y_true and y_pred"));
                s += 2.0 * (std::log(yp[i] / yt[i]) + yt[i] / yp[i] - 1.0);
            } else {
                if (p < 0.0) {
                    if (yp[i] <= 0.0)
                        throw Error(msg(fn, "Mean Tweedie deviance requires y_pred > 0"));
                } else if (p < 2.0) {
                    if (yt[i] < 0.0 || yp[i] <= 0.0)
                        throw Error(
                            msg(fn, "Mean Tweedie deviance requires y_true >= 0 and y_pred > 0"));
                } else {
                    if (yt[i] <= 0.0 || yp[i] <= 0.0)
                        throw Error(msg(fn, "Mean Tweedie deviance requires strictly positive "
                                            "y_true and y_pred"));
                }
                double t1 = yt[i] > 0.0 ? std::pow(yt[i], 2.0 - p) / ((1.0 - p) * (2.0 - p)) : 0.0;
                double t2 = yt[i] * std::pow(yp[i], 1.0 - p) / (1.0 - p);
                double t3 = std::pow(yp[i], 2.0 - p) / (2.0 - p);
                s += 2.0 * (t1 - t2 + t3);
            }
        }
        return s / static_cast<double>(n);
    }
    throw Error(msg(fn, "Unknown regression metric: " + name));
}

double metric_param(EastValue *mv)
{
    EastValue *p = payload(mv);
    if (p && p->kind == EAST_VAL_FLOAT) return p->data.float64;
    if (p && p->kind == EAST_VAL_INTEGER) return static_cast<double>(p->data.integer);
    std::string tag = mv->kind == EAST_VAL_VARIANT ? east_variant_case_name(mv) : "";
    if (tag == "pinball_loss") return 0.5;
    if (tag == "huber") return 1.0;
    return 0.0;
}

EvalResult compute_metrics(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "sklearn_compute_metrics";
    (void)num_args;
    std::vector<double> yt = vector_floats(args[0], fn);
    std::vector<double> yp = vector_floats(args[1], fn);
    if (yt.size() != yp.size()) {
        throw Error(msg(fn, "y_true has " + std::to_string(yt.size()) + " samples but y_pred has " +
                                std::to_string(yp.size()) + " samples"));
    }
    const size_t nm = length(args[2], fn);
    EastType *elem_t = element_type(output_type, fn);
    ValuePtr out(array(output_type, fn, nm));
    for (size_t i = 0; i < nm; i++) {
        EastValue *mv = at(args[2], i);
        std::string name = case_of(mv, fn);
        double val = reg_metric_value(name, yt, yp, metric_param(mv), fn);
        StructBuilder sb(elem_t, fn);
        east_value_retain(mv);
        sb.set("metric", mv);
        sb.set("value", east_float(val));
        push(out.get(), sb.build());
    }
    return eval_ok(out.release());
}

EvalResult compute_metrics_multi(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "sklearn_compute_metrics_multi";
    (void)num_args;
    Matrix Yt = matrix_floats(args[0], fn);
    Matrix Yp = matrix_floats(args[1], fn);
    if (Yt.rows != Yp.rows || Yt.cols != Yp.cols) {
        throw Error(msg(fn, "Y_true has shape (" + std::to_string(Yt.rows) + ", " +
                                std::to_string(Yt.cols) + ") but Y_pred has shape (" +
                                std::to_string(Yp.rows) + ", " + std::to_string(Yp.cols) + ")"));
    }
    std::string agg = "per_target";
    if (EastValue *v = some_value(field(args[3], "aggregation", fn), fn)) agg = case_of(v, fn);

    const size_t nm = length(args[2], fn);
    EastType *elem_t = element_type(output_type, fn);
    EastType *val_t = field_type(elem_t, "value", fn);
    ValuePtr out(array(output_type, fn, nm));

    std::vector<double> col_t(Yt.rows), col_p(Yt.rows);
    for (size_t m = 0; m < nm; m++) {
        EastValue *mv = at(args[2], m);
        std::string name = case_of(mv, fn);
        double param = metric_param(mv);
        std::vector<double> per_t(Yt.cols);
        for (size_t j = 0; j < Yt.cols; j++) {
            for (size_t r = 0; r < Yt.rows; r++) {
                col_t[r] = Yt.data[r * Yt.cols + j];
                col_p[r] = Yp.data[r * Yp.cols + j];
            }
            per_t[j] = reg_metric_value(name, col_t, col_p, param, fn);
        }
        StructBuilder sb(elem_t, fn);
        east_value_retain(mv);
        sb.set("metric", mv);
        if (agg == "per_target") {
            sb.set("value", variant(val_t, "per_target", float_vector(per_t)));
        } else {
            double avg = std::accumulate(per_t.begin(), per_t.end(), 0.0) /
                         static_cast<double>(std::max<size_t>(1, per_t.size()));
            sb.set("value", variant(val_t, "scalar", east_float(avg)));
        }
        push(out.get(), sb.build());
    }
    return eval_ok(out.release());
}

double cls_metric_value(const std::string &name, const std::vector<int64_t> &yt,
                        const std::vector<int64_t> &yp, const std::string &avg,
                        const std::string &ck_weights, const char *fn)
{
    const size_t n = yt.size();
    if (n == 0) return 0.0;

    if (name == "accuracy") {
        size_t ok = 0;
        for (size_t i = 0; i < n; i++)
            if (yt[i] == yp[i]) ok++;
        return static_cast<double>(ok) / static_cast<double>(n);
    }

    std::set<int64_t> uniq(yt.begin(), yt.end());
    uniq.insert(yp.begin(), yp.end());
    std::vector<int64_t> classes(uniq.begin(), uniq.end());
    std::map<int64_t, size_t> cidx;
    for (size_t i = 0; i < classes.size(); i++)
        cidx[classes[i]] = i;
    const size_t C = classes.size();

    std::vector<std::vector<double> > cm(C, std::vector<double>(C, 0.0));
    std::vector<double> row_sum(C, 0.0), col_sum(C, 0.0);
    for (size_t i = 0; i < n; i++) {
        size_t r = cidx[yt[i]];
        size_t c = cidx[yp[i]];
        cm[r][c] += 1.0;
        row_sum[r] += 1.0;
        col_sum[c] += 1.0;
    }

    if (name == "balanced_accuracy") {
        double sum = 0.0;
        size_t active = 0;
        for (size_t c = 0; c < C; c++) {
            if (row_sum[c] > 0.0) {
                sum += cm[c][c] / row_sum[c];
                active++;
            }
        }
        return active > 0 ? sum / static_cast<double>(active) : 0.0;
    }

    if (name == "matthews_corrcoef") {
        double s = static_cast<double>(n);
        double c_diag = 0.0, pt_dot = 0.0, p2 = 0.0, t2 = 0.0;
        for (size_t k = 0; k < C; k++) {
            c_diag += cm[k][k];
            pt_dot += col_sum[k] * row_sum[k];
            p2 += col_sum[k] * col_sum[k];
            t2 += row_sum[k] * row_sum[k];
        }
        double num = c_diag * s - pt_dot;
        double den = std::sqrt(std::max(0.0, (s * s - p2) * (s * s - t2)));
        return den > 0.0 ? num / den : 0.0;
    }

    if (name == "cohen_kappa") {
        if (C <= 1) return std::numeric_limits<double>::quiet_NaN();
        double s = static_cast<double>(n);
        double num = 0.0, den = 0.0;
        for (size_t i = 0; i < C; i++) {
            for (size_t j = 0; j < C; j++) {
                double w = 0.0;
                if (ck_weights == "linear") {
                    w = std::abs(static_cast<double>(i) - static_cast<double>(j)) /
                        static_cast<double>(C - 1);
                } else if (ck_weights == "quadratic") {
                    double d = static_cast<double>(i) - static_cast<double>(j);
                    double denom = static_cast<double>(C - 1);
                    w = (d * d) / (denom * denom);
                } else {
                    w = (i == j) ? 0.0 : 1.0;
                }
                double expected = row_sum[i] * col_sum[j] / s;
                num += w * cm[i][j];
                den += w * expected;
            }
        }
        return den > 0.0 ? (1.0 - num / den) : 0.0;
    }

    if (name == "precision" || name == "recall" || name == "f1" || name == "jaccard") {
        if (avg == "micro") {
            double tp = 0.0, fp = 0.0, fn_c = 0.0;
            for (size_t c = 0; c < C; c++) {
                tp += cm[c][c];
                fp += col_sum[c] - cm[c][c];
                fn_c += row_sum[c] - cm[c][c];
            }
            if (name == "precision") return (tp + fp) > 0.0 ? tp / (tp + fp) : 0.0;
            if (name == "recall") return (tp + fn_c) > 0.0 ? tp / (tp + fn_c) : 0.0;
            if (name == "f1")
                return (2.0 * tp + fp + fn_c) > 0.0 ? (2.0 * tp) / (2.0 * tp + fp + fn_c) : 0.0;
            return (tp + fp + fn_c) > 0.0 ? tp / (tp + fp + fn_c) : 0.0;
        }
        auto per_class = [&](size_t c) -> double {
            double tp = cm[c][c];
            double fp = col_sum[c] - tp;
            double fn_c = row_sum[c] - tp;
            if (name == "precision") return (tp + fp) > 0.0 ? tp / (tp + fp) : 0.0;
            if (name == "recall") return (tp + fn_c) > 0.0 ? tp / (tp + fn_c) : 0.0;
            if (name == "f1")
                return (2.0 * tp + fp + fn_c) > 0.0 ? (2.0 * tp) / (2.0 * tp + fp + fn_c) : 0.0;
            return (tp + fp + fn_c) > 0.0 ? tp / (tp + fp + fn_c) : 0.0;
        };
        if (avg == "binary") {
            if (C > 2) throw Error(msg(fn, "Target is multiclass but average='binary'"));
            auto it = cidx.find(1);
            if (it == cidx.end()) return 0.0;
            return per_class(it->second);
        }
        double sum = 0.0, wsum = 0.0;
        for (size_t c = 0; c < C; c++) {
            double w = avg == "weighted" ? row_sum[c] : 1.0;
            sum += w * per_class(c);
            wsum += w;
        }
        return wsum > 0.0 ? sum / wsum : 0.0;
    }

    throw Error(msg(fn, "Unknown classification metric: " + name));
}

std::string cohen_kappa_weights_tag(EastValue *mv, const char *fn)
{
    if (std::strcmp(case_of(mv, fn), "cohen_kappa") != 0) return "none";
    EastValue *p = payload(mv);
    if (!p || p->kind != EAST_VAL_VARIANT) return "none";
    return east_variant_case_name(p);
}

EvalResult compute_classification_metrics(EastValue **args, size_t num_args, EastType *output_type)
{
    constexpr const char *fn = "sklearn_compute_classification_metrics";
    (void)num_args;
    std::vector<int64_t> yt = vector_integers(args[0], fn);
    std::vector<int64_t> yp = vector_integers(args[1], fn);
    if (yt.size() != yp.size()) {
        throw Error(msg(fn, "y_true has " + std::to_string(yt.size()) + " samples but y_pred has " +
                                std::to_string(yp.size()) + " samples"));
    }
    std::string avg = "macro";
    if (EastValue *v = some_value(field(args[3], "average", fn), fn)) avg = case_of(v, fn);

    const size_t nm = length(args[2], fn);
    EastType *elem_t = element_type(output_type, fn);
    ValuePtr out(array(output_type, fn, nm));
    for (size_t i = 0; i < nm; i++) {
        EastValue *mv = at(args[2], i);
        std::string name = case_of(mv, fn);
        double val = cls_metric_value(name, yt, yp, avg, cohen_kappa_weights_tag(mv, fn), fn);
        StructBuilder sb(elem_t, fn);
        east_value_retain(mv);
        sb.set("metric", mv);
        sb.set("value", east_float(val));
        push(out.get(), sb.build());
    }
    return eval_ok(out.release());
}

EvalResult compute_classification_metrics_multi(EastValue **args, size_t num_args,
                                                EastType *output_type)
{
    constexpr const char *fn = "sklearn_compute_classification_metrics_multi";
    (void)num_args;
    Matrix Yt = matrix_floats(args[0], fn);
    Matrix Yp = matrix_floats(args[1], fn);
    if (Yt.rows != Yp.rows || Yt.cols != Yp.cols) {
        throw Error(msg(fn, "Y_true has shape (" + std::to_string(Yt.rows) + ", " +
                                std::to_string(Yt.cols) + ") but Y_pred has shape (" +
                                std::to_string(Yp.rows) + ", " + std::to_string(Yp.cols) + ")"));
    }
    std::string avg = "macro";
    if (EastValue *v = some_value(field(args[3], "average", fn), fn)) avg = case_of(v, fn);
    std::string agg = "per_target";
    if (EastValue *v = some_value(field(args[3], "aggregation", fn), fn)) agg = case_of(v, fn);

    const size_t nm = length(args[2], fn);
    EastType *elem_t = element_type(output_type, fn);
    EastType *val_t = field_type(elem_t, "value", fn);
    ValuePtr out(array(output_type, fn, nm));

    std::vector<int64_t> col_t(Yt.rows), col_p(Yt.rows);
    for (size_t m = 0; m < nm; m++) {
        EastValue *mv = at(args[2], m);
        std::string name = case_of(mv, fn);
        std::string ckw = cohen_kappa_weights_tag(mv, fn);
        std::vector<double> per_t(Yt.cols);
        for (size_t j = 0; j < Yt.cols; j++) {
            for (size_t r = 0; r < Yt.rows; r++) {
                col_t[r] = static_cast<int64_t>(Yt.data[r * Yt.cols + j]);
                col_p[r] = static_cast<int64_t>(Yp.data[r * Yp.cols + j]);
            }
            per_t[j] = cls_metric_value(name, col_t, col_p, avg, ckw, fn);
        }
        StructBuilder sb(elem_t, fn);
        east_value_retain(mv);
        sb.set("metric", mv);
        if (agg == "per_target") {
            sb.set("value", variant(val_t, "per_target", float_vector(per_t)));
        } else {
            double mean_v = std::accumulate(per_t.begin(), per_t.end(), 0.0) /
                            static_cast<double>(std::max<size_t>(1, per_t.size()));
            sb.set("value", variant(val_t, "scalar", east_float(mean_v)));
        }
        push(out.get(), sb.build());
    }
    return eval_ok(out.release());
}

} // namespace

namespace east_ds
{

void register_sklearn_models(PlatformRegistry *reg);

void register_sklearn(PlatformRegistry *reg)
{
    platform_registry_add(reg, "sklearn_split", platform_call<split>, false);
    platform_registry_add(reg, "sklearn_overlap", platform_call<overlap>, false);
    platform_registry_add(reg, "sklearn_standard_scaler_fit", platform_call<standard_scaler_fit>,
                          false);
    platform_registry_add(reg, "sklearn_standard_scaler_transform",
                          platform_call<standard_scaler_transform>, false);
    platform_registry_add(reg, "sklearn_min_max_scaler_fit", platform_call<min_max_scaler_fit>,
                          false);
    platform_registry_add(reg, "sklearn_min_max_scaler_transform",
                          platform_call<min_max_scaler_transform>, false);
    platform_registry_add(reg, "sklearn_robust_scaler_fit", platform_call<robust_scaler_fit>,
                          false);
    platform_registry_add(reg, "sklearn_robust_scaler_transform",
                          platform_call<robust_scaler_transform>, false);
    platform_registry_add(reg, "sklearn_label_encoder_fit", platform_call<label_encoder_fit>,
                          false);
    platform_registry_add(reg, "sklearn_label_encoder_transform",
                          platform_call<label_encoder_transform>, false);
    platform_registry_add(reg, "sklearn_label_encoder_inverse_transform",
                          platform_call<label_encoder_inverse_transform>, false);
    platform_registry_add(reg, "sklearn_ordinal_encoder_fit", platform_call<ordinal_encoder_fit>,
                          false);
    platform_registry_add(reg, "sklearn_ordinal_encoder_transform",
                          platform_call<ordinal_encoder_transform>, false);
    platform_registry_add(reg, "sklearn_compute_class_weight", platform_call<compute_class_weight>,
                          false);
    platform_registry_add(reg, "sklearn_confusion_matrix", platform_call<confusion_matrix>, false);
    platform_registry_add(reg, "sklearn_roc_auc_score", platform_call<roc_auc_score>, false);
    platform_registry_add(reg, "sklearn_log_loss", platform_call<log_loss>, false);
    platform_registry_add(reg, "sklearn_silhouette_score", platform_call<silhouette_score>, false);
    platform_registry_add(reg, "sklearn_compute_metrics", platform_call<compute_metrics>, false);
    platform_registry_add(reg, "sklearn_compute_metrics_multi",
                          platform_call<compute_metrics_multi>, false);
    platform_registry_add(reg, "sklearn_compute_classification_metrics",
                          platform_call<compute_classification_metrics>, false);
    platform_registry_add(reg, "sklearn_compute_classification_metrics_multi",
                          platform_call<compute_classification_metrics_multi>, false);
    register_sklearn_models(reg);
}

} // namespace east_ds
