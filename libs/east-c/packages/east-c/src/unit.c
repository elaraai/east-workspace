/*
 * The runner protocol — see include/east/unit.h for the contract. Shared by
 * the east-c CLI and east-py, so both read the same units and write the same
 * outputs and results.
 */

#include <east/compat.h>
#include <east/unit.h>

#include <east/arena.h>
#include <east/builtins.h>
#include <east/checked.h>
#include <east/merge.h>
#include <east/serialization.h>
#include <east/type_of_type.h>

#include "unit_files.h"
/* The run sorter's any-length switch, which a `changes` output turns on. */
#include "serialization/beast2/v5/internal_v5.h"

#include <errno.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifndef _WIN32
#include <dirent.h>
#include <unistd.h>
#endif

/* ================================================================== */
/*  The types                                                          */
/* ================================================================== */

/* The fields of each struct in TypeScript's declaration order, the order a
 * struct encodes in; a variant's cases by name. */
static const char *location_fields[3] = {"filename", "line", "column"};
static const char *failed_fields[2] = {"message", "locations"};
static const char *conflict_fields[3] = {"job", "message", "locations"};
static const char *refused_fields[2] = {"case", "message"};
static const char *timing_fields[4] = {"load", "compile", "execute", "output"};
static const char *step_fields[2] = {"timings", "unchanged"};
static const char *result_fields[3] = {"outcome", "peakBytes", "steps"};

static EastType *option_of(EastType *type)
{
    const char *names[2] = {"none", "some"};
    EastType *types[2] = {&east_null_type, type};
    return east_variant_type(names, types, 2);
}

static EastType *unit_output_type(void)
{
    const char *dict_names[2] = {"dir", "merge"};
    EastType *dict_types[2] = {&east_string_type, option_of(&east_string_type)};
    const char *fold_names[3] = {"path", "zero", "combine"};
    EastType *fold_types[3] = {&east_string_type, &east_string_type, &east_string_type};
    /* A `changes` output is a dict's fields, its entries of any length. */
    EastType *dict = east_struct_type(dict_names, dict_types, 2);
    const char *names[6] = {"array", "changes", "dict", "fold", "set", "value"};
    EastType *types[6] = {&east_string_type,
                          dict,
                          dict,
                          east_struct_type(fold_names, fold_types, 3),
                          &east_string_type,
                          &east_string_type};
    return east_variant_type(names, types, 6);
}

/* How a run unit's collection inputs are read. */
static EastType *unit_decode_type(void)
{
    const char *names[2] = {"lazy", "whole"};
    EastType *types[2] = {&east_null_type, &east_null_type};
    return east_variant_type(names, types, 2);
}

/* Where a patch job's operations are. */
static EastType *unit_patch_ops_type(void)
{
    const char *delta_names[4] = {"delta", "arm", "source", "sum"};
    EastType *delta_types[4] = {&east_string_type, &east_string_type, option_of(&east_string_type),
                                &east_boolean_type};
    const char *names[2] = {"delta", "file"};
    EastType *types[2] = {east_struct_type(delta_names, delta_types, 4), &east_string_type};
    return east_variant_type(names, types, 2);
}

EastType *east_unit_type(void)
{
    EastType *strings = east_array_type(&east_string_type);
    EastType *output = unit_output_type();
    const char *merge_names[3] = {"parts", "range", "output"};
    EastType *merge_types[3] = {strings, option_of(&east_string_type), output};
    const char *run_names[4] = {"program", "inputs", "output", "decode"};
    EastType *run_types[4] = {&east_string_type, strings, output, unit_decode_type()};
    const char *range_names[2] = {"from", "to"};
    EastType *range_types[2] = {&east_integer_type, &east_integer_type};
    const char *intake_names[4] = {"input", "type", "segments", "output"};
    EastType *intake_types[4] = {&east_string_type, &east_string_type,
                                 option_of(east_struct_type(range_names, range_types, 2)),
                                 &east_string_type};
    const char *job_names[4] = {"base", "ops", "fold", "output"};
    EastType *job_types[4] = {&east_string_type, unit_patch_ops_type(),
                              option_of(&east_string_type), &east_string_type};
    const char *patch_names[1] = {"jobs"};
    EastType *patch_types[1] = {east_array_type(east_struct_type(job_names, job_types, 4))};
    /* A step's cases, which a unit's work has too, and with them `steps`. */
    const char *work_names[5] = {"intake", "merge", "patch", "run", "steps"};
    EastType *work_types[5] = {east_struct_type(intake_names, intake_types, 4),
                               east_struct_type(merge_names, merge_types, 3),
                               east_struct_type(patch_names, patch_types, 1),
                               east_struct_type(run_names, run_types, 4), NULL};
    work_types[4] = east_array_type(east_variant_type(work_names, work_types, 4));
    const char *names[5] = {"work", "platforms", "threads", "fetch", "result"};
    EastType *types[5] = {east_variant_type(work_names, work_types, 5), strings, &east_integer_type,
                          &east_boolean_type, &east_string_type};
    return east_struct_type(names, types, 5);
}

EastType *east_unit_result_type(void)
{
    EastType *location_types[3] = {&east_string_type, &east_integer_type, &east_integer_type};
    EastType *locations = east_array_type(east_struct_type(location_fields, location_types, 3));
    EastType *conflict_types[3] = {&east_integer_type, &east_string_type, locations};
    EastType *failed_types[2] = {&east_string_type, locations};
    EastType *refused_types[2] = {&east_string_type, &east_string_type};
    const char *outcome_names[4] = {"conflict", "failed", "ok", "refused"};
    EastType *outcome_types[4] = {east_struct_type(conflict_fields, conflict_types, 3),
                                  east_struct_type(failed_fields, failed_types, 2), &east_null_type,
                                  east_struct_type(refused_fields, refused_types, 2)};
    EastType *timing_types[4] = {&east_float_type, &east_float_type, &east_float_type,
                                 &east_float_type};
    EastType *step_types[2] = {east_struct_type(timing_fields, timing_types, 4),
                               east_array_type(&east_integer_type)};
    EastType *types[3] = {east_variant_type(outcome_names, outcome_types, 4), &east_integer_type,
                          east_array_type(east_struct_type(step_fields, step_types, 2))};
    return east_struct_type(result_fields, types, 3);
}

/* ================================================================== */
/*  Files                                                              */
/* ================================================================== */

uint8_t *east_unit_read_file(const char *path, size_t *len_out)
{
    char msg[1024];
    FILE *f = east_fopen_read(path);
    if (!f) {
        snprintf(msg, sizeof(msg), "cannot read %s: %s", path, strerror(errno));
        east_builtin_error(msg);
        return NULL;
    }
    size_t cap = 4096, len = 0;
    uint8_t *data = malloc(cap);
    while (data) {
        size_t got = fread(data + len, 1, cap - len, f);
        len += got;
        if (len < cap) break;
        uint8_t *grown = realloc(data, cap * 2);
        if (!grown) {
            free(data);
            data = NULL;
            break;
        }
        data = grown;
        cap *= 2;
    }
    bool failed = ferror(f) != 0;
    fclose(f);
    if (!data || failed) {
        free(data);
        snprintf(msg, sizeof(msg), "cannot read %s", path);
        east_builtin_error(msg);
        return NULL;
    }
    *len_out = len;
    return data;
}

bool east_unit_write_file(const char *path, const uint8_t *bytes, size_t len)
{
    char msg[1024];
    FILE *f = east_fopen_write(path, "wb");
    if (!f) {
        snprintf(msg, sizeof(msg), "cannot write %s: %s", path, strerror(errno));
        east_builtin_error(msg);
        return false;
    }
    bool ok = fwrite(bytes, 1, len, f) == len;
    ok = fclose(f) == 0 && ok;
    if (!ok) {
        snprintf(msg, sizeof(msg), "failed writing %s", path);
        east_builtin_error(msg);
    }
    return ok;
}

bool east_unit_output_directory(const char *dir)
{
    char msg[1024];
    if (east_mkdir(dir) != 0 && errno != EEXIST) {
        snprintf(msg, sizeof(msg), "exec: cannot create the output directory %s: %s", dir,
                 strerror(errno));
        east_builtin_error(msg);
        return false;
    }
    DIR *d = opendir(dir);
    if (!d) {
        snprintf(msg, sizeof(msg), "exec: cannot read the output directory %s", dir);
        east_builtin_error(msg);
        return false;
    }
    bool empty = true;
    struct dirent *entry;
    while (empty && (entry = readdir(d)) != NULL)
        empty = strcmp(entry->d_name, ".") == 0 || strcmp(entry->d_name, "..") == 0;
    closedir(d);
    if (!empty) {
        snprintf(msg, sizeof(msg), "exec: the output directory %s is not empty", dir);
        east_builtin_error(msg);
    }
    return empty;
}

bool east_unit_move_manifest(const char *from, const char *to)
{
    char *objects = east_strfmt("%s.segments", from);
    char *placed = east_strfmt("%s.segments", to);
    bool ok = objects && placed && rename(objects, placed) == 0 && rename(from, to) == 0;
    if (!ok) {
        char msg[1024];
        snprintf(msg, sizeof(msg), "cannot move %s to %s: %s", from, to, strerror(errno));
        east_builtin_error(msg);
    }
    east_free(objects);
    east_free(placed);
    return ok;
}

void east_unit_remove(const char *path)
{
    struct stat st;
#ifdef _WIN32
    if (stat(path, &st) != 0) return;
#else
    if (lstat(path, &st) != 0) return;
#endif
    if (!S_ISDIR(st.st_mode)) {
        (void)unlink(path);
        return;
    }
    /* A directory whose entries go while it is read may be read past some of
     * them, so it is read again until it is empty. */
    for (int pass = 0; pass < 8 && rmdir(path) != 0; pass++) {
        DIR *d = opendir(path);
        if (!d) return;
        struct dirent *entry;
        while ((entry = readdir(d)) != NULL) {
            if (strcmp(entry->d_name, ".") == 0 || strcmp(entry->d_name, "..") == 0) continue;
            size_t need = strlen(path) + 1 + strlen(entry->d_name) + 1;
            char *inner = malloc(need);
            if (!inner) break;
            snprintf(inner, need, "%s/%s", path, entry->d_name);
            east_unit_remove(inner);
            free(inner);
        }
        closedir(d);
    }
}

/* Whether `path` is absolute: a leading slash, and on Windows a leading
 * backslash or a drive. */
static bool path_is_absolute(const char *path, size_t len)
{
    if (len > 0 && path[0] == '/') return true;
#ifdef _WIN32
    if (len > 0 && path[0] == '\\') return true;
    if (len > 1 && path[1] == ':') return true;
#endif
    return false;
}

/* `path` (a String value) resolved against `base`, the unit file's
 * directory: itself when absolute. Allocated; NULL on OOM. */
static char *resolve_path(const char *base, const EastValue *path)
{
    const char *p = path->data.string.data;
    size_t len = path->data.string.len;
    if (path_is_absolute(p, len) || base[0] == '\0') return strdup(p);
    size_t need = strlen(base) + 1 + len + 1;
    char *out = malloc(need);
    if (out) snprintf(out, need, "%s/%s", base, p);
    return out;
}

/* The directory holding `path`: everything before its last separator, or ""
 * when it names a file in the working directory. Allocated; NULL on OOM. */
static char *directory_of(const char *path)
{
    const char *slash = strrchr(path, '/');
#ifdef _WIN32
    const char *backslash = strrchr(path, '\\');
    if (!slash || (backslash && backslash > slash)) slash = backslash;
#endif
    if (!slash) return strdup("");
    size_t len = slash == path ? 1 : (size_t)(slash - path);
    char *out = malloc(len + 1);
    if (out) {
        memcpy(out, path, len);
        out[len] = '\0';
    }
    return out;
}

/* ================================================================== */
/*  Reading a unit                                                     */
/* ================================================================== */

static char *resolve_option(const char *base, EastValue *option, bool *oom)
{
    if (strcmp(east_variant_case_name(option), "some") != 0) return NULL;
    char *path = resolve_path(base, option->data.variant.value);
    if (!path) *oom = true;
    return path;
}

/* Frees what a step holds. */
static void step_dispose(EastUnitStep *step)
{
    for (size_t i = 0; i < step->num_jobs; i++) {
        free(step->jobs[i].base);
        free(step->jobs[i].ops);
        free(step->jobs[i].delta);
        free(step->jobs[i].arm);
        free(step->jobs[i].source);
        free(step->jobs[i].fold);
        free(step->jobs[i].output);
    }
    free(step->jobs);
    free(step->program);
    /* A step read part-way holds what it got: an array the read could not
     * allocate is NULL, whatever count it was to hold. */
    for (size_t i = 0; step->inputs && i < step->num_inputs; i++)
        free(step->inputs[i]);
    free(step->inputs);
    free(step->range);
    free(step->type);
    free(step->output.path);
    free(step->output.merge);
    free(step->output.zero);
    free(step->output.combine);
}

void east_unit_free(EastUnit *unit)
{
    if (!unit) return;
    for (size_t i = 0; i < unit->num_steps; i++)
        step_dispose(&unit->steps[i]);
    free(unit->steps);
    for (size_t i = 0; unit->platforms && i < unit->num_platforms; i++)
        free(unit->platforms[i]);
    free(unit->platforms);
    free(unit->result);
    free(unit);
}

/* Reads an intake's work: the delivery as its one input, the type file, the
 * range, and the manifest directory as a value output. False on OOM. */
static bool intake_fields(EastUnitStep *step, EastValue *body, const char *base)
{
    step->inputs = calloc(1, sizeof(char *));
    if (!step->inputs) return false;
    step->num_inputs = 1;
    step->inputs[0] = resolve_path(base, east_struct_get_field_idx(body, 0));
    step->type = resolve_path(base, east_struct_get_field_idx(body, 1));
    EastValue *segments = east_struct_get_field_idx(body, 2);
    if (strcmp(east_variant_case_name(segments), "some") == 0) {
        EastValue *range = segments->data.variant.value;
        step->has_segments = true;
        step->segments_from = east_struct_get_field_idx(range, 0)->data.integer;
        step->segments_to = east_struct_get_field_idx(range, 1)->data.integer;
    }
    step->output.kind = EAST_UNIT_VALUE;
    step->output.path = resolve_path(base, east_struct_get_field_idx(body, 3));
    return step->inputs[0] && step->type && step->output.path;
}

/* Reads where a patch job's ops are: a file, or an arm of a delta. False on
 * OOM. */
static bool ops_fields(EastUnitPatchJob *job, EastValue *ops, const char *base)
{
    EastValue *body = ops->data.variant.value;
    if (strcmp(east_variant_case_name(ops), "file") == 0) {
        job->ops = resolve_path(base, body);
        return job->ops != NULL;
    }
    EastValue *source = east_struct_get_field_idx(body, 2);
    bool some = strcmp(east_variant_case_name(source), "some") == 0;
    job->delta = resolve_path(base, east_struct_get_field_idx(body, 0));
    job->arm = strdup(east_struct_get_field_idx(body, 1)->data.string.data);
    if (some) job->source = strdup(source->data.variant.value->data.string.data);
    job->sum = east_struct_get_field_idx(body, 3)->data.boolean;
    return job->delta && job->arm && (!some || job->source);
}

/* Reads a patch's jobs. False on OOM. */
static bool patch_fields(EastUnitStep *step, EastValue *body, const char *base)
{
    EastValue *jobs = east_struct_get_field_idx(body, 0);
    size_t n = jobs->data.array.len;
    step->jobs = calloc(n ? n : 1, sizeof(EastUnitPatchJob));
    if (!step->jobs) return false;
    step->num_jobs = n;
    bool oom = false;
    for (size_t i = 0; i < n; i++) {
        EastValue *job = jobs->data.array.items[i];
        EastUnitPatchJob *j = &step->jobs[i];
        j->base = resolve_path(base, east_struct_get_field_idx(job, 0));
        oom = !ops_fields(j, east_struct_get_field_idx(job, 1), base) || oom;
        j->fold = resolve_option(base, east_struct_get_field_idx(job, 2), &oom);
        j->output = resolve_path(base, east_struct_get_field_idx(job, 3));
        oom = oom || !j->base || !j->output;
    }
    return !oom;
}

/* Reads a run's or a merge's inputs — a run's parameters, a merge's parts —
 * and its output. False on OOM. */
static bool program_fields(EastUnitStep *step, EastValue *body, const char *base)
{
    bool oom = false;
    EastValue *inputs = east_struct_get_field_idx(body, step->kind == EAST_UNIT_MERGE ? 0 : 1);
    size_t num_inputs = inputs->data.array.len;
    step->inputs = calloc(num_inputs ? num_inputs : 1, sizeof(char *));
    oom = !step->inputs;
    if (!oom) step->num_inputs = num_inputs;
    for (size_t i = 0; !oom && i < step->num_inputs; i++) {
        step->inputs[i] = resolve_path(base, inputs->data.array.items[i]);
        oom = !step->inputs[i];
    }

    EastValue *output = east_struct_get_field_idx(body, 2);
    const char *kind = east_variant_case_name(output);
    EastValue *payload = output->data.variant.value;
    bool changes = strcmp(kind, "changes") == 0;
    if (changes || strcmp(kind, "dict") == 0) {
        step->output.kind = EAST_UNIT_DICT;
        step->output.changes = changes;
        step->output.path = resolve_path(base, east_struct_get_field_idx(payload, 0));
        step->output.merge = resolve_option(base, east_struct_get_field_idx(payload, 1), &oom);
    } else if (strcmp(kind, "fold") == 0) {
        step->output.kind = EAST_UNIT_FOLD;
        step->output.path = resolve_path(base, east_struct_get_field_idx(payload, 0));
        step->output.zero = resolve_path(base, east_struct_get_field_idx(payload, 1));
        step->output.combine = resolve_path(base, east_struct_get_field_idx(payload, 2));
        oom = oom || !step->output.zero || !step->output.combine;
    } else {
        step->output.kind = strcmp(kind, "array") == 0 ? EAST_UNIT_ARRAY
                            : strcmp(kind, "set") == 0 ? EAST_UNIT_SET
                                                       : EAST_UNIT_VALUE;
        step->output.path = resolve_path(base, payload);
    }
    return !oom && step->output.path;
}

/* Reads one step: a run, a merge, an intake or a patch. False on OOM. */
static bool step_fields_read(EastUnitStep *step, EastValue *work, const char *base)
{
    const char *kind = east_variant_case_name(work);
    EastValue *body = work->data.variant.value;
    if (strcmp(kind, "intake") == 0) {
        step->kind = EAST_UNIT_INTAKE;
        return intake_fields(step, body, base);
    }
    if (strcmp(kind, "patch") == 0) {
        step->kind = EAST_UNIT_PATCH;
        return patch_fields(step, body, base);
    }
    bool oom = false;
    if (strcmp(kind, "merge") == 0) {
        step->kind = EAST_UNIT_MERGE;
        step->range = resolve_option(base, east_struct_get_field_idx(body, 1), &oom);
    } else {
        step->kind = EAST_UNIT_RUN;
        step->program = resolve_path(base, east_struct_get_field_idx(body, 0));
        oom = !step->program;
        step->whole =
            strcmp(east_variant_case_name(east_struct_get_field_idx(body, 3)), "whole") == 0;
    }
    return program_fields(step, body, base) && !oom;
}

/* Reads a unit's work: the one step it is, or each of its `steps`. False on
 * OOM. */
static bool work_fields(EastUnit *unit, EastValue *work, const char *base)
{
    EastValue *steps =
        strcmp(east_variant_case_name(work), "steps") == 0 ? work->data.variant.value : NULL;
    size_t n = steps ? steps->data.array.len : 1;
    unit->steps = calloc(n ? n : 1, sizeof(EastUnitStep));
    if (!unit->steps) return false;
    unit->num_steps = n;
    bool ok = true;
    for (size_t i = 0; ok && i < n; i++)
        ok = step_fields_read(&unit->steps[i], steps ? steps->data.array.items[i] : work, base);
    return ok;
}

/* Reads the unit's fields out of its decoded value. False on OOM. */
static bool unit_fields(EastUnit *unit, EastValue *value, const char *base)
{
    bool oom = !work_fields(unit, east_struct_get_field_idx(value, 0), base);

    EastValue *platforms = east_struct_get_field_idx(value, 1);
    size_t num_platforms = platforms->data.array.len;
    unit->platforms = calloc(num_platforms ? num_platforms : 1, sizeof(char *));
    oom = oom || !unit->platforms;
    if (unit->platforms) unit->num_platforms = num_platforms;
    for (size_t i = 0; !oom && i < unit->num_platforms; i++) {
        unit->platforms[i] = strdup(platforms->data.array.items[i]->data.string.data);
        oom = !unit->platforms[i];
    }
    unit->threads = east_struct_get_field_idx(value, 2)->data.integer;
    unit->fetch = east_struct_get_field_idx(value, 3)->data.boolean;
    unit->result = resolve_path(base, east_struct_get_field_idx(value, 4));
    return !oom && unit->result;
}

EastUnit *east_unit_read(const char *path)
{
    size_t len = 0;
    uint8_t *data = east_unit_read_file(path, &len);
    if (!data) return NULL;
    EastValue *value = east_beast2_decode_full(data, len, east_unit_type());
    free(data);
    if (!value) {
        char *specific = east_builtin_get_error();
        size_t need = strlen(path) + (specific ? strlen(specific) : 0) + 64;
        char *msg = malloc(need);
        if (msg) {
            snprintf(msg, need, "%s does not hold a unit: %s", path,
                     specific ? specific : "it does not decode");
            east_builtin_error(msg);
        } else {
            east_builtin_error("the unit does not decode");
        }
        free(msg);
        free(specific);
        return NULL;
    }
    EastUnit *unit = calloc(1, sizeof(*unit));
    char *base = directory_of(path);
    bool ok = unit && base && unit_fields(unit, value, base);
    free(base);
    east_value_release(value);
    if (!ok) {
        east_unit_free(unit);
        east_builtin_error("out of memory reading a unit");
        return NULL;
    }
    return unit;
}

const char *east_unit_refusal(const EastUnit *unit)
{
    if (unit->num_steps == 0) return "exec: a unit does at least one step, and its steps are none";
    if (unit->num_platforms == 0) return NULL;
    for (size_t i = 0; i < unit->num_steps; i++)
        if (unit->steps[i].kind != EAST_UNIT_PATCH) return NULL;
    return "exec: patch: a patch calls no platform function, and its unit names platforms";
}

/* ================================================================== */
/*  Writing a result                                                   */
/* ================================================================== */

/* A struct of `type` owning `fields` (east_struct_new_owned), or NULL — with
 * every field released — when a field is NULL or the struct cannot be had:
 * a part that could not be made is never encoded, and none leaks. */
static EastValue *owned_struct(const char **names, EastValue **fields, size_t n, EastType *type)
{
    bool whole = type != NULL;
    for (size_t i = 0; i < n; i++)
        whole = whole && fields[i];
    EastValue *s = whole ? east_struct_new_owned(names, fields, n, type) : NULL;
    if (!s)
        for (size_t i = 0; i < n; i++)
            east_value_release(fields[i]);
    return s;
}

/* The case `name` of `type` holding `payload`, whose reference it takes;
 * NULL when payload is NULL or memory cannot be had. */
static EastValue *owned_case(const char *name, EastValue *payload, EastType *type)
{
    EastValue *v = payload ? east_variant_new(name, payload, type) : NULL;
    east_value_release(payload);
    return v;
}

/* Adds `item`, whose reference it takes, to the end of `*array`; an item that
 * is NULL, or that cannot be added, leaves `*array` NULL. */
static void push_owned(EastValue **array, EastValue *item)
{
    size_t len = *array ? east_array_len(*array) : 0;
    if (*array && item) east_array_push(*array, item);
    if (*array && (!item || east_array_len(*array) != len + 1)) {
        east_value_release(*array);
        *array = NULL;
    }
    east_value_release(item);
}

/* A failure's or a conflict's locations, as an Array of `type`; NULL when
 * memory cannot be had. */
static EastValue *locations_value(const EastUnitResult *result, EastType *type)
{
    EastValue *locations = east_array_new(type);
    for (size_t i = 0; locations && i < result->num_locations; i++) {
        const EastUnitLocation *l = &result->locations[i];
        EastValue *fields[3] = {east_string(l->filename), east_integer(l->line),
                                east_integer(l->column)};
        push_owned(&locations, owned_struct(location_fields, fields, 3, type));
    }
    return locations;
}

/* How the unit ended, as the case of `type` that says so; NULL when memory
 * cannot be had: a part that could not be made leaves the whole NULL, and
 * nothing of it held (owned_struct). */
static EastValue *outcome_value(const EastUnitResult *result, EastType *type)
{
    static const char *cases[4] = {"ok", "failed", "conflict", "refused"};
    const char *name = cases[result->outcome];
    if (result->outcome == EAST_UNIT_OK) return east_variant_new(name, east_null(), type);
    EastType *body = type->data.variant.cases[east_variant_type_case_idx(type, name)].type;
    EastValue *message = east_error_string(result->message ? result->message : "");
    if (result->outcome == EAST_UNIT_REFUSED) {
        EastValue *fields[2] = {east_string(result->refusal ? result->refusal : ""), message};
        return owned_case(name, owned_struct(refused_fields, fields, 2, body), type);
    }
    /* A conflict and a failure hold the same message and locations; a conflict
     * says its job first. */
    if (result->outcome == EAST_UNIT_CONFLICT) {
        EastType *location = body->data.struct_.fields[2].type->data.element;
        EastValue *fields[3] = {east_integer(result->job), message,
                                locations_value(result, location)};
        return owned_case(name, owned_struct(conflict_fields, fields, 3, body), type);
    }
    EastType *location = body->data.struct_.fields[1].type->data.element;
    EastValue *fields[2] = {message, locations_value(result, location)};
    return owned_case(name, owned_struct(failed_fields, fields, 2, body), type);
}

/* What one step came to, as a struct of `type`; NULL when memory cannot be
 * had. */
static EastValue *step_value(const EastUnitStepResult *step, EastType *type)
{
    EastValue *timings[4] = {east_float(step->load_ms), east_float(step->compile_ms),
                             east_float(step->execute_ms), east_float(step->output_ms)};
    EastValue *unchanged = east_array_new(&east_integer_type);
    for (size_t i = 0; unchanged && i < step->num_unchanged; i++)
        push_owned(&unchanged, east_integer((int64_t)step->unchanged[i]));
    EastValue *fields[2] = {
        owned_struct(timing_fields, timings, 4, type->data.struct_.fields[0].type), unchanged};
    return owned_struct(step_fields, fields, 2, type);
}

bool east_unit_write_result(const char *path, const EastUnitResult *result)
{
    EastType *type = east_unit_result_type();
    if (!type) {
        east_builtin_error("out of memory writing a result");
        return false;
    }
    EastType *step_type = type->data.struct_.fields[2].type->data.element;
    EastValue *steps = east_array_new(step_type);
    for (size_t i = 0; steps && i < result->num_steps; i++)
        push_owned(&steps, step_value(&result->steps[i], step_type));
    EastValue *fields[3] = {outcome_value(result, type->data.struct_.fields[0].type),
                            east_integer((int64_t)result->peak_bytes), steps};
    EastValue *value = owned_struct(result_fields, fields, 3, type);
    ByteBuffer *bytes = value ? east_beast2_encode_full(value, type) : NULL;
    if (value) east_value_release(value);
    if (!bytes) {
        east_builtin_error("out of memory writing a result");
        return false;
    }
    bool ok = east_unit_write_file(path, bytes->data, bytes->len);
    byte_buffer_free(bytes);
    return ok;
}

/* ================================================================== */
/*  Writing an output                                                  */
/* ================================================================== */

bool east_unit_write_value(const char *path, EastValue *value, EastType *type,
                           EastSourceMap *source_map)
{
    if (value && value->kind == EAST_VAL_PAGED) {
        value = east_paged_hydrated(value);
        if (!value) return false;
    }
    if (type->kind == EAST_TYPE_ARRAY || type->kind == EAST_TYPE_SET ||
        type->kind == EAST_TYPE_DICT)
        return east_beast2_write_manifest_dir_with_source_map(
            value, type, EAST_BEAST2_CODEC_DEFLATE, path,
            east_type_holds_function(type) ? source_map : NULL);
    ByteBuffer *bytes = east_beast2_encode_full(value, type);
    if (!bytes) return false;
    bool ok = east_unit_write_file(path, bytes->data, bytes->len);
    byte_buffer_free(bytes);
    return ok;
}

struct EastUnitSink {
    EastUnitOutputKind kind;
    EastType *type;              /* value and fold: the value's type; else the collection's */
    EastSourceMap *sm;           /* one reference: the program's map, or NULL */
    char *path;                  /* value and fold: the output file; else its directory */
    Beast2ManifestWriter *array; /* array: <dir>/0.beast2 */
    Beast2RunSorter *sorter;     /* set and dict */
    size_t kept;                 /* set and dict: the runs kept in <dir>.runs/ */
    EastCompiledFn *merge;       /* dict: borrowed; NULL refuses a key emitted again */
    bool changes;                /* dict: its entries are of any length */
    EastCompiledFn *combine;     /* fold: borrowed */
    EastValue *acc;              /* fold: owned */
};

void east_unit_sink_free(EastUnitSink *s)
{
    if (!s) return;
    free(s->path);
    east_beast2_manifest_writer_free(s->array);
    east_beast2_run_sorter_free(s->sorter);
    if (s->acc) east_value_release(s->acc);
    east_source_map_release(s->sm);
    free(s);
}

/* Posts the refusal of an emit parameter that does not fit the kind. */
static void emit_parameter_error(const char *kind, size_t arity, EastType *type)
{
    char *printed = type ? east_print_type(type) : NULL;
    char msg[1024];
    snprintf(msg, sizeof(msg),
             "exec: a %s output is emitted: the program's trailing parameter must be emit, a "
             "function of %zu argument%s, got %s",
             kind, arity, arity == 1 ? "" : "s", printed ? printed : "nothing");
    free(printed);
    east_builtin_error(msg);
}

/* `text` with `suffix` after it, allocated; NULL with the message posted on
 * OOM. */
static char *path_with(const char *text, const char *suffix)
{
    size_t need = strlen(text) + strlen(suffix) + 1;
    char *path = malloc(need);
    if (path)
        snprintf(path, need, "%s%s", text, suffix);
    else
        east_builtin_error("exec: out of memory writing the output");
    return path;
}

/* The one part an array, a set or a dict is written as. */
#define PART "/0.beast2"

/* Where a set's or a dict's run goes: where the output's part does, when it is
 * known to be the only one as it begins, and else in <dir>.runs/, made at the
 * first, to be merged into the part. NULL with the message posted. */
static char *run_place(void *ctx, size_t run, bool last)
{
    EastUnitSink *s = ctx;
    if (run == 0 && last) return path_with(s->path, PART);
    char *dir = path_with(s->path, ".runs");
    bool ok = dir && (run > 0 || east_unit_output_directory(dir));
    char name[32];
    snprintf(name, sizeof(name), "/0-%zu.beast2", run);
    char *path = ok ? path_with(dir, name) : NULL;
    free(dir);
    if (path) s->kept++;
    return path;
}

EastUnitSink *east_unit_sink_new(const EastUnitOutput *output, EastType *type,
                                 EastCompiledFn *merge_fn, EastCompiledFn *combine_fn,
                                 EastValue *zero, EastSourceMap *source_map)
{
    static const char *kinds[5] = {"value", "array", "set", "dict", "fold"};
    EastUnitSink *s = calloc(1, sizeof(*s));
    if (!s) {
        east_builtin_error("exec: out of memory opening the output");
        return NULL;
    }
    s->kind = output->kind;
    s->sm = source_map;
    east_source_map_retain(source_map);
    s->path = strdup(output->path);
    if (!s->path) {
        east_builtin_error("exec: out of memory opening the output");
        east_unit_sink_free(s);
        return NULL;
    }
    if (output->kind == EAST_UNIT_VALUE) {
        s->type = type;
        return s;
    }
    size_t arity = output->kind == EAST_UNIT_DICT ? 2 : 1;
    if (!type || type->kind != EAST_TYPE_FUNCTION || type->data.function.num_inputs != arity) {
        emit_parameter_error(output->changes ? "changes" : kinds[output->kind], arity, type);
        east_unit_sink_free(s);
        return NULL;
    }
    EastType *element = type->data.function.inputs[0];
    switch (output->kind) {
    case EAST_UNIT_ARRAY: {
        char *path = east_unit_output_directory(s->path) ? path_with(s->path, PART) : NULL;
        s->type = east_array_type(element);
        s->array = path ? east_beast2_manifest_writer_new_dir_with_source_map(
                              s->type, EAST_BEAST2_CODEC_DEFLATE, path,
                              east_type_holds_function(s->type) ? source_map : NULL)
                        : NULL;
        free(path);
        if (!s->array) {
            east_unit_sink_free(s);
            return NULL;
        }
        /* Frames deflate on a pool the unit's grant sizes (east_set_thread_limit):
         * one thread frames inline. */
        east_beast2_manifest_writer_set_parallel(s->array, true);
        return s;
    }
    case EAST_UNIT_SET:
    case EAST_UNIT_DICT: {
        s->type = output->kind == EAST_UNIT_SET
                      ? east_set_type(element)
                      : east_dict_type(element, type->data.function.inputs[1]);
        s->merge = merge_fn;
        s->changes = output->changes;
        Beast2RunPlaces places = {s, run_place};
        s->sorter =
            east_unit_output_directory(s->path)
                ? east_beast2_run_sorter_new_dirs(s->type, EAST_BEAST2_CODEC_DEFLATE, &places,
                                                  merge_fn, output->kind == EAST_UNIT_SET)
                : NULL;
        if (!s->sorter) {
            east_unit_sink_free(s);
            return NULL;
        }
        east_beast2_run_sorter_set_parallel(s->sorter, true);
        b2v5_run_sorter_set_any_length(s->sorter, s->changes);
        if (east_type_holds_function(s->type))
            east_beast2_run_sorter_set_source_map(s->sorter, source_map);
        return s;
    }
    default: {
        EastType *t = combine_fn ? combine_fn->fn_type : NULL;
        if (!t || t->kind != EAST_TYPE_FUNCTION || t->data.function.num_inputs != 2 ||
            !east_type_equal(t->data.function.inputs[0], element) ||
            !east_type_equal(t->data.function.inputs[1], element) ||
            !east_type_equal(t->data.function.output, element) || !zero) {
            char *printed_t = east_print_type(element);
            char *printed = t ? east_print_type(t) : NULL;
            char msg[1024];
            snprintf(msg, sizeof(msg),
                     "exec: combine: expected a function (T, T) -> T (T = %s), got %s",
                     printed_t ? printed_t : "?", printed ? printed : "nothing");
            free(printed_t);
            free(printed);
            east_builtin_error(msg);
            east_unit_sink_free(s);
            return NULL;
        }
        s->type = element;
        s->combine = combine_fn;
        east_value_retain(zero);
        s->acc = zero;
        return s;
    }
    }
}

static EvalResult unit_sink_invoke(EastCompiledFn *self, EastValue **args, size_t n_args)
{
    EastUnitSink *s = (EastUnitSink *)self->invoke_userdata;
    size_t expected = s->kind == EAST_UNIT_DICT ? 2 : 1;
    if (n_args != expected || !args[0] || (expected == 2 && !args[1]))
        return eval_error("emit called with the wrong number of arguments");
    bool ok;
    switch (s->kind) {
    case EAST_UNIT_ARRAY:
        ok = east_beast2_manifest_writer_add(s->array, args[0]);
        break;
    case EAST_UNIT_SET:
        ok = east_beast2_run_sorter_add(s->sorter, args[0]);
        break;
    case EAST_UNIT_DICT:
        ok = east_beast2_run_sorter_add_pair(s->sorter, args[0], args[1]);
        break;
    default: {
        EastValue *fold_args[2] = {s->acc, args[0]};
        EvalResult r = east_call(s->combine, fold_args, 2);
        if (r.status == EVAL_ERROR) return r;
        east_value_release(s->acc);
        s->acc = r.value; /* the result's reference */
        eval_result_free(&r);
        return eval_ok(east_null());
    }
    }
    if (!ok) {
        char *specific = east_builtin_get_error();
        EvalResult r = eval_error(specific ? specific : "emit: failed to write the output");
        free(specific);
        return r;
    }
    return eval_ok(east_null());
}

EastValue *east_unit_sink_function(EastUnitSink *s, EastType *fn_type)
{
    if (!s || s->kind == EAST_UNIT_VALUE) return NULL;
    return east_foreign_function(unit_sink_invoke, s, NULL, fn_type);
}

/* Writes the empty collection as the output's part: what a program that
 * emitted nothing leaves. False with the message posted. */
static bool write_empty_part(EastUnitSink *s)
{
    char *path = path_with(s->path, PART);
    Beast2ManifestWriter *w = path ? east_beast2_manifest_writer_new_dir_with_source_map(
                                         s->type, EAST_BEAST2_CODEC_DEFLATE, path,
                                         east_type_holds_function(s->type) ? s->sm : NULL)
                                   : NULL;
    free(path);
    bool ok = w && east_beast2_manifest_writer_finish(w);
    east_beast2_manifest_writer_free(w);
    return ok;
}

/* Merges the runs kept in <dir>.runs/ into the output's part, in the order they
 * began, and removes them: one alone is moved there. False with the message
 * posted. */
static bool merge_kept_runs(EastUnitSink *s)
{
    char *runs_dir = path_with(s->path, ".runs");
    char *part = path_with(s->path, PART);
    char **runs = calloc(s->kept, sizeof(*runs));
    bool ok = runs_dir && part && runs;
    for (size_t i = 0; ok && i < s->kept; i++) {
        char name[32];
        snprintf(name, sizeof(name), "/0-%zu.beast2", i);
        runs[i] = path_with(runs_dir, name);
        ok = runs[i] != NULL;
    }
    if (ok) {
        EastMergeConfig cfg = {
            .input_paths = (const char *const *)runs,
            .num_inputs = s->kept,
            .output_path = part,
            .output_manifest = true,
            .merge_fn = s->merge,
            .union_mode = s->kind == EAST_UNIT_SET,
            .runs_dir = runs_dir,
            .own_inputs = true,
            .any_length = s->changes,
        };
        ok = east_merge_blobs(&cfg, NULL);
    }
    for (size_t i = 0; runs && i < s->kept; i++)
        free(runs[i]);
    free(runs);
    free(part);
    free(runs_dir);
    return ok;
}

/* Writes a set's or a dict's one part: the last run where the part goes, the
 * runs before it merged into it, or the empty collection. The sorter's memory
 * is let go before a merge takes its own. False with the message posted. */
static bool finish_part(EastUnitSink *s)
{
    if (!east_beast2_run_sorter_finish(s->sorter)) return false;
    bool none = east_beast2_run_sorter_runs(s->sorter) == 0;
    east_beast2_run_sorter_free(s->sorter);
    s->sorter = NULL;
    if (none) return write_empty_part(s);
    return s->kept == 0 || merge_kept_runs(s);
}

bool east_unit_sink_finish(EastUnitSink *s, EastValue *result)
{
    switch (s->kind) {
    case EAST_UNIT_VALUE:
        return east_unit_write_value(s->path, result, s->type, s->sm);
    case EAST_UNIT_ARRAY:
        return east_beast2_manifest_writer_finish(s->array);
    case EAST_UNIT_SET:
    case EAST_UNIT_DICT:
        return finish_part(s);
    default:
        return east_unit_write_value(s->path, s->acc, s->type, s->sm);
    }
}

/* ================================================================== */
/*  Merging parts                                                      */
/* ================================================================== */

bool east_unit_merge_parts(const EastUnitStep *step, EastCompiledFn *merge_fn)
{
    if (!east_unit_output_directory(step->output.path)) return false;
    char *part = path_with(step->output.path, PART);
    char *runs_dir = path_with(step->output.path, ".runs");
    bool ok = part && runs_dir;
    if (ok) {
        EastMergeConfig cfg = {
            .input_paths = (const char *const *)step->inputs,
            .num_inputs = step->num_inputs,
            .output_path = part,
            .output_manifest = true,
            .merge_fn = merge_fn,
            .union_mode = step->output.kind == EAST_UNIT_SET,
            .range_path = step->range,
            .runs_dir = runs_dir,
            .any_length = step->output.changes,
        };
        ok = east_merge_blobs(&cfg, NULL);
    }
    free(runs_dir);
    free(part);
    return ok;
}

/* ================================================================== */
/*  Taking a delivery in                                               */
/* ================================================================== */

bool east_unit_intake(const EastUnitStep *step, EastBeast2IntakeStats *stats)
{
    if (!east_type_type) east_type_of_type_init();
    size_t len = 0;
    uint8_t *bytes = east_type_type ? east_unit_read_file(step->type, &len) : NULL;
    EastValue *declared = bytes ? east_beast2_decode_full(bytes, len, east_type_type) : NULL;
    free(bytes);
    EastType *type = declared ? east_type_from_value(declared) : NULL;
    if (declared) east_value_release(declared);
    if (!type) {
        free(east_builtin_get_error());
        east_builtin_error("exec: intake: its type file does not hold a type");
        return false;
    }
    /* Frames deflate on a pool the unit's grant sizes (east_set_thread_limit):
     * one thread frames inline. */
    bool ok =
        east_beast2_intake_file(step->inputs[0], type, step->has_segments, step->segments_from,
                                step->segments_to, step->output.path, true, stats);
    east_type_release(type);
    return ok;
}
