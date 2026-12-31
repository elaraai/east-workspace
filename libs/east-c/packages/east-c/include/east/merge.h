#ifndef EAST_MERGE_H
#define EAST_MERGE_H

/*
 * The blob merge behind an `exec` merge unit (issue #770).
 *
 * Canonical Set or Dict blobs of one type in — sorted, indexed beast2 v5
 * collections, as every runner writes them — and one canonical blob out, in
 * a single pass: every input is read segment by segment through a mapping,
 * a heap over the inputs' current entries yields keys in East order, and the
 * merged entries are written as VALUES through the library's canonical
 * element writer (src/emit_writer.h), so the file is byte-identical to the
 * paged encode of the merged value — aliasing scoped per entry, as every
 * writer scopes it. An entry of an older blob, whose
 * writer scoped aliasing per segment and so could REF a container an earlier
 * entry defined, is decoded whole and so comes out in the same canonical
 * form. Memory is one decoded segment per input read at once plus one open
 * output segment, and no more than EAST_BEAST2_RUN_MERGE_FAN_IN are: a merge of
 * more is done in rounds (v5/SPEC.md, "Sorted runs and merges"), each round's
 * consecutive inputs in groups of that many, what each writes kept in
 * `runs_dir` until the next has read it. Keys still fold in the inputs' order.
 *
 * Equal keys across inputs fold in input order: with a merge function (Dict
 * inputs) `acc = merge(key, acc, value)`; in union mode (Set inputs) the
 * first element stands. Without a fold, an equal key is the library's
 * duplicate error. An input whose keys do not ascend, an input whose type is
 * not input 0's, an Array input, and an entry longer than one may be (unless
 * they are changes: `any_length`) are refused.
 *
 * With a key range (`range_path`, a blob of `Struct{from: Option<K>, to:
 * Option<K>}` over the inputs' key type) only the keys in `[from, to)`
 * merge: every input is sought to the segment owning `from` through its
 * fences and read up to the first key at or past `to`, so a unit over a
 * range of a large output reads that range's share of each input, plus at
 * most one segment. An absent bound is open; both absent is the whole merge.
 *
 * An input may be a manifest directory as well as a blob — its path the
 * manifest's, read through the manifest pager, whose fences seek without
 * opening a segment — and the output may be one too (`output_manifest`).
 *
 * An output whose type holds functions is written under the source map input
 * 0's header holds: a task's parts are written under its program's, so the
 * closures keep their lines, and the merge writes what one unit writing the
 * whole would have.
 *
 * This is the fan-in of a split task's set and dict parts: e3 runs it as a
 * merge unit on the task's runner, one per key range of a group of parts, and
 * never decodes a part itself. The runs a unit's own output closes are merged
 * here too, into the one part it writes (east/unit.h). It lives in the core
 * library so the east-c CLI and east-py merge through the same code.
 *
 * Errors are posted through east_builtin_error; a failed merge leaves the
 * output unfinalised (no terminator or index, or no manifest).
 */

#include "compiler.h"
#include "types.h"

#include <stdbool.h>
#include <stddef.h>

typedef struct {
    /* The inputs, in the order equal keys fold; at least one. */
    const char *const *input_paths;
    size_t num_inputs;
    /* The output file. */
    const char *output_path;
    /* Write the output as a manifest directory — the manifest at output_path,
     * its objects in `<output_path>.segments/` — rather than one blob. */
    bool output_manifest;
    /* Dict inputs: fold an equal key, `acc = merge(key, acc, value)` — a
     * compiled `(K, V, V) -> V` over the inputs' key and value types
     * (borrowed; kept alive by the caller for the merge). NULL: equal keys
     * are a duplicate error. */
    EastCompiledFn *merge_fn;
    /* Set inputs: the first of equal elements stands. */
    bool union_mode;
    /* The keys to merge, `[from, to)`: a beast2 blob of `Struct{from:
     * Option<K>, to: Option<K>}` over the inputs' key type, an absent bound
     * open. NULL: the whole inputs. */
    const char *range_path;
    /* Where the rounds of a merge of more inputs than are read at once keep
     * what they write: made then, unless the inputs are in it (`own_inputs`),
     * when it must hold nothing, and removed with all it holds once the merge
     * is done. NULL refuses such a merge. */
    const char *runs_dir;
    /* The inputs are the caller's own, manifest directories in `runs_dir`, on the
     * disk the output is on: each is removed once it is read, and the directory
     * with them. One alone, where the output is a manifest directory of all its
     * keys, is the output already, and is moved there unread: it was written
     * under the codec and the source map the output is to have. */
    bool own_inputs;
    /* The entries are changes to a table's rows rather than rows, and may be of
     * any length. Otherwise one longer than EAST_BEAST2_ELEMENT_MAX_BYTES as it
     * is written is refused by its key. */
    bool any_length;
} EastMergeConfig;

typedef struct {
    /* Inputs merged. */
    size_t inputs;
    /* Entries written to the output. */
    size_t entries;
    /* Equal keys folded (merge) or collapsed (union), over every round. */
    size_t folds;
} EastMergeStats;

/* Merges the inputs into the output. False with the message posted. */
bool east_merge_blobs(const EastMergeConfig *cfg, EastMergeStats *stats_out);

/* The source map the header of the part at `path` holds — a blob's, or a
 * manifest directory's header object's — or NULL when it holds no stack or is
 * no v5 collection, its merge then saying why: what a merge of a task's parts
 * writes an output holding functions under, a fold of partials included. One
 * reference, the caller's. */
EastSourceMap *east_merge_part_source_map(const char *path);

#endif
