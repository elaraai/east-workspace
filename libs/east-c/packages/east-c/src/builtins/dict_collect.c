/*
 * DictCollect (body, on_conflict) -> Dict<K, V>: the Dict of the entries a
 * function emits, in any order and however many there are.
 *
 * The entries go through the run sorter (serialization/beast2/v5/runs.c), as
 * what a program emits into a dict output does: each is encoded as it is
 * emitted, a key emitted again folds as a run folds it, and what is held is
 * bounded. A collection that fills no run is one in memory. One that does is
 * kept in a directory of its own (east_spill_directory_set): its runs, merged
 * once its body ends into the manifest directory the Dict is read from, which
 * goes with it. Entries emitted in key order are one run, which is that
 * directory as it stands. Either way the Dict is opened lazily and frozen, so a
 * read decodes the segment it lands in and a walk one at a time.
 *
 * TypeScript's (libs/east/src/serialization/beast2/v5/collect.ts) sorts and
 * folds the same way, in memory whatever the size.
 */
#include "dict_collect.h"

#include "../serialization/binary_utils.h"
#include "../unit_files.h"
#include "east/builtins.h"
#include "east/compat.h"
#include "east/compiler.h"
#include "east/merge.h"
#include "east/serialization.h"
#include "type_params.h"

#include <errno.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifdef _WIN32
#include <process.h>
#define process_id() ((long)_getpid())
#else
#include <sys/stat.h>
#include <unistd.h>
#define process_id() ((long)getpid())
#endif

/* The builtin's K and V, set by the factory just before the impl runs, which
 * reads them before its first callback. */
static _Thread_local EastType *s_collect_key = NULL;
static _Thread_local EastType *s_collect_value = NULL;

static bool out_of_memory(void)
{
    east_builtin_error("out of memory");
    return false;
}

/* The message of what has just failed, allocated: what writes and opens a
 * collection posts one, but where memory was refused it. NULL when there is no
 * memory for this either. */
static char *why_it_failed(void)
{
    char *why = east_builtin_get_error();
    return why ? why : strdup("out of memory");
}

/* ------------------------------------------------------------------ */
/* Where a large collection is kept                                   */
/* ------------------------------------------------------------------ */

/* The directory a unit's are in, or NULL for the system's temporary one. */
static _Thread_local char *s_spill_directory = NULL;

void east_spill_directory_set(const char *directory)
{
    char *kept = directory ? strdup(directory) : NULL;
    free(s_spill_directory);
    s_spill_directory = kept;
}

static const char *spill_parent(void)
{
    if (s_spill_directory) return s_spill_directory;
    static const char *const names[3] = {"TMPDIR", "TEMP", "TMP"};
    for (size_t i = 0; i < 3; i++) {
        const char *named = getenv(names[i]);
        if (named && *named) return named;
    }
    return "/tmp";
}

/* Makes a directory no other collection has, which only this user reads.
 * Allocated; NULL with the message posted. */
static char *spill_directory(void)
{
    /* Two threads that come to one name are told apart by EEXIST. */
    static _Thread_local size_t made = 0;
    const char *parent = spill_parent();
    size_t need = strlen(parent) + 64;
    char *dir = malloc(need);
    if (!dir) {
        (void)out_of_memory();
        return NULL;
    }
    for (int tries = 0; tries < 1000; tries++) {
        snprintf(dir, need, "%s/east-collect-%ld-%zu", parent, process_id(), made++);
#ifdef _WIN32
        if (east_mkdir(dir) == 0) return dir;
#else
        if (mkdir(dir, 0700) == 0) return dir;
#endif
        if (errno != EEXIST) break;
    }
    char msg[1024];
    snprintf(msg, sizeof(msg), "East.Dict.collect: cannot make the directory %s: %s", dir,
             strerror(errno));
    east_builtin_error(msg);
    free(dir);
    return NULL;
}

/* `name` in `dir`, allocated; NULL with the message posted. */
static char *path_in(const char *dir, const char *name)
{
    size_t need = strlen(dir) + strlen(name) + 2;
    char *path = malloc(need);
    if (path)
        snprintf(path, need, "%s/%s", dir, name);
    else
        (void)out_of_memory();
    return path;
}

/* ------------------------------------------------------------------ */
/* The entries                                                        */
/* ------------------------------------------------------------------ */

/* A collection being made: its builtin's, and its emit's, which the program
 * may keep past it. */
typedef struct {
    int refs;
    Beast2RunSorter *sorter;
    bool ended;       /* the body has: an emit is refused */
    bool adding;      /* an entry is being taken: an emit its fold makes is refused */
    char *failure;    /* what the first emit to fail said, or NULL */
    ByteBuffer *only; /* the run of a collection that filled none */
    char *dir;        /* what the collection is kept in, once it fills a run */
    char *runs_dir;   /* its runs, in there */
} DictCollect;

static void collect_release(void *userdata)
{
    DictCollect *c = userdata;
    if (--c->refs > 0) return;
    free(c->failure);
    free(c);
}

/* Run `run`'s manifest, in the runs' directory; allocated, NULL with the
 * message posted. */
static char *run_path(const DictCollect *c, size_t run)
{
    char name[32];
    snprintf(name, sizeof(name), "%zu.beast2", run);
    return path_in(c->runs_dir, name);
}

/* Where a run goes, its directory made at the first. */
static char *run_place(void *ctx, size_t run, bool last)
{
    (void)last;
    DictCollect *c = ctx;
    if (run == 0) {
        c->dir = spill_directory();
        c->runs_dir = c->dir ? path_in(c->dir, "runs") : NULL;
        if (!c->runs_dir || !east_unit_output_directory(c->runs_dir)) return NULL;
    }
    return run_path(c, run);
}

static bool only_open(void *ctx, size_t run)
{
    (void)run;
    DictCollect *c = ctx;
    c->only = byte_buffer_new(1 << 12);
    return c->only || out_of_memory();
}

static bool only_write(void *ctx, const uint8_t *bytes, size_t len)
{
    DictCollect *c = ctx;
    byte_buffer_write_bytes(c->only, bytes, len);
    return !byte_buffer_failed(c->only) || out_of_memory();
}

static bool only_close(void *ctx)
{
    (void)ctx;
    return true;
}

/* The program's emit. The first to fail is what the collection comes to, though
 * the body catches it: an entry is missing. */
static EvalResult emit_invoke(EastCompiledFn *self, EastValue **args, size_t n_args)
{
    DictCollect *c = self->invoke_userdata;
    if (n_args != 2 || !args[0] || !args[1])
        return eval_error("emit called with the wrong number of arguments");
    if (c->ended) return eval_error("emit called after its Dict was made");
    if (c->adding) return eval_error("emit called while its Dict folds a key");
    if (c->failure) return eval_error(c->failure);
    c->adding = true;
    bool added = east_beast2_run_sorter_add_pair(c->sorter, args[0], args[1]);
    c->adding = false;
    if (added) return eval_ok(east_null());
    c->failure = why_it_failed();
    return eval_error(c->failure ? c->failure : "out of memory");
}

/* The sorter's fold, (key, older, newer), as on_conflict takes it: (older,
 * newer, key). */
static EvalResult fold_invoke(EastCompiledFn *self, EastValue **args, size_t n_args)
{
    if (n_args != 3) return eval_error("on_conflict called with the wrong number of arguments");
    EastValue *on_conflict = self->invoke_userdata;
    EastValue *turned[3] = {args[1], args[2], args[0]};
    return east_call(on_conflict->data.function.compiled, turned, 3);
}

/* ------------------------------------------------------------------ */
/* The Dict                                                           */
/* ------------------------------------------------------------------ */

/* The Dict in the one run held in memory, whose bytes it takes. */
static EastValue *open_only(DictCollect *c, EastType *type)
{
    size_t len = c->only->len;
    uint8_t *fitted = realloc(c->only->data, len);
    if (fitted) c->only->data = fitted;
    EastValue *dict = east_beast2_open_paged_frozen(c->only->data, len, type);
    if (dict) c->only->data = NULL; /* the Dict's now */
    return dict;
}

/* Merges the runs into the manifest directory at `path`, and removes them: one
 * alone is moved there. False with the message posted. */
static bool merge_runs(const DictCollect *c, const char *path, size_t num_runs,
                       EastCompiledFn *merge)
{
    char **runs = calloc(num_runs, sizeof(*runs));
    bool ok = runs || out_of_memory();
    for (size_t i = 0; ok && i < num_runs; i++) {
        runs[i] = run_path(c, i);
        ok = runs[i] != NULL;
    }
    if (ok) {
        EastMergeConfig cfg = {
            .input_paths = (const char *const *)runs,
            .num_inputs = num_runs,
            .output_path = path,
            .output_manifest = true,
            .merge_fn = merge,
            .runs_dir = c->runs_dir,
            .own_inputs = true,
        };
        ok = east_merge_blobs(&cfg, NULL);
    }
    for (size_t i = 0; runs && i < num_runs; i++)
        free(runs[i]);
    free(runs);
    return ok;
}

/* The Dict the runs merge into, which takes their directory. */
static EastValue *open_merged(DictCollect *c, EastType *type, size_t num_runs,
                              EastCompiledFn *merge)
{
    char *path = path_in(c->dir, "entries.beast2");
    size_t len = 0;
    bool ok = path && merge_runs(c, path, num_runs, merge);
    uint8_t *bytes = ok ? east_unit_read_file(path, &len) : NULL;
    EastValue *manifest = NULL;
    EastValue *dict = NULL;
    if (bytes && east_beast2_read_manifest(bytes, len, &manifest) == 1) {
        dict = east_beast2_open_manifest_dir_owned(path, manifest, type, true, c->dir);
        free(c->dir);
        c->dir = NULL;
        east_value_release(manifest);
    }
    free(bytes);
    free(path);
    return dict;
}

/* Ends the entries, and opens the Dict they make. NULL with the message
 * posted. */
static EastValue *collected(DictCollect *c, EastType *type, EastCompiledFn *merge)
{
    bool ok = east_beast2_run_sorter_finish(c->sorter);
    size_t runs = east_beast2_run_sorter_runs(c->sorter);
    /* What it holds goes before a merge takes its own */
    east_beast2_run_sorter_free(c->sorter);
    c->sorter = NULL;
    EastValue *dict = NULL;
    if (ok && runs == 0) {
        dict = east_dict_new(type->data.dict.key, type->data.dict.value);
        if (dict) east_value_set_frozen(dict);
    } else if (ok) {
        dict = c->only ? open_only(c, type) : open_merged(c, type, runs, merge);
    }
    if (dict) return dict;
    char *why = why_it_failed();
    east_builtin_error(why ? why : "out of memory");
    free(why);
    return NULL;
}

static EastValue *dict_collect_impl(EastValue **args, size_t n)
{
    (void)n;
    EastType *key = s_collect_key, *value = s_collect_value;
    EastType *type = east_dict_type(key, value);
    EastType *fold_type = east_function_type((EastType *[]){key, value, value}, 3, value);
    EastType *emit_type = east_function_type((EastType *[]){key, value}, 2, &east_null_type);
    DictCollect *c = calloc(1, sizeof(*c));
    if (!type || !fold_type || !emit_type || !c) {
        free(c);
        (void)out_of_memory();
        return NULL;
    }
    c->refs = 2; /* this call's, and the emit's */
    EastValue *fold = east_foreign_function(fold_invoke, args[1], NULL, fold_type);
    EastValue *emit = east_foreign_function(emit_invoke, c, collect_release, emit_type);
    EastValue *dict = NULL;
    if (!fold || !emit) {
        (void)out_of_memory();
        goto done;
    }
    /* Read once or twice by this process, so a run's frames are not deflated */
    Beast2RunPlaces places = {c, run_place};
    Beast2RunSink only = {c, only_open, only_write, only_close};
    c->sorter = east_beast2_run_sorter_new_dirs(type, EAST_BEAST2_CODEC_NONE, &places,
                                                fold->data.function.compiled, false);
    if (!c->sorter) goto done;
    east_beast2_run_sorter_set_only(c->sorter, &only);

    EvalResult body = east_call(args[0]->data.function.compiled, &emit, 1);
    c->ended = true;
    if (body.status == EVAL_ERROR) {
        east_builtin_error(body.error_message ? body.error_message : "East.Dict.collect failed");
    } else if (c->failure) {
        east_builtin_error(c->failure);
    } else {
        dict = collected(c, type, fold->data.function.compiled);
    }
    if (body.status != EVAL_ERROR) east_value_release(body.value);
    eval_result_free(&body);

done:
    /* An emit the program kept is refused, and reaches none of this */
    east_beast2_run_sorter_free(c->sorter);
    c->sorter = NULL;
    if (c->only) byte_buffer_free(c->only);
    c->only = NULL;
    if (c->dir) east_unit_remove(c->dir);
    free(c->dir);
    c->dir = NULL;
    free(c->runs_dir);
    c->runs_dir = NULL;
    east_value_release(emit);
    east_value_release(fold);
    collect_release(c);
    return dict;
}

BuiltinImpl east_dict_collect_factory(EastType **tp, size_t ntp)
{
    /* tp = [K, V] */
    EAST_TYPE_PARAMS(ntp, 2);
    s_collect_key = tp[0];
    s_collect_value = tp[1];
    return dict_collect_impl;
}
