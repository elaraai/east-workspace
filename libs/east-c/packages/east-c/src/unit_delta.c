/*
 * A delta, as the jobs of a patch unit read it — see unit_delta.h for the
 * contract.
 */

#include <east/compat.h>

#include "unit_delta.h"
#include "unit_files.h"
#include "unit_fold.h"

#include <east/arena.h>
#include <east/builtins.h>
#include <east/checked.h>
#include <east/eval_result.h>
#include <east/serialization.h>
#include <east/type_of_type.h>

#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* Begins the name of a case that holds why a write is refused. */
#define REFUSING '$'

/* What a job that adds up changes must name. */
static const char SUM_MALFORMED[] =
    "a sum adds a fold's changes, each a struct of Integers, under keys that end in the String "
    "their source is, and names no source";

/* The manifest's fields, by their place in the struct (v5/manifest.c). */
enum { MANIFEST_LEVEL = 1, MANIFEST_TYPE = 2 };

/* The decoded segments a delta keeps. The jobs of a unit read a small delta's
 * one segment in turn, and a job reads its own changes more than once: their
 * keys, and then what they do. A larger arm is read through, and decodes each
 * segment once a reading, as a file of operations does. */
#define KEPT_SEGMENTS 4

typedef struct {
    EastValue *value; /* a reference held; NULL for none */
    size_t segment;
    uint64_t used; /* the reading that last asked for it */
} KeptSegment;

struct EastUnitDelta {
    char *path;
    EastValue *manifest;
    EastType *type;     /* the Dict's */
    EastType *keys;     /* its key's variant */
    EastType *changes;  /* its value's, of the same cases */
    EastValue *value;   /* the delta opened, frozen: made at the first read of it */
    Beast2Pages *pages; /* its pager (the value's own), or NULL for a delta decoded whole */
    KeptSegment kept[KEPT_SEGMENTS];
    uint64_t readings;
};

/* ================================================================== */
/*  Opening                                                            */
/* ================================================================== */

/* Answers a refusal: NULL, with a copy of `sentence` in *refusal_out. */
static void *refuse(char **refusal_out, const char *sentence)
{
    free(east_builtin_get_error());
    *refusal_out = strdup(sentence);
    return NULL;
}

/* The same with a formatted sentence, allocated by east_strfmt and taken. */
static void *refuse_taken(char **refusal_out, char *sentence)
{
    refuse(refusal_out, sentence ? sentence : "out of memory reading its delta");
    east_free(sentence);
    return NULL;
}

/* Whether two variants have the same cases. */
static bool same_cases(const EastType *a, const EastType *b)
{
    if (a->kind != EAST_TYPE_VARIANT || b->kind != EAST_TYPE_VARIANT) return false;
    if (a->data.variant.num_cases == 0 || a->data.variant.num_cases != b->data.variant.num_cases)
        return false;
    for (size_t i = 0; i < a->data.variant.num_cases; i++)
        if (strcmp(a->data.variant.cases[i].name, b->data.variant.cases[i].name) != 0) return false;
    return true;
}

/* Holds a delta's type to what a delta is: a Dict of variants of the same
 * cases, one that refuses holding a String. */
static bool check_type(EastUnitDelta *d, char **refusal_out)
{
    d->keys = d->type->data.dict.key;
    d->changes = d->type->data.dict.value;
    if (!same_cases(d->keys, d->changes)) {
        char *holds = east_unit_print_type(d->type);
        refuse_taken(refusal_out, east_strfmt("the delta holds %s, and a delta is a Dict of "
                                              "variants of the same cases",
                                              holds ? holds : "?"));
        free(holds);
        return false;
    }
    for (size_t i = 0; i < d->keys->data.variant.num_cases; i++) {
        const char *name = d->keys->data.variant.cases[i].name;
        if (name[0] != REFUSING || d->keys->data.variant.cases[i].type->kind == EAST_TYPE_STRING)
            continue;
        refuse_taken(refusal_out,
                     east_strfmt("the delta's case '%s' says why a write is refused, and holds no "
                                 "String",
                                 name));
        return false;
    }
    return true;
}

EastUnitDelta *east_unit_delta_open(const char *path, char **refusal_out)
{
    *refusal_out = NULL;
    size_t len = 0;
    uint8_t *data = east_unit_read_file(path, &len);
    if (!data) {
        /* In the words of the read that failed. */
        *refusal_out = east_builtin_get_error();
        return NULL;
    }
    EastUnitDelta *d = calloc(1, sizeof(*d));
    if (d) d->path = strdup(path);
    int found = d && d->path ? east_beast2_read_manifest(data, len, &d->manifest) : -1;
    free(data);
    if (!d || !d->path) {
        east_unit_delta_free(d);
        return refuse(refusal_out, "out of memory reading its delta");
    }
    EastValue *level = found == 1 ? east_struct_get_field_idx(d->manifest, MANIFEST_LEVEL) : NULL;
    if (level && level->kind == EAST_VAL_INTEGER && level->data.integer == 0)
        d->type = east_type_from_value(east_struct_get_field_idx(d->manifest, MANIFEST_TYPE));
    if (!d->type || d->type->kind != EAST_TYPE_DICT) {
        east_unit_delta_free(d);
        return refuse(refusal_out, "the delta is not a Dict's manifest");
    }
    if (!check_type(d, refusal_out)) {
        east_unit_delta_free(d);
        return NULL;
    }
    return d;
}

void east_unit_delta_free(EastUnitDelta *d)
{
    if (!d) return;
    for (size_t i = 0; i < KEPT_SEGMENTS; i++)
        if (d->kept[i].value) east_value_release(d->kept[i].value);
    if (d->value) east_value_release(d->value);
    if (d->type) east_type_release(d->type);
    if (d->manifest) east_value_release(d->manifest);
    free(d->path);
    free(d);
}

/* ================================================================== */
/*  Its segments                                                       */
/* ================================================================== */

/* Opens the delta's rows, frozen, as a file of operations opens: lazily, or
 * decoded whole where its rows hold what a pager cannot serve. */
static bool open_rows(EastUnitDelta *d)
{
    if (d->value) return true;
    d->value = east_beast2_open_manifest_dir(d->path, d->manifest, d->type, true);
    if (!d->value) {
        free(east_builtin_get_error());
        d->value = east_beast2_decode_manifest_dir(d->path, d->manifest, d->type, true);
    }
    if (!d->value) return false;
    if (d->value->kind == EAST_VAL_PAGED) d->pages = d->value->data.paged.pages;
    return true;
}

static size_t segment_count(EastUnitDelta *d)
{
    return d->pages ? east_beast2_pages_segment_count(d->pages) : east_dict_len(d->value) > 0;
}

/* Segment `i`'s first key, the caller's reference; NULL when it cannot be
 * read. */
static EastValue *segment_fence(EastUnitDelta *d, size_t i)
{
    if (d->pages) return east_beast2_pages_fence(d->pages, i);
    EastValue *key = east_dict_key_at(d->value, 0);
    if (key) east_value_retain(key);
    return key;
}

/* Segment `i`, a Dict checked against the next one's fence, the caller's
 * reference; NULL when it cannot be read. */
static EastValue *segment_read(EastUnitDelta *d, size_t i)
{
    d->readings++;
    if (!d->pages) {
        east_value_retain(d->value);
        return d->value;
    }
    KeptSegment *oldest = &d->kept[0];
    for (size_t n = 0; n < KEPT_SEGMENTS; n++) {
        KeptSegment *kept = &d->kept[n];
        if (kept->value && kept->segment == i) {
            kept->used = d->readings;
            east_value_retain(kept->value);
            return kept->value;
        }
        if (kept->used < oldest->used) oldest = kept;
    }
    EastValue *segment = east_beast2_pages_segment_disjoint(d->pages, i);
    if (!segment) return NULL;
    if (segment->kind != EAST_VAL_DICT) {
        east_value_release(segment);
        return NULL;
    }
    if (oldest->value) east_value_release(oldest->value);
    east_value_retain(segment);
    *oldest = (KeptSegment){segment, i, d->readings};
    return segment;
}

/* A run of the delta's keys: an arm's — and one source's, where the arm's keys
 * are in order of theirs. */
typedef struct {
    const char *arm;
    const char *source; /* NULL for every one */
} Run;

/* Where a key falls beside a run: below 0 before it, 0 in it, above 0 after it.
 * A variant's cases are in order of their names. */
static int run_place(const Run *run, EastValue *key)
{
    int place = strcmp(east_variant_case_name(key), run->arm);
    if (place != 0 || !run->source) return place;
    return strcmp(east_variant_case_name(key->data.variant.value), run->source);
}

/* The segments that may hold a run, [*from, *to), found by their fences. The
 * last to begin before it may end in it. False when a fence cannot be read. */
static bool run_segments(EastUnitDelta *d, const Run *run, size_t *from, size_t *to)
{
    size_t bounds[2];
    for (size_t b = 0; b < 2; b++) {
        /* The segments that begin before the run, then those that begin before
         * its end. */
        size_t lo = 0, hi = segment_count(d);
        while (lo < hi) {
            size_t mid = lo + (hi - lo) / 2;
            EastValue *fence = segment_fence(d, mid);
            if (!fence) return false;
            int place = run_place(run, fence);
            east_value_release(fence);
            if (b == 0 ? place < 0 : place <= 0)
                lo = mid + 1;
            else
                hi = mid;
        }
        bounds[b] = lo;
    }
    *from = bounds[0] > 0 ? bounds[0] - 1 : 0;
    *to = bounds[1];
    return true;
}

/* Whether the fences ascend. */
static bool fences_ascend(EastUnitDelta *d)
{
    EastValue *last = NULL;
    bool ok = true;
    for (size_t i = 0; ok && i < segment_count(d); i++) {
        EastValue *fence = segment_fence(d, i);
        ok = fence && (!last || east_value_compare(last, fence) < 0);
        if (last) east_value_release(last);
        last = fence;
    }
    if (last) east_value_release(last);
    return ok;
}

/* What the delta says first under the case `name`, allocated in *message_out,
 * which stays NULL when it holds no such case. False when a segment that may
 * hold it cannot be read. */
static bool first_refusal(EastUnitDelta *d, const char *name, char **message_out)
{
    Run run = {name, NULL};
    size_t from = 0, to = 0;
    if (!run_segments(d, &run, &from, &to)) return false;
    for (size_t i = from; !*message_out && i < to; i++) {
        EastValue *segment = segment_read(d, i);
        if (!segment) return false;
        for (size_t at = 0; !*message_out && at < east_dict_len(segment); at++) {
            EastValue *key = east_dict_key_at(segment, at);
            if (run_place(&run, key) != 0) continue;
            const EastValue *says = key->data.variant.value;
            *message_out = east_error_message(says->data.string.data, says->data.string.len);
            if (!*message_out) {
                east_value_release(segment);
                return false;
            }
        }
        east_value_release(segment);
    }
    return true;
}

bool east_unit_delta_check(EastUnitDelta *d, const char **case_out, char **message_out)
{
    *case_out = NULL;
    *message_out = NULL;
    bool ok = open_rows(d) && fences_ascend(d);
    for (size_t i = d->keys->data.variant.num_cases; ok && !*message_out && i-- > 0;) {
        const char *name = d->keys->data.variant.cases[i].name;
        if (name[0] != REFUSING) continue;
        ok = first_refusal(d, name, message_out);
        if (*message_out) *case_out = name;
    }
    if (!ok) free(east_builtin_get_error());
    return ok;
}

/* ================================================================== */
/*  An arm                                                             */
/* ================================================================== */

/* How an arm's keys say whose their changes are. */
typedef enum {
    NAMING_NONE,       /* they do not */
    NAMING_CASE,       /* by the key's own case */
    NAMING_FIELD_CASE, /* by the case of its last field `k` */
    NAMING_FIELD_TEXT, /* by that field's text */
} Naming;

/* A sum wider than an Integer, in two's complement: 2^64 changes at either end
 * of an Integer's range fit it. */
typedef struct {
    uint64_t low;
    int64_t high;
} Wide;

struct EastUnitDeltaArm {
    EastUnitDelta *delta;
    const EastUnitPatchJob *job;
    Naming naming;
    Run run;
    bool rekeyed;     /* a change's key is given with its last field null */
    bool unwrapped;   /* a change is what its operation's one case holds */
    EastType *key;    /* the keys given */
    EastType *change; /* the changes given */
    EastType *type;   /* the Dict of the two */
    size_t taken;     /* the changes the last reading to the end took */

    /* The reading. */
    bool placed;
    bool ended;
    size_t segment, end;                 /* the next segment to read, and the one past the last */
    EastValue *current;                  /* the segment in hand, a reference held */
    size_t at;                           /* its next change */
    size_t count;                        /* the changes taken so far */
    EastValue *given_key, *given_change; /* what was given, where it is made here */

    /* What a key and a sum are made from: a name and a value for each field. */
    const char **names;
    EastValue **values;

    /* A sum: the first key of the changes being added, and what they come to. */
    EastValue *adding;
    Wide *totals;
};

/* How the keys of an arm name their source, and in *sources_out the variant
 * whose cases are the ones they can name: NULL where any text is one. */
static Naming naming_of(EastType *key, EastType **sources_out)
{
    *sources_out = NULL;
    if (key->kind == EAST_TYPE_VARIANT) {
        *sources_out = key;
        return NAMING_CASE;
    }
    if (key->kind != EAST_TYPE_STRUCT || key->data.struct_.num_fields == 0) return NAMING_NONE;
    size_t last = key->data.struct_.num_fields - 1;
    if (strcmp(key->data.struct_.fields[last].name, "k") != 0) return NAMING_NONE;
    EastType *type = key->data.struct_.fields[last].type;
    if (type->kind == EAST_TYPE_VARIANT) {
        *sources_out = type;
        return NAMING_FIELD_CASE;
    }
    return type->kind == EAST_TYPE_STRING ? NAMING_FIELD_TEXT : NAMING_NONE;
}

/* Whether a change is one a fold's sum can add: a struct of Integers. */
static bool is_integers(const EastType *change)
{
    if (change->kind != EAST_TYPE_STRUCT) return false;
    for (size_t i = 0; i < change->data.struct_.num_fields; i++)
        if (change->data.struct_.fields[i].type->kind != EAST_TYPE_INTEGER) return false;
    return true;
}

/* The key type with its last field null. Interned; NULL when out of memory. */
static EastType *rekeyed_type(EastType *key)
{
    size_t n = key->data.struct_.num_fields;
    const char **names = east_alloc_array(n, sizeof(*names));
    EastType **types = east_alloc_array(n, sizeof(*types));
    EastType *type = NULL;
    if (names && types) {
        for (size_t i = 0; i < n; i++) {
            names[i] = key->data.struct_.fields[i].name;
            types[i] = i + 1 < n ? key->data.struct_.fields[i].type : &east_null_type;
        }
        type = east_struct_type(names, types, n);
    }
    east_free(names);
    east_free(types);
    return type;
}

/* Holds an arm to what its job asks of it. */
static bool check_arm(const EastUnitPatchJob *job, const EastUnitDeltaArm *arm,
                      const EastType *sources, char **refusal_out)
{
    if (job->source && arm->naming == NAMING_NONE) {
        refuse_taken(
            refusal_out,
            east_strfmt("the keys of arm '%s' do not say whose their changes are", job->arm));
        return false;
    }
    if (job->source && sources && east_variant_type_case_idx(sources, job->source) == SIZE_MAX) {
        refuse_taken(refusal_out,
                     east_strfmt("arm '%s' has no source '%s'", job->arm, job->source));
        return false;
    }
    if (job->sum && (!arm->unwrapped || !is_integers(arm->change) ||
                     arm->naming != NAMING_FIELD_TEXT || job->source)) {
        refuse(refusal_out, SUM_MALFORMED);
        return false;
    }
    return true;
}

EastUnitDeltaArm *east_unit_delta_arm(EastUnitDelta *d, const EastUnitPatchJob *job,
                                      char **refusal_out)
{
    *refusal_out = NULL;
    size_t at = job->arm[0] == REFUSING ? SIZE_MAX : east_variant_type_case_idx(d->keys, job->arm);
    if (at == SIZE_MAX)
        return refuse_taken(refusal_out, east_strfmt("the delta has no arm '%s'", job->arm));
    EastUnitDeltaArm *arm = calloc(1, sizeof(*arm));
    if (!arm) return refuse(refusal_out, "out of memory reading its delta");
    EastType *key = d->keys->data.variant.cases[at].type;
    EastType *change = d->changes->data.variant.cases[at].type;
    EastType *sources = NULL;
    arm->delta = d;
    arm->job = job;
    arm->naming = naming_of(key, &sources);
    arm->run = (Run){job->arm, arm->naming == NAMING_CASE ? job->source : NULL};
    arm->unwrapped =
        job->fold && change->kind == EAST_TYPE_VARIANT && change->data.variant.num_cases == 1;
    arm->change = arm->unwrapped ? change->data.variant.cases[0].type : change;
    if (!check_arm(job, arm, sources, refusal_out)) {
        free(arm);
        return NULL;
    }
    arm->rekeyed = arm->naming == NAMING_FIELD_TEXT && (job->sum || job->source);
    arm->key = arm->rekeyed ? rekeyed_type(key) : key;
    arm->type = arm->key ? east_dict_type(arm->key, arm->change) : NULL;
    size_t fields = arm->rekeyed ? key->data.struct_.num_fields : 0;
    size_t added = job->sum ? arm->change->data.struct_.num_fields : 0;
    size_t most = fields > added ? fields : added;
    if (most > 0) {
        arm->names = east_alloc_array(most, sizeof(*arm->names));
        arm->values = east_alloc_array(most, sizeof(*arm->values));
    }
    if (added > 0) arm->totals = east_alloc_array(added, sizeof(*arm->totals));
    if (!arm->type || (most > 0 && (!arm->names || !arm->values)) || (added > 0 && !arm->totals)) {
        east_unit_delta_arm_free(arm);
        return refuse(refusal_out, "out of memory reading its delta");
    }
    return arm;
}

/* Lets go of what the last call gave. */
static void let_go_given(EastUnitDeltaArm *arm)
{
    if (arm->given_key) east_value_release(arm->given_key);
    if (arm->given_change) east_value_release(arm->given_change);
    arm->given_key = NULL;
    arm->given_change = NULL;
}

void east_unit_delta_arm_rewind(EastUnitDeltaArm *arm)
{
    let_go_given(arm);
    if (arm->current) east_value_release(arm->current);
    if (arm->adding) east_value_release(arm->adding);
    arm->current = NULL;
    arm->adding = NULL;
    arm->placed = false;
    arm->ended = false;
    arm->at = 0;
    arm->count = 0;
}

void east_unit_delta_arm_free(EastUnitDeltaArm *arm)
{
    if (!arm) return;
    east_unit_delta_arm_rewind(arm);
    east_free(arm->names);
    east_free(arm->values);
    east_free(arm->totals);
    free(arm);
}

EastType *east_unit_delta_arm_type(const EastUnitDeltaArm *arm)
{
    return arm->type;
}

bool east_unit_delta_arms_overlap(const EastUnitDeltaArm *a, const EastUnitDeltaArm *b)
{
    return strcmp(a->job->arm, b->job->arm) == 0 &&
           (!a->job->source || !b->job->source || strcmp(a->job->source, b->job->source) == 0);
}

/* A struct's last field. */
static EastValue *last_field(EastValue *s)
{
    return s->data.struct_.field_values[s->data.struct_.num_fields - 1];
}

/* Whether a change is one of the arm's and source's, by its key. */
static bool arm_takes(const EastUnitDeltaArm *arm, EastValue *key)
{
    if (strcmp(east_variant_case_name(key), arm->job->arm) != 0) return false;
    const char *source = arm->job->source;
    if (!source) return true;
    EastValue *inner = key->data.variant.value;
    switch (arm->naming) {
    case NAMING_CASE:
        return strcmp(east_variant_case_name(inner), source) == 0;
    case NAMING_FIELD_CASE:
        return strcmp(east_variant_case_name(last_field(inner)), source) == 0;
    default: {
        const EastValue *text = last_field(inner);
        size_t len = strlen(source);
        return text->data.string.len == len && memcmp(text->data.string.data, source, len) == 0;
    }
    }
}

/* ================================================================== */
/*  Reading an arm                                                     */
/* ================================================================== */

/* The arm's and source's next change as the delta holds it, borrowed until the
 * next call. */
static EastUnitDeltaRead next_entry(EastUnitDeltaArm *arm, EastValue **key, EastValue **change)
{
    if (arm->ended) return EAST_UNIT_DELTA_END;
    if (!arm->placed) {
        if (!run_segments(arm->delta, &arm->run, &arm->segment, &arm->end))
            return EAST_UNIT_DELTA_UNREADABLE;
        arm->placed = true;
    }
    for (;;) {
        if (!arm->current) {
            if (arm->segment >= arm->end) {
                arm->ended = true;
                arm->taken = arm->count;
                return EAST_UNIT_DELTA_END;
            }
            arm->current = segment_read(arm->delta, arm->segment);
            if (!arm->current) return EAST_UNIT_DELTA_UNREADABLE;
            arm->segment++;
            arm->at = 0;
        }
        size_t len = east_dict_len(arm->current);
        while (arm->at < len) {
            EastValue *k = east_dict_key_at(arm->current, arm->at);
            EastValue *c = east_dict_val_at(arm->current, arm->at);
            arm->at++;
            if (run_place(&arm->run, k) > 0) break;
            if (!arm_takes(arm, k)) continue;
            arm->count++;
            *key = k->data.variant.value;
            *change = c->data.variant.value;
            if (arm->unwrapped) *change = (*change)->data.variant.value;
            return EAST_UNIT_DELTA_CHANGE;
        }
        east_value_release(arm->current);
        arm->current = NULL;
    }
}

/* The key with its last field null, the caller's reference; NULL when out of
 * memory. */
static EastValue *rekey(EastUnitDeltaArm *arm, EastValue *key)
{
    size_t n = key->data.struct_.num_fields;
    for (size_t i = 0; i < n; i++) {
        arm->names[i] = arm->key->data.struct_.fields[i].name;
        arm->values[i] = i + 1 < n ? key->data.struct_.field_values[i] : east_null();
    }
    return east_struct_new(arm->names, arm->values, n, arm->key);
}

/* Whether two keys differ in no field but their last. */
static bool same_but_last(EastValue *a, EastValue *b)
{
    for (size_t i = 0; i + 1 < a->data.struct_.num_fields; i++)
        if (east_value_compare(a->data.struct_.field_values[i], b->data.struct_.field_values[i]) !=
            0)
            return false;
    return true;
}

static void wide_add(Wide *total, int64_t value)
{
    uint64_t low = total->low + (uint64_t)value;
    total->high += (value < 0 ? -1 : 0) + (low < total->low ? 1 : 0);
    total->low = low;
}

/* Whether an Integer holds the total. */
static bool wide_fits(const Wide *total)
{
    return total->high == (total->low > (uint64_t)INT64_MAX ? -1 : 0);
}

/* The total in decimal digits, into `out`: at most 40 characters and a NUL. */
static void wide_print(const Wide *total, char out[48])
{
    bool negative = total->high < 0;
    uint64_t low = total->low, high = (uint64_t)total->high;
    if (negative) {
        low = ~low + 1;
        high = ~high + (low == 0 ? 1 : 0);
    }
    /* Long division by ten over 32-bit digits, the most significant first. */
    uint32_t limbs[4] = {(uint32_t)(high >> 32), (uint32_t)high, (uint32_t)(low >> 32),
                         (uint32_t)low};
    char digits[40];
    size_t n = 0;
    bool any = true;
    while (any && n < sizeof(digits)) {
        uint64_t rest = 0;
        any = false;
        for (size_t i = 0; i < 4; i++) {
            uint64_t part = (rest << 32) | limbs[i];
            limbs[i] = (uint32_t)(part / 10);
            rest = part % 10;
            any = any || limbs[i] != 0;
        }
        digits[n++] = (char)('0' + rest);
    }
    size_t at = 0;
    if (negative) out[at++] = '-';
    while (n > 0)
        out[at++] = digits[--n];
    out[at] = '\0';
}

/* Posts that a field of a sum is more than an Integer holds. */
static void overflow_error(const EastUnitDeltaArm *arm, EastValue *key, size_t field)
{
    char total[48];
    wide_print(&arm->totals[field], total);
    char *printed = east_print_value(key, arm->key);
    char *sentence =
        east_strfmt("the %s of the changes under %s come to %s, which no Integer holds",
                    arm->change->data.struct_.fields[field].name, printed ? printed : "?", total);
    east_builtin_error(sentence ? sentence : "the changes come to more than an Integer holds");
    east_free(sentence);
    free(printed);
}

/* What the changes added so far come to, as the change given: END where they
 * come to nothing. */
static EastUnitDeltaRead give_sum(EastUnitDeltaArm *arm)
{
    size_t n = arm->change->data.struct_.num_fields;
    bool nothing = true;
    for (size_t i = 0; i < n; i++)
        nothing = nothing && arm->totals[i].low == 0 && arm->totals[i].high == 0;
    if (nothing) return EAST_UNIT_DELTA_END;
    arm->given_key = rekey(arm, arm->adding);
    if (!arm->given_key) return EAST_UNIT_DELTA_UNREADABLE;
    for (size_t i = 0; i < n; i++) {
        if (wide_fits(&arm->totals[i])) continue;
        overflow_error(arm, arm->given_key, i);
        return EAST_UNIT_DELTA_OVERFLOW;
    }
    bool made = true;
    for (size_t i = 0; i < n; i++) {
        arm->names[i] = arm->change->data.struct_.fields[i].name;
        arm->values[i] = east_integer((int64_t)arm->totals[i].low);
        made = made && arm->values[i];
    }
    if (made) arm->given_change = east_struct_new_owned(arm->names, arm->values, n, arm->change);
    if (!arm->given_change) {
        for (size_t i = 0; i < n; i++)
            east_value_release(arm->values[i]);
        return EAST_UNIT_DELTA_UNREADABLE;
    }
    return EAST_UNIT_DELTA_CHANGE;
}

/* The next of what the changes that differ only in their source come to. */
static EastUnitDeltaRead next_sum(EastUnitDeltaArm *arm, EastValue **key, EastValue **change)
{
    size_t n = arm->change->data.struct_.num_fields;
    for (;;) {
        EastValue *k = NULL, *c = NULL;
        EastUnitDeltaRead read = next_entry(arm, &k, &c);
        if (read == EAST_UNIT_DELTA_UNREADABLE) return read;
        bool more = read == EAST_UNIT_DELTA_CHANGE;
        EastUnitDeltaRead given = EAST_UNIT_DELTA_END;
        if (!more || !arm->adding || !same_but_last(arm->adding, k)) {
            if (arm->adding) {
                given = give_sum(arm);
                east_value_release(arm->adding);
                arm->adding = NULL;
            }
            if (more) {
                east_value_retain(k);
                arm->adding = k;
                memset(arm->totals, 0, n * sizeof(*arm->totals));
            }
        }
        for (size_t i = 0; more && i < n; i++)
            wide_add(&arm->totals[i], c->data.struct_.field_values[i]->data.integer);
        if (given == EAST_UNIT_DELTA_CHANGE) {
            *key = arm->given_key;
            *change = arm->given_change;
        }
        if (given != EAST_UNIT_DELTA_END || !more) return given;
    }
}

EastUnitDeltaRead east_unit_delta_arm_next(EastUnitDeltaArm *arm, EastValue **key,
                                           EastValue **change)
{
    let_go_given(arm);
    if (arm->job->sum) return next_sum(arm, key, change);
    EastUnitDeltaRead read = next_entry(arm, key, change);
    if (read != EAST_UNIT_DELTA_CHANGE || !arm->rekeyed) return read;
    arm->given_key = rekey(arm, *key);
    *key = arm->given_key;
    return arm->given_key ? read : EAST_UNIT_DELTA_UNREADABLE;
}

bool east_unit_delta_untaken(EastUnitDelta *d, EastUnitDeltaArm *const *arms, size_t num_arms,
                             char **key_out)
{
    *key_out = NULL;
    size_t taken = 0;
    for (size_t i = 0; i < num_arms; i++)
        taken += arms[i]->taken;
    size_t held = d->pages ? east_beast2_pages_element_count(d->pages) : east_dict_len(d->value);
    if (taken == held) return true;
    for (size_t i = 0; !*key_out && i < segment_count(d); i++) {
        EastValue *segment = segment_read(d, i);
        if (!segment) {
            free(east_builtin_get_error());
            return false;
        }
        for (size_t at = 0; !*key_out && at < east_dict_len(segment); at++) {
            EastValue *key = east_dict_key_at(segment, at);
            bool takes = false;
            for (size_t a = 0; !takes && a < num_arms; a++)
                takes = arm_takes(arms[a], key);
            if (!takes) *key_out = east_print_value(key, d->keys);
        }
        east_value_release(segment);
    }
    return true;
}
