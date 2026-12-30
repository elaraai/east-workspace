#ifndef EAST_UNIT_H
#define EAST_UNIT_H

/*
 * The runner protocol: the unit a runner's `exec` executes, and the result it
 * reports — the C side of TypeScript's runner_protocol.ts. The east-c CLI and
 * east-py read units and write results through this, and write a running
 * program's output through its sink, so the two write the same bytes.
 *
 * A unit runs a program on its inputs, merges the parts of one output that
 * earlier units wrote, takes a delivered collection in, or patches stored
 * collections, and names where its output and its result go — or does several
 * of these, its steps, in order in the one process: a later step reads by path
 * what an earlier one wrote, and the first that does not end ok ends the unit.
 * A program's output is written by its kind:
 *
 *   value  the program's result: a collection as a manifest directory at the
 *          path, anything else as one blob;
 *   array  elements emitted in order, through the Writer, as the manifest
 *          directory <dir>/0.beast2;
 *   set    elements emitted in any order, through the RunSorter, as the sorted
 *          manifest directory <dir>/0.beast2 — the empty one when none was
 *          emitted — with equal elements collapsed. Where the sorter closes more
 *          than one run they are kept in <dir>.runs/, merged into it in run
 *          order (east/merge.h), and removed;
 *   dict   entries emitted in any order, written like a set's, equal keys
 *          folded with the merge function in the order they were emitted, or
 *          without one refused;
 *   changes entries that are no table's rows: changes to one, or what a later
 *          step of the unit makes one of. Sorted and written as a dict's are, of
 *          any length, where an element of the kinds above, or of a value that is
 *          a collection, is refused past EAST_BEAST2_ELEMENT_MAX_BYTES;
 *   fold   every emitted value folded into an accumulator that starts at
 *          zero, written as a value is.
 *
 * Every kind but a value is emitted through the program's trailing parameter,
 * whose type the kind fixes: (T) -> Null, or (K, V) -> Null for a dict and for
 * changes.
 *
 * A collection that holds functions is written under the program's source
 * map — a merge unit's, under its first part's, which a unit wrote so — so the
 * closures in it keep their lines; any other output's bytes never depend on
 * where the program was written.
 *
 * A run unit says how its collection inputs are read: lazily, a segment at a
 * time as the program reads them, or decoded whole before it runs (`whole`).
 *
 * A delivery taken in is read a segment at a time and written through the
 * Writer as the manifest directory the unit names (east_beast2_intake).
 *
 * A patch's jobs each apply ops to the Set or Dict a base manifest names, and
 * write the manifest of what the Writer writes for the patched value, beside it
 * only the segments the base does not hold already (east_unit_patch). A job's
 * ops are a file's, or the changes one arm of a delta holds: the changes to many
 * collections that a program emitted into one Dict. A patch calls no platform
 * function, and it ends one of four ways: every job's manifest written; a
 * conflict — a job's ops do not apply to its base; refused — a delta says why
 * the write it was to hold is not to be made; or a failure.
 *
 * Errors are posted through east_builtin_error.
 */

#include "compiler.h"
#include "serialization.h"
#include "types.h"
#include "values.h"

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

/* The unit's type and the result's, as TypeScript declares UnitType and
 * UnitResultType. Interned, like every constructed type. */
EastType *east_unit_type(void);
EastType *east_unit_result_type(void);

typedef enum {
    EAST_UNIT_VALUE,
    EAST_UNIT_ARRAY,
    EAST_UNIT_SET,
    EAST_UNIT_DICT,
    EAST_UNIT_FOLD,
} EastUnitOutputKind;

/* Where a unit's output goes. Paths are resolved: see east_unit_read. */
typedef struct {
    EastUnitOutputKind kind;
    bool changes;  /* dict: a `changes` output, whose entries are of any length */
    char *path;    /* value and fold: the file; array, set and dict: the directory */
    char *merge;   /* dict: the (K, V, V) -> V function's IR file, or NULL */
    char *zero;    /* fold: the file holding the accumulator's start */
    char *combine; /* fold: the (T, T) -> T function's IR file */
} EastUnitOutput;

/* One job of a patch. Paths are resolved: see east_unit_read. Its ops are a
 * file's, or a delta's: one of `ops` and `delta` is NULL. */
typedef struct {
    char *base;   /* the manifest of the Set or Dict the ops apply to */
    char *ops;    /* the ops, a Dict by the base's key, in key order */
    char *delta;  /* the delta whose changes the ops are: a manifest directory, a Dict whose
                     keys are a variant with a case, an arm, for each collection, and whose
                     values are a variant of the same cases */
    char *arm;    /* delta: the arm whose changes the job applies */
    char *source; /* delta: whose changes, by the arm's keys; NULL for every one */
    bool sum;     /* delta: changes that differ only in their source are added into one */
    char *fold;   /* the (K, Option<V>, A) -> Option<V> function's IR file, which makes each
                     op a value; NULL when the ops are a patch of the base */
    char *output; /* where the patched collection's manifest goes */
} EastUnitPatchJob;

/* What a step of a unit does. */
typedef enum {
    EAST_UNIT_RUN,    /* run `program` on `inputs` */
    EAST_UNIT_MERGE,  /* merge `inputs` as parts */
    EAST_UNIT_INTAKE, /* take `inputs[0]` in, as `type` declares it */
    EAST_UNIT_PATCH,  /* do `jobs` */
} EastUnitStepKind;

/* One step of a unit's work. */
typedef struct {
    EastUnitStepKind kind;
    EastUnitPatchJob *jobs; /* patch: the jobs, in the step's order */
    size_t num_jobs;
    char *program; /* run: the program's IR file */
    char **inputs; /* run: one file per parameter; merge: the parts, in order; intake:
                      the delivery */
    size_t num_inputs;
    bool whole;        /* run: every input decoded whole before the program runs, rather than
                          each collection opened lazily (the step's `decode`) */
    char *range;       /* merge: the key-range file, or NULL */
    char *type;        /* intake: the file holding the declared type */
    bool has_segments; /* intake: a piece, the delivery's segments [from, to) */
    int64_t segments_from;
    int64_t segments_to;
    EastUnitOutput output; /* intake: a value output, the manifest directory's path */
} EastUnitStep;

typedef struct {
    EastUnitStep *steps; /* the work, in order: one, unless the unit is of several */
    size_t num_steps;
    char **platforms; /* the platform packages, as the runner names them */
    size_t num_platforms;
    int64_t threads; /* the threads the runner may use, its own pools included */
    bool fetch;      /* the host places the segments of the collections the unit reads as the
                        runner asks for them: the runner protocol's segments on demand */
    char *result;    /* where the result goes */
} EastUnit;

/* Reads the unit file at `path`. Every path the unit names is resolved: a
 * relative one against the unit file's directory, so a unit and the files it
 * names move together. NULL with the message posted. */
EastUnit *east_unit_read(const char *path);
void east_unit_free(EastUnit *unit);

/* Why no step of a unit can be begun, in the words every runner uses, or NULL:
 * it has no steps, or it only patches, which calls no platform function, and
 * names platforms. A runner fails such a unit with it, before anything else. */
const char *east_unit_refusal(const EastUnit *unit);

/* One source location of a failure. */
typedef struct {
    const char *filename;
    int64_t line;
    int64_t column;
} EastUnitLocation;

/* How a unit ended. */
typedef enum {
    EAST_UNIT_OK,       /* every output was written */
    EAST_UNIT_FAILED,   /* it could not do its work */
    EAST_UNIT_CONFLICT, /* a patch job's ops do not apply to its base */
    EAST_UNIT_REFUSED,  /* a delta says why the write it was to hold is not to be made */
} EastUnitOutcome;

/* What one step of a unit came to, besides how it ended. */
typedef struct {
    double load_ms, compile_ms, execute_ms, output_ms; /* where its time went */
    const size_t *unchanged; /* a patch's jobs that had nothing to apply, by their places,
                                ascending: each wrote nothing */
    size_t num_unchanged;
} EastUnitStepResult;

/* What a runner reports for a unit. */
typedef struct {
    EastUnitOutcome outcome;
    int64_t job;                       /* a conflict's job: its place in its step's jobs */
    const char *refusal;               /* a refusal's: the delta's case that says why */
    const char *message;               /* a failure's, a conflict's or a refusal's message */
    const EastUnitLocation *locations; /* its source locations, innermost first */
    size_t num_locations;
    uint64_t peak_bytes;             /* the process's peak resident memory */
    const EastUnitStepResult *steps; /* each step it began, in order */
    size_t num_steps;
} EastUnitResult;

/* Writes a result to `path`. False with the message posted. */
bool east_unit_write_result(const char *path, const EastUnitResult *result);

/* Writes a value output: a collection as a manifest directory at `path`,
 * anything else as one blob there. A paged value is read whole first. A
 * collection that holds functions is written under `source_map` (borrowed;
 * the program's, or NULL for none), so its closures keep their lines. False
 * with the message posted. */
bool east_unit_write_value(const char *path, EastValue *value, EastType *type,
                           EastSourceMap *source_map);

/* Where a running program's output goes. */
typedef struct EastUnitSink EastUnitSink;

/* Opens a running program's output. `type` is the program's result type for a
 * value, and its emit parameter's type for every other kind. `merge_fn` (a
 * dict's) and `combine_fn` (a fold's) are borrowed and must outlive the sink;
 * `zero` (a fold's) and `source_map` — the program's, which a collection
 * holding functions is written under; NULL for none — are retained. NULL with
 * the message posted: an emit parameter or function that does not fit the
 * kind, or an output directory that holds anything already. A set's or a dict's
 * elements are held within the RunSorter's caps, whatever is emitted. */
EastUnitSink *east_unit_sink_new(const EastUnitOutput *output, EastType *type,
                                 EastCompiledFn *merge_fn, EastCompiledFn *combine_fn,
                                 EastValue *zero, EastSourceMap *source_map);

/* The emit capability: a function value of `fn_type` (borrowed; the emit
 * parameter's type) whose invoke writes the output. NULL for a value output,
 * which the program returns. The caller owns the returned value; the sink must
 * outlive it. */
EastValue *east_unit_sink_function(EastUnitSink *sink, EastType *fn_type);

/* Writes the output: the program's `result` for a value output — ignored
 * otherwise — and for the rest whatever is still open, a set's or a dict's runs
 * merged into its one part. Of what the program read, only a value or a fold
 * may still need any: a caller frees the inputs of the others first. False with
 * the message posted; the output is then left without its manifest, so nothing
 * reads it as complete. */
bool east_unit_sink_finish(EastUnitSink *sink, EastValue *result);

/* Frees the sink, finished or not. NULL-safe. */
void east_unit_sink_free(EastUnitSink *sink);

/* A merge step's set or dict parts merged into one, <dir>/0.beast2: a key
 * several parts hold collapses (a set) or folds with `merge_fn` (a dict; NULL
 * refuses it), in part order, over the step's key range when it has one. More
 * parts than are read at once are merged in rounds, kept in <dir>.runs/ until
 * they are done. The output directory must hold nothing yet, nor that one.
 * False with the message posted. */
bool east_unit_merge_parts(const EastUnitStep *step, EastCompiledFn *merge_fn);

/* An intake step's delivery taken in as its type file declares it, into the
 * manifest directory its output names, framed on a pool the unit's grant
 * sizes. False with the refusal posted, in the words every runner uses.
 * `stats`, when given, says what it came to. */
bool east_unit_intake(const EastUnitStep *step, EastBeast2IntakeStats *stats);

/* What a patch came to: the outcome a runner reports for it. */
typedef struct {
    EastUnitOutcome outcome;
    int64_t job;                 /* a conflict's job: its place in the step's jobs */
    char *refusal;               /* a refusal's: the delta's case that says why; owned */
    char *message;               /* a conflict's, a refusal's or a failure's message; owned */
    EastUnitLocation *locations; /* where a job's fold raised its conflict, innermost first;
                                    owned, and so is each filename */
    size_t num_locations;
    size_t *unchanged; /* ok: the jobs that had nothing to apply, ascending; owned */
    size_t num_unchanged;
    double load_ms, compile_ms, execute_ms, output_ms; /* the time each phase took */
} EastUnitPatchOutcome;

/* Does a patch step's jobs, one after another in the step's order, and writes
 * every job's manifest once every job has done its work.
 *
 * Before any job, in the jobs' order, each job's delta is opened, once however
 * many read it, and held to hold what the job asks of it, and no two jobs that
 * do not sum to take one change. Then a delta that holds a case whose name
 * begins with `$` refuses the write: the patch ends refused with the last such
 * case and the first of what it says.
 *
 * Each job, in this order: its delta, where its ops are one's, is read up to
 * its first change, and with none the job is done, its collection unchanged and
 * nothing of it read; its base's manifest is read and held to what the Writer
 * writes; its fold, when it has one, is loaded, held to the base's types and to
 * calling no platform function, and compiled; its ops' type is read and held to
 * the type a patch of the base holds, or the type its fold takes; its ops' keys
 * are read whole, which finds the segments of the base they land in — every one
 * asked for at once when the unit's host places segments (`fetch`); then the
 * ops are applied in key order, each segment read as the first op that lands in
 * it is reached, and held to its name and its manifest entry before any op is
 * applied to it. A segment no op lands in is carried by its entry, never read;
 * a segment written is written to `<output>.segments/<hash>.beast2`, unless
 * the base's manifest names that hash already.
 *
 * The first job, in the step's order, that does not do its work ends the
 * patch: with a conflict when its ops do not apply to its base, the first such
 * op in key order giving the message — a fold's error is its conflict, with
 * where it was raised, and so are changes that add up to more than an Integer
 * holds — and with a failure otherwise, in the words every runner uses, each
 * after `patch: job <n>: `. The jobs are named before a delta is written, so a
 * change of it that none of its jobs takes ends the patch too, a failure, once
 * all have done their work — unless its jobs all sum. No job's manifest is then
 * written; the segments an earlier job wrote stay, and no manifest names them.
 *
 * Segments deflate on a pool the unit's grant sizes (east_set_thread_limit).
 * `outcome` is always filled; free what it owns with
 * east_unit_patch_outcome_free. */
void east_unit_patch(const EastUnitStep *step, EastUnitPatchOutcome *outcome);
void east_unit_patch_outcome_free(EastUnitPatchOutcome *outcome);

#endif
