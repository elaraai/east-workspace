/*
 * A patch unit's work — see include/east/unit.h (east_unit_patch) for the
 * contract. The C mirror of TypeScript's patchUnitJobs
 * (libs/east/src/runner_patch.ts): each job does its work in the same order,
 * and refuses what it refuses in the same words, so a unit given bad input
 * ends the same way whichever runner runs it.
 *
 * The patch itself is the library's primitive (v5/segment_patch.c over
 * v5/recut.c). What is here is a job's files: its base's manifest held to what
 * the Writer writes, its fold, its ops opened and read in key order, each
 * segment it reads held to its name and its manifest entry, and its sparse
 * output — the segments the base does not hold, and the manifest.
 */

#include <east/compat.h>
#include <east/unit.h>

#include <east/builtins.h>
#include <east/compiler.h>
#include <east/file_map.h>
#include <east/ir_normalize.h>
#include <east/serialization.h>
#include <east/sha256.h>
#include <east/type_of_type.h>

#include "serialization/beast2/v5/recut.h"
#include "unit_files.h"
#include "unit_fold.h"

#include <errno.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* The ops that cannot be read: their file, their encoding or their order. */
static const char OPS_UNREADABLE[] = "the ops cannot be read as a Dict in key order";
/* A segment read whose content is not what its place in the base says. */
static const char SEGMENT_MISDESCRIBED[] =
    "a segment of the base is not the segment its manifest entry describes";
/* A manifest whose entries are not ones the Writer writes. */
static const char MANIFEST_MALFORMED[] = "the base's manifest is not one the Writer writes";
static const char NOT_A_MANIFEST[] = "the base is not a Set's or a Dict's manifest";

/* The manifest's fields, by their place in the struct (v5/manifest.c). */
enum {
    MANIFEST_LEVEL = 1,
    MANIFEST_TYPE = 2,
    MANIFEST_RULE = 3,
    MANIFEST_HEADER = 4,
    MANIFEST_ENTRIES = 5
};
enum { ENTRY_HASH = 0, ENTRY_FENCE = 1, ENTRY_COUNT = 2, ENTRY_BYTES = 3 };

/* An allocated, formatted message. NULL when out of memory. */
static char *message_of(const char *fmt, ...)
{
    va_list ap;
    va_start(ap, fmt);
    int len = vsnprintf(NULL, 0, fmt, ap);
    va_end(ap);
    if (len < 0) return NULL;
    char *out = malloc((size_t)len + 1);
    if (!out) return NULL;
    va_start(ap, fmt);
    vsnprintf(out, (size_t)len + 1, fmt, ap);
    va_end(ap);
    return out;
}

/* A staged manifest's segment file: `<manifest>.segments/<hash>.beast2`. */
static char *segment_path(const char *manifest, const char *hash)
{
    return message_of("%s.segments/%s.beast2", manifest, hash);
}

/* ================================================================== */
/*  A job                                                              */
/* ================================================================== */

/* A segment of a job's base, as its manifest entry records it. */
typedef struct {
    const char *hash; /* the entry's, which outlives the job's work */
    int64_t bytes;
    EastValue *entry; /* borrowed from the manifest */
} BaseSegment;

/* A job's ops, read in key order a segment at a time: a Dict opened lazily
 * over its file or its manifest directory, or decoded whole where it cannot be. */
typedef struct {
    EastValue *value;   /* the ops, frozen */
    Beast2Pages *pages; /* a lazily opened value's pager (the value's own), else NULL */
    size_t num_segments;
    size_t segment;     /* the next to read */
    EastValue *current; /* the segment in hand, a reference held */
    size_t at;          /* the next entry of it */
    size_t len;
} Ops;

typedef struct {
    size_t index;
    const EastUnitPatchJob *job;
    EastUnitPatchOutcome *outcome;

    /* The base. */
    EastValue *manifest;
    EastType *type; /* the collection's */
    EastType *key;
    EastType *value; /* a Dict's value type; NULL for a Set */
    uint8_t *header; /* what the Writer writes the type under: every segment starts with it */
    size_t header_len;
    size_t num_base;
    BaseSegment *segments;
    B2V5SegmentRef *refs;
    const char **held; /* the base's hashes, sorted */

    EastUnitFold *fold;
    Ops ops;

    /* What a callback refused, which the patch then ends with: a sentence of
     * the job's own, or what its fold raised. */
    char *refusal;
    bool raised;
    EvalResult raise;

    /* The output. */
    EastType *entry_type;
    EastValue *entries; /* the result's manifest entries, in order */
    bool made_directory;
} Job;

/* Ends the unit failed at this job, in the runners' words. Always false. */
static bool refuse(Job *j, const char *sentence)
{
    free(east_builtin_get_error());
    free(j->outcome->message);
    j->outcome->status = EAST_UNIT_PATCH_FAILED;
    j->outcome->message = message_of("patch: job %zu: %s", j->index, sentence);
    return false;
}

/* Ends the unit failed at this job with what was posted as its work failed:
 * a file's own words, or the library's. Always false. */
static bool refuse_posted(Job *j, const char *fallback)
{
    char *posted = east_builtin_get_error();
    refuse(j, posted ? posted : fallback);
    free(posted);
    return false;
}

/* Records what a callback refuses, and posts it: the patch ends FAILED, and
 * the job with this sentence. Always false. */
static bool callback_refuses(Job *j, const char *sentence)
{
    if (!j->refusal) j->refusal = strdup(sentence);
    east_builtin_error(sentence);
    return false;
}

/* ================================================================== */
/*  The base                                                           */
/* ================================================================== */

static bool discard_segment(void *ctx, const uint8_t *blob, size_t len, size_t count,
                            const uint8_t *fence, size_t fence_len)
{
    (void)ctx, (void)blob, (void)len, (void)count, (void)fence, (void)fence_len;
    return true;
}

/* Whether a String value is exactly `text`. */
static bool string_is(const EastValue *v, const char *text)
{
    size_t len = strlen(text);
    return v && v->kind == EAST_VAL_STRING && v->data.string.len == len &&
           memcmp(v->data.string.data, text, len) == 0;
}

/* Whether a String value is a SHA-256 in lowercase hex: the only name a
 * segment's file is read by. */
static bool is_hash_name(const EastValue *v)
{
    if (!v || v->kind != EAST_VAL_STRING || v->data.string.len != EAST_SHA256_HEX_SIZE - 1)
        return false;
    for (size_t i = 0; i < v->data.string.len; i++) {
        char c = v->data.string.data[i];
        if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'))) return false;
    }
    return true;
}

static int compare_names(const void *a, const void *b)
{
    return strcmp(*(const char *const *)a, *(const char *const *)b);
}

/* Reads a job's base: a Set's or a Dict's manifest, under the Writer's cut
 * rule and header, its entries named by hashes and in key order. */
static bool open_base(Job *j)
{
    size_t len = 0;
    uint8_t *data = east_unit_read_file(j->job->base, &len);
    if (!data) return refuse_posted(j, "its base cannot be read");
    int found = east_beast2_read_manifest(data, len, &j->manifest);
    free(data);
    EastValue *level = found == 1 ? east_struct_get_field_idx(j->manifest, MANIFEST_LEVEL) : NULL;
    if (level && level->kind == EAST_VAL_INTEGER && level->data.integer == 0)
        j->type = east_type_from_value(east_struct_get_field_idx(j->manifest, MANIFEST_TYPE));
    if (!j->type || (j->type->kind != EAST_TYPE_SET && j->type->kind != EAST_TYPE_DICT))
        return refuse(j, NOT_A_MANIFEST);
    bool dict = j->type->kind == EAST_TYPE_DICT;
    j->key = dict ? j->type->data.dict.key : j->type->data.element;
    j->value = dict ? j->type->data.dict.value : NULL;

    if (!string_is(east_struct_get_field_idx(j->manifest, MANIFEST_RULE),
                   EAST_BEAST2_SEGMENT_RULE_KEYED))
        return refuse(j, "the base is cut under another rule than the Writer's");

    /* The header the Writer writes the type under. */
    Beast2SegmentSink none = {NULL, discard_segment};
    Beast2ElementWriter *writer =
        east_beast2_element_writer_new_segments(j->type, EAST_BEAST2_CODEC_DEFLATE, &none);
    const uint8_t *header =
        writer ? east_beast2_element_writer_header(writer, &j->header_len) : NULL;
    if (header) j->header = malloc(j->header_len ? j->header_len : 1);
    if (j->header) memcpy(j->header, header, j->header_len);
    if (writer) east_beast2_element_writer_free(writer);
    if (!j->header) return refuse_posted(j, "out of memory reading its base");
    char header_hash[EAST_SHA256_HEX_SIZE];
    east_sha256_hex(j->header, j->header_len, header_hash);
    if (!string_is(east_struct_get_field_idx(j->manifest, MANIFEST_HEADER), header_hash))
        return refuse(j, "the base is under another header than the Writer's");

    EastValue *entries = east_struct_get_field_idx(j->manifest, MANIFEST_ENTRIES);
    j->num_base = east_array_len(entries);
    if (j->num_base > 0) {
        j->segments = calloc(j->num_base, sizeof(*j->segments));
        j->refs = calloc(j->num_base, sizeof(*j->refs));
        j->held = calloc(j->num_base, sizeof(*j->held));
        if (!j->segments || !j->refs || !j->held)
            return refuse(j, "out of memory reading its base");
    }
    EastValue *last = NULL;
    bool ok = true;
    for (size_t i = 0; ok && i < j->num_base; i++) {
        EastValue *entry = east_array_get(entries, i);
        EastValue *hash = east_struct_get_field_idx(entry, ENTRY_HASH);
        EastValue *fence = east_struct_get_field_idx(entry, ENTRY_FENCE);
        EastValue *count = east_struct_get_field_idx(entry, ENTRY_COUNT);
        EastValue *bytes = east_struct_get_field_idx(entry, ENTRY_BYTES);
        ok = is_hash_name(hash) && fence && fence->kind == EAST_VAL_BLOB && count &&
             count->kind == EAST_VAL_INTEGER && count->data.integer >= 1 &&
             (uint64_t)count->data.integer <= SIZE_MAX && bytes && bytes->kind == EAST_VAL_INTEGER;
        if (!ok) break;
        EastValue *first = NULL;
        ok = b2v5_patch_decode_fence(j->key, fence->data.blob.data, fence->data.blob.len, &first) ==
                 B2V5_RECUT_OK &&
             (!last || east_value_compare(last, first) < 0);
        if (last) east_value_release(last);
        last = first;
        if (!ok) break;
        j->segments[i].hash = hash->data.string.data;
        j->segments[i].bytes = bytes->data.integer;
        j->segments[i].entry = entry;
        j->refs[i].count = (size_t)count->data.integer;
        j->refs[i].fence = fence->data.blob.data;
        j->refs[i].fence_len = fence->data.blob.len;
        j->refs[i].handle = &j->segments[i];
        j->held[i] = j->segments[i].hash;
    }
    if (last) east_value_release(last);
    if (!ok) return refuse(j, MANIFEST_MALFORMED);
    if (j->num_base > 1) qsort(j->held, j->num_base, sizeof(*j->held), compare_names);
    return true;
}

/* Whether the base's manifest names a segment of this hash. */
static bool base_holds(const Job *j, const char *hash)
{
    return j->num_base > 0 &&
           bsearch(&hash, j->held, j->num_base, sizeof(*j->held), compare_names) != NULL;
}

/* ================================================================== */
/*  The ops                                                            */
/* ================================================================== */

/* The type a job's ops hold: a Dict over the base's keys of what its fold
 * takes, or of the operations a patch of the base holds. */
static EastType *ops_type(const Job *j)
{
    if (j->fold) return east_dict_type(j->key, east_unit_fold_change_type(j->fold));
    EastType *op = j->value ? east_dict_patch_ops_type(j->value) : east_set_patch_ops_type(j->key);
    return op ? east_dict_type(j->key, op) : NULL;
}

/* Opens a job's ops: a beast2 Dict over the base's keys, a blob or a manifest
 * directory, its type read from its header and held to the one the job takes
 * before any of its values is read. It opens lazily where it can, frozen, a
 * segment decoded as the work reaches it. */
static bool open_ops(Job *j)
{
    const char *path = j->job->ops;
    EastType *expected = ops_type(j);
    if (!expected) return refuse(j, "out of memory reading its ops");
    if (east_unit_file_format(path) != EAST_UNIT_FILE_BEAST2) return refuse(j, OPS_UNREADABLE);

    /* Mapped, so ops opened lazily are read through the page cache; an empty
     * or unmappable file is read whole, and refused as its bytes are. */
    size_t len = 0;
    void *map_ctx = NULL;
    uint8_t *data = map_input_file(path, &len, &map_ctx);
    bool mapped = data != NULL;
    if (!data) data = east_unit_read_file(path, &len);
    if (!data) return refuse(j, OPS_UNREADABLE);

    EastValue *manifest = NULL;
    int found = east_beast2_read_manifest(data, len, &manifest);
    EastType *actual =
        found == 1   ? east_type_from_value(east_struct_get_field_idx(manifest, MANIFEST_TYPE))
        : found == 0 ? east_beast2_extract_type(data, len)
                     : NULL;
    char *mismatch = NULL;
    EastValue *value = NULL;
    if (actual && !east_type_equal(actual, expected)) {
        char *holds = east_unit_print_type(actual);
        char *takes = east_unit_print_type(expected);
        mismatch = message_of("the ops hold %s, and %s %s", holds ? holds : "?",
                              j->fold ? "its fold takes" : "a patch of the base holds",
                              takes ? takes : "?");
        free(holds);
        free(takes);
    } else if (actual && found == 1) {
        value = east_beast2_open_manifest_dir(path, manifest, expected, true);
        if (!value) {
            free(east_builtin_get_error());
            value = east_beast2_decode_manifest_dir(path, manifest, expected, true);
        }
    } else if (actual && mapped) {
        value = east_beast2_open_paged_external(data, len, expected, true, input_release_mapping,
                                                map_ctx);
        if (value) {
            data = NULL; /* the value releases the mapping */
        } else {
            free(east_builtin_get_error());
            value = east_beast2_decode_full_frozen(data, len, expected);
        }
    } else if (actual) {
        value = east_beast2_decode_full_frozen(data, len, expected);
    }
    if (data && mapped) input_release_mapping(map_ctx, data, len);
    if (data && !mapped) free(data);
    if (manifest) east_value_release(manifest);
    if (actual) east_type_release(actual);

    if (mismatch) {
        refuse(j, mismatch);
        free(mismatch);
        return false;
    }
    if (!value || (value->kind != EAST_VAL_DICT && value->kind != EAST_VAL_PAGED)) {
        if (value) east_value_release(value);
        return refuse(j, OPS_UNREADABLE);
    }
    j->ops.value = value;
    j->ops.pages = value->kind == EAST_VAL_PAGED ? value->data.paged.pages : NULL;
    j->ops.num_segments = j->ops.pages ? east_beast2_pages_segment_count(j->ops.pages) : 1;
    return true;
}

/* Starts the ops over at their first key. */
static void ops_rewind(Ops *ops)
{
    if (ops->current) east_value_release(ops->current);
    ops->current = NULL;
    ops->segment = 0;
    ops->at = 0;
    ops->len = 0;
}

/* The next key and what to do at it, both borrowed until the call after. */
static bool ops_next(void *ctx, EastValue **key, EastValue **op, bool *done)
{
    Job *j = ctx;
    Ops *ops = &j->ops;
    while (!ops->current || ops->at >= ops->len) {
        if (ops->current) east_value_release(ops->current);
        ops->current = NULL;
        if (ops->segment >= ops->num_segments) {
            *done = true;
            return true;
        }
        EastValue *segment = NULL;
        if (ops->pages) {
            /* The scan that holds the segments to key order across them. */
            segment = east_beast2_pages_segment_disjoint(ops->pages, ops->segment);
        } else {
            segment = ops->value;
            east_value_retain(segment);
        }
        if (!segment || segment->kind != EAST_VAL_DICT) {
            if (segment) east_value_release(segment);
            return callback_refuses(j, OPS_UNREADABLE);
        }
        ops->segment++;
        ops->current = segment;
        ops->at = 0;
        ops->len = east_dict_len(segment);
    }
    *key = east_dict_key_at(ops->current, ops->at);
    *op = east_dict_val_at(ops->current, ops->at);
    ops->at++;
    return true;
}

/* ================================================================== */
/*  The patch's callbacks                                              */
/* ================================================================== */

/* A segment of the base, read as the patch reaches it: asked of a host that
 * places segments, then held to the hash it is named for and to what its
 * manifest entry says of it, before the patch reads anything in it. */
static bool segment_read(void *ctx, const B2V5SegmentRef *ref, const uint8_t **data, size_t *len)
{
    Job *j = ctx;
    const BaseSegment *segment = ref->handle;
    char *path = segment_path(j->job->base, segment->hash);
    if (!path) {
        east_builtin_error("out of memory reading a segment of the base");
        return false;
    }
    size_t n = 0;
    uint8_t *bytes = b2v5_fetch_segment(path) ? east_unit_read_file(path, &n) : NULL;
    free(path);
    if (!bytes) return false; /* in the words of the ask or the read that failed */

    char hash[EAST_SHA256_HEX_SIZE];
    east_sha256_hex(bytes, n, hash);
    if (strcmp(hash, segment->hash) != 0) {
        free(bytes);
        char *sentence = message_of(
            "segment %s of the base does not hold the bytes it is named for", segment->hash);
        callback_refuses(j, sentence ? sentence : SEGMENT_MISDESCRIBED);
        free(sentence);
        return false;
    }
    if (segment->bytes < 0 || (uint64_t)segment->bytes != (uint64_t)n || n < j->header_len ||
        memcmp(bytes, j->header, j->header_len) != 0) {
        free(bytes);
        return callback_refuses(j, SEGMENT_MISDESCRIBED);
    }
    *data = bytes;
    *len = n;
    return true;
}

static void segment_release(void *ctx, const B2V5SegmentRef *ref, const uint8_t *data, size_t len)
{
    (void)ctx, (void)ref, (void)len;
    free((void *)data);
}

/* A segment the job made: beside its manifest under its hash — unless the
 * base's manifest names it, when it is the base's own and is not written
 * again — and named by the result's manifest. */
static bool segment_written(void *ctx, const uint8_t *blob, size_t len, size_t count,
                            const uint8_t *fence, size_t fence_len)
{
    Job *j = ctx;
    char hash[EAST_SHA256_HEX_SIZE];
    east_sha256_hex(blob, len, hash);
    if (!base_holds(j, hash)) {
        if (!j->made_directory) {
            char *dir = message_of("%s.segments", j->job->output);
            bool made = dir && (east_mkdir(dir) == 0 || errno == EEXIST);
            if (!made) {
                char msg[1024];
                snprintf(msg, sizeof(msg), "cannot create %s: %s", dir ? dir : j->job->output,
                         dir ? strerror(errno) : "out of memory");
                east_builtin_error(msg);
            }
            free(dir);
            if (!made) return false;
            j->made_directory = true;
        }
        char *path = segment_path(j->job->output, hash);
        bool wrote = path && east_unit_write_file(path, blob, len);
        if (!path) east_builtin_error("out of memory writing a segment");
        free(path);
        if (!wrote) return false;
    }
    const char *names[4];
    for (size_t i = 0; i < 4; i++)
        names[i] = j->entry_type->data.struct_.fields[i].name;
    EastValue *fields[4] = {east_string(hash), east_blob(fence, fence_len),
                            east_integer((int64_t)count), east_integer((int64_t)len)};
    EastValue *entry = east_struct_new_owned(names, fields, 4, j->entry_type);
    if (!entry) {
        for (size_t i = 0; i < 4; i++)
            if (fields[i]) east_value_release(fields[i]);
        east_builtin_error("out of memory recording a segment");
        return false;
    }
    east_array_push(j->entries, entry);
    east_value_release(entry);
    return true;
}

/* A segment of the base as it stands: named again, its file untouched. */
static bool segment_carried(void *ctx, const B2V5SegmentRef *ref)
{
    Job *j = ctx;
    const BaseSegment *segment = ref->handle;
    east_array_push(j->entries, segment->entry);
    return true;
}

/* The job's fold at one key. What it raises is the job's conflict. */
static B2V5RecutStatus fold_key(void *ctx, EastValue *key, EastValue *held, EastValue *change,
                                EastValue **after)
{
    Job *j = ctx;
    EvalResult raise;
    EastValue *result = east_unit_fold_call(j->fold, key, held, change, &raise);
    if (!result) {
        east_builtin_error(raise.error_message ? raise.error_message : "its fold failed");
        if (j->raised) eval_result_free(&j->raise);
        j->raise = raise;
        j->raised = true;
        return B2V5_RECUT_CONFLICT;
    }
    *after = result;
    return B2V5_RECUT_OK;
}

/* ================================================================== */
/*  One job's work                                                     */
/* ================================================================== */

/* Ends the unit in conflict at this job: its message in ApplyPatch's words, or
 * its fold's, with where the fold raised it. Always false. */
static bool conflict(Job *j)
{
    EastUnitPatchOutcome *outcome = j->outcome;
    char *posted = east_builtin_get_error();
    free(outcome->message);
    outcome->status = EAST_UNIT_PATCH_CONFLICT;
    outcome->job = (int64_t)j->index;
    outcome->message = posted ? posted : strdup("its ops do not apply to its base");
    if (j->raised && j->raise.num_locations > 0) {
        outcome->locations = calloc(j->raise.num_locations, sizeof(*outcome->locations));
        for (size_t i = 0; outcome->locations && i < j->raise.num_locations; i++) {
            const char *filename = j->raise.locations[i].filename;
            outcome->locations[i].filename = strdup(filename ? filename : "");
            outcome->locations[i].line = j->raise.locations[i].line;
            outcome->locations[i].column = j->raise.locations[i].column;
        }
        if (outcome->locations) outcome->num_locations = j->raise.num_locations;
    }
    return false;
}

/* The result's manifest, encoded: the base's rule and header, under the type
 * as every runtime names it, and the result's entries. */
static ByteBuffer *encode_manifest(Job *j)
{
    EastType *manifest_type = east_beast2_manifest_type();
    EastValue *type_value = east_type_to_value(j->type);
    EastValue *canonical = type_value ? east_type_value_normalize(type_value) : NULL;
    if (type_value) east_value_release(type_value);
    if (!canonical) {
        east_builtin_error("out of memory writing a manifest");
        return NULL;
    }
    EastValue *rule = east_struct_get_field_idx(j->manifest, MANIFEST_RULE);
    EastValue *header = east_struct_get_field_idx(j->manifest, MANIFEST_HEADER);
    east_value_retain(rule);
    east_value_retain(header);
    east_value_retain(j->entries);
    const char *names[6];
    for (size_t i = 0; i < 6; i++)
        names[i] = manifest_type->data.struct_.fields[i].name;
    EastValue *fields[6] = {east_string(EAST_BEAST2_MANIFEST_KIND),
                            east_integer(0),
                            canonical,
                            rule,
                            header,
                            j->entries};
    EastValue *manifest = east_struct_new_owned(names, fields, 6, manifest_type);
    if (!manifest) {
        for (size_t i = 0; i < 6; i++)
            if (fields[i]) east_value_release(fields[i]);
        east_builtin_error("out of memory writing a manifest");
        return NULL;
    }
    ByteBuffer *bytes = east_beast2_encode_full(manifest, manifest_type);
    east_value_release(manifest);
    return bytes;
}

/* What the time since `mark` went to. */
static void lap(uint64_t *mark, double *phase)
{
    uint64_t now = east_profile_now_ns();
    *phase += (double)(now - *mark) / 1e6;
    *mark = now;
}

/* The registries a unit's folds compile against, made at the first: the
 * builtins, and a platform that holds nothing, since a fold calls none. */
typedef struct {
    BuiltinRegistry *builtins;
    PlatformRegistry *platform;
} Registries;

static bool registries_ready(Registries *r)
{
    if (!r->builtins) {
        r->builtins = builtin_registry_new();
        if (r->builtins) east_register_all_builtins(r->builtins);
    }
    if (!r->platform) r->platform = platform_registry_new();
    return r->builtins && r->platform;
}

/* Applies one job, writing the segments it makes, and answers its manifest in
 * *manifest_out: written by the caller, once every job of the unit has done
 * its work. False with the unit's outcome set. */
static bool patch_job(Job *j, Registries *registries, uint64_t *mark, ByteBuffer **manifest_out)
{
    EastUnitPatchOutcome *outcome = j->outcome;
    if (!open_base(j)) return false;
    lap(mark, &outcome->load_ms);

    if (j->job->fold) {
        if (!registries_ready(registries)) return refuse(j, "out of memory loading its fold");
        char *refusal = NULL;
        j->fold = east_unit_fold_load(j->job->fold, j->type, registries->platform,
                                      registries->builtins, &refusal);
        if (!j->fold) {
            refuse(j, refusal ? refusal : "out of memory loading its fold");
            free(refusal);
            return false;
        }
    }
    lap(mark, &outcome->compile_ms);

    if (!open_ops(j)) return false;

    /* The ops' keys, whole and in order, before any segment of the base is
     * read: ops that do not read are refused first, and the segments they
     * land in are known together — and asked for together, of a host that
     * places segments as they are read. */
    B2V5PatchOps ops = {j, ops_next};
    size_t *landed = NULL;
    size_t num_landed = 0;
    B2V5RecutStatus status =
        b2v5_patch_landing(j->type, j->refs, j->num_base, &ops, &landed, &num_landed);
    ops_rewind(&j->ops);
    if (status != B2V5_RECUT_OK) return refuse(j, OPS_UNREADABLE);
    bool asked = true;
    for (size_t i = 0; asked && i < num_landed; i++) {
        char *path = segment_path(j->job->base, j->segments[landed[i]].hash);
        asked = path && b2v5_want_segment(path);
        if (!path) east_builtin_error("out of memory asking for a segment of the base");
        free(path);
    }
    free(landed);
    if (!asked) return refuse_posted(j, "a segment of the base could not be asked for");
    lap(mark, &outcome->load_ms);

    j->entry_type =
        east_beast2_manifest_type()->data.struct_.fields[MANIFEST_ENTRIES].type->data.element;
    j->entries = east_array_new(j->entry_type);
    if (!j->entries) return refuse(j, "out of memory writing its output");
    B2V5PatchFold fold = {j, fold_key};
    B2V5RecutSink sink = {j, segment_read, segment_release, segment_written, segment_carried};
    status =
        b2v5_patch(j->type, j->refs, j->num_base, &ops, j->fold ? &fold : NULL, &sink, true, NULL);
    lap(mark, &outcome->execute_ms);
    if (j->refusal) return refuse(j, j->refusal);
    if (status == B2V5_RECUT_CONFLICT) return conflict(j);
    if (status == B2V5_RECUT_SEGMENT) return refuse(j, SEGMENT_MISDESCRIBED);
    if (status != B2V5_RECUT_OK) return refuse_posted(j, "its ops could not be applied");

    *manifest_out = encode_manifest(j);
    if (!*manifest_out) return refuse_posted(j, "its manifest could not be written");
    return true;
}

static void job_dispose(Job *j)
{
    ops_rewind(&j->ops);
    if (j->ops.value) east_value_release(j->ops.value);
    east_unit_fold_free(j->fold);
    if (j->raised) eval_result_free(&j->raise);
    free(j->refusal);
    if (j->entries) east_value_release(j->entries);
    free(j->held);
    free(j->refs);
    free(j->segments);
    free(j->header);
    if (j->type) east_type_release(j->type);
    if (j->manifest) east_value_release(j->manifest);
}

/* ================================================================== */
/*  The unit                                                           */
/* ================================================================== */

void east_unit_patch(const EastUnit *unit, EastUnitPatchOutcome *outcome)
{
    memset(outcome, 0, sizeof(*outcome));
    outcome->status = EAST_UNIT_PATCH_OK;
    if (unit->num_platforms > 0) {
        outcome->status = EAST_UNIT_PATCH_FAILED;
        outcome->message =
            strdup("exec: patch: a patch calls no platform function, and its unit names platforms");
        return;
    }
    if (!east_type_type) east_type_of_type_init();
    uint64_t mark = east_profile_now_ns();

    ByteBuffer **manifests = unit->num_jobs ? calloc(unit->num_jobs, sizeof(*manifests)) : NULL;
    if (unit->num_jobs && !manifests) {
        outcome->status = EAST_UNIT_PATCH_FAILED;
        outcome->message = strdup("patch: out of memory");
        return;
    }
    Registries registries = {NULL, NULL};
    bool ok = true;
    for (size_t i = 0; ok && i < unit->num_jobs; i++) {
        Job job;
        memset(&job, 0, sizeof(job));
        job.index = i;
        job.job = &unit->jobs[i];
        job.outcome = outcome;
        ok = patch_job(&job, &registries, &mark, &manifests[i]);
        job_dispose(&job);
    }
    /* Every job's manifest once all have done their work, so jobs that do not
     * all succeed leave none. */
    for (size_t i = 0; ok && i < unit->num_jobs; i++) {
        ok = east_unit_write_file(unit->jobs[i].output, manifests[i]->data, manifests[i]->len);
        if (!ok) {
            outcome->status = EAST_UNIT_PATCH_FAILED;
            outcome->message = east_builtin_get_error();
        }
    }
    if (ok) lap(&mark, &outcome->output_ms);
    if (outcome->status != EAST_UNIT_PATCH_OK && !outcome->message)
        outcome->message = strdup("patch: out of memory");

    for (size_t i = 0; i < unit->num_jobs; i++)
        if (manifests[i]) byte_buffer_free(manifests[i]);
    free(manifests);
    if (registries.platform) platform_registry_free(registries.platform);
    if (registries.builtins) builtin_registry_free(registries.builtins);
}

void east_unit_patch_outcome_free(EastUnitPatchOutcome *outcome)
{
    if (!outcome) return;
    free(outcome->message);
    outcome->message = NULL;
    for (size_t i = 0; i < outcome->num_locations; i++)
        free((char *)outcome->locations[i].filename);
    free(outcome->locations);
    outcome->locations = NULL;
    outcome->num_locations = 0;
}
