/*
 * A patch unit's memory does not grow with the collection it patches, nor
 * with how many operations it applies (east_unit_patch, unit_patch.c): it holds
 * the collection's manifest, one segment of the operations, the segment they
 * are landing in and the open segment of the result.
 *
 * Each case stages a collection and a patch's operations in a directory, both
 * written a row at a time, runs the unit, and holds the result's manifest to
 * the rows it must name: as many as the collection held, less the rows
 * deleted, plus the rows inserted. Then the process's peak resident memory is
 * held to the peak after the smallest case plus a fixed allowance, whatever
 * the case's size:
 *
 *   - the same few operations over a collection of a thousand rows, ten
 *     thousand, a hundred thousand and a million;
 *   - a hundred operations, ten thousand and a hundred thousand over the
 *     million rows, the last landing in every segment;
 *   - the hundred thousand twice over in one delta, as two arms of it, for two
 *     jobs over the million rows;
 *   - rows of a megabyte each, and four times as many under sixteen times the
 *     operations.
 *
 * A unit that decoded the million rows, or held every operation, would pass
 * the allowance several times over. With EAST_SCALE_TESTS set (anything but
 * 0), the collection also goes to ten million rows and the operations to a
 * million, which takes minutes and a few hundred megabytes of disk.
 *
 * What is held is what the unit holds, so the test has glibc give a large
 * block back when it is freed: left to itself glibc keeps the megabyte
 * buffers of the wide rows on its heap once it has seen one freed, and the
 * process's peak then reads about 100 MiB where the unit holds about 20 — the
 * same whatever the operations, but the allocator's doing and not the unit's.
 * macOS's allocator keeps those buffers the same way and has no such setting:
 * there the wide rows' peak reads about 50 and 80 MiB, so their cases run and
 * their results are held, but their memory is not. Every other case's is, on
 * macOS as everywhere.
 *
 * Under AddressSanitizer the cases run and their results are held, but the
 * memory is not: its shadow and its quarantine of freed memory are no measure
 * of what the unit holds.
 */

#include <east/compat.h>
#include <east/east.h>
#include <east/type_of_type.h>
#include <east/unit.h>

#ifndef _WIN32
#include <dirent.h>
#endif
#ifdef __GLIBC__
#include <malloc.h>
#endif
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#if defined(__SANITIZE_ADDRESS__)
#define UNDER_ASAN 1
#elif defined(__has_feature)
#if __has_feature(address_sanitizer)
#define UNDER_ASAN 1
#endif
#endif
#ifndef UNDER_ASAN
#define UNDER_ASAN 0
#endif

/* Whether the allocator keeps freed blocks of the wide rows past any setting
 * the test can make: macOS's (see the header). */
#ifdef __APPLE__
#define KEEPS_WIDE_BLOCKS 1
#else
#define KEEPS_WIDE_BLOCKS 0
#endif

/* A row this wide or wider is a wide row. */
#define WIDE_ROW (1024 * 1024)

/* What a case may add to the peak of the smallest: the manifests of the
 * largest collections, a few rows of the widest, and no more. */
#define ALLOWANCE_KB (48L * 1024L)

static int failures = 0;

#define CHECK(cond, ...)                                                                           \
    do {                                                                                           \
        if (!(cond)) {                                                                             \
            fprintf(stderr, "FAIL %s:%d: ", __FILE__, __LINE__);                                   \
            fprintf(stderr, __VA_ARGS__);                                                          \
            fprintf(stderr, "\n");                                                                 \
            failures++;                                                                            \
        }                                                                                          \
    } while (0)

static void *must(void *p)
{
    if (!p) {
        char *err = east_builtin_get_error();
        fprintf(stderr, "test_unit_patch_memory: %s\n", err ? err : "out of memory");
        free(err);
        exit(2);
    }
    return p;
}

static void require(bool ok, const char *what)
{
    if (ok) return;
    char *err = east_builtin_get_error();
    fprintf(stderr, "test_unit_patch_memory: %s: %s\n", what, err ? err : "no message");
    free(err);
    exit(2);
}

/* ----- the collection ------------------------------------------------------- */

static EastType *g_row;   /* Struct{note: String, qty: Integer} */
static EastType *g_table; /* Dict<String, Row> */
static EastType *g_ops;   /* Dict<String, a Dict's patch operation on a Row> */
static EastType *g_delta; /* the same operations as the arms of a delta */

/* The delta's arms, each holding every operation. */
#define NUM_ARMS 2
static char g_arms[NUM_ARMS][8] = {"again", "rows"};

/* Row j's key. Row j of the collection has an even number, so an odd one is
 * a key the collection lacks. */
static EastValue *key_of(size_t j)
{
    char text[32];
    snprintf(text, sizeof(text), "k%010zu", j);
    return must(east_string(text));
}

/* Row j's value: a note of `width` bytes, which says how wide a row is. */
static EastValue *row_of(size_t j, size_t width)
{
    char *text = must(malloc(width + 32));
    int n = snprintf(text, 32, "row %zu ", j);
    /* Bytes that differ from row to row, so a wide row is not one run. */
    for (size_t i = (size_t)n; i < width; i++)
        text[i] = (char)('a' + (i * 31 + j * 17 + (i >> 9)) % 26);
    text[width > (size_t)n ? width : (size_t)n] = '\0';
    EastValue *note = must(east_string(text));
    free(text);
    EastValue *qty = must(east_integer((int64_t)j));
    const char *names[2] = {"note", "qty"};
    EastValue *fields[2] = {note, qty};
    EastValue *row = must(east_struct_new(names, fields, 2, g_row));
    east_value_release(note);
    east_value_release(qty);
    return row;
}

/* Stages a collection of `rows` rows as a manifest directory at `path`, a row
 * at a time. */
static void stage_table(const char *path, size_t rows, size_t width)
{
    Beast2ManifestWriter *w =
        must(east_beast2_manifest_writer_new_dir(g_table, EAST_BEAST2_CODEC_DEFLATE, path));
    for (size_t i = 0; i < rows; i++) {
        EastValue *key = key_of(2 * i);
        EastValue *row = row_of(2 * i, width);
        require(east_beast2_manifest_writer_add_pair(w, key, row), "the Writer refused a row");
        east_value_release(key);
        east_value_release(row);
    }
    require(east_beast2_manifest_writer_finish(w), "the collection was not written");
    east_beast2_manifest_writer_free(w);
}

/* `value` as the case `name` of `type`, taking its reference. */
static EastValue *case_of(const char *name, EastValue *value, EastType *type)
{
    EastValue *made = must(east_variant_new(name, value, type));
    east_value_release(value);
    return made;
}

/* Stages `count` operations spread evenly over the collection's rows, as a
 * manifest directory at `path`: in turn, a row deleted and a row inserted
 * after the next. In a delta, every one of them under each of its arms. *deleted
 * and *inserted receive how many of each. */
static void stage_ops(const char *path, size_t rows, size_t count, size_t width, bool in_delta,
                      size_t *deleted, size_t *inserted)
{
    EastType *op_type = g_ops->data.dict.value;
    EastType *type = in_delta ? g_delta : g_ops;
    Beast2ManifestWriter *w =
        must(east_beast2_manifest_writer_new_dir(type, EAST_BEAST2_CODEC_DEFLATE, path));
    *deleted = *inserted = 0;
    size_t step = rows / count;
    for (size_t n = 0; n < count * (in_delta ? NUM_ARMS : 1); n++) {
        if (n % count == 0) *deleted = *inserted = 0;
        size_t i = n % count;
        size_t at = i * step;
        bool del = (i & 1) == 0;
        size_t j = del ? 2 * at : 2 * at + 1;
        EastValue *key = key_of(j);
        EastValue *row = row_of(j, width);
        EastValue *op = must(east_variant_new(del ? "delete" : "insert", row, op_type));
        if (in_delta) {
            key = case_of(g_arms[n / count], key, type->data.dict.key);
            op = case_of(g_arms[n / count], op, type->data.dict.value);
        }
        require(east_beast2_manifest_writer_add_pair(w, key, op),
                "the Writer refused an operation");
        east_value_release(op);
        east_value_release(row);
        east_value_release(key);
        *(del ? deleted : inserted) += 1;
    }
    require(east_beast2_manifest_writer_finish(w), "the operations were not written");
    east_beast2_manifest_writer_free(w);
}

/* ----- files ------------------------------------------------------------------ */

static uint8_t *read_file(const char *path, size_t *len)
{
    FILE *f = fopen(path, "rb");
    require(f != NULL, path);
    fseek(f, 0, SEEK_END);
    long size = ftell(f);
    fseek(f, 0, SEEK_SET);
    uint8_t *data = must(malloc(size > 0 ? (size_t)size : 1));
    *len = fread(data, 1, size > 0 ? (size_t)size : 0, f);
    fclose(f);
    return data;
}

/* Removes every file in a directory, and the directory. */
static void remove_dir(const char *dir)
{
    DIR *d = opendir(dir);
    if (!d) return;
    struct dirent *entry;
    while ((entry = readdir(d)) != NULL) {
        if (strcmp(entry->d_name, ".") == 0 || strcmp(entry->d_name, "..") == 0) continue;
        char path[1024];
        if (snprintf(path, sizeof(path), "%s/%s", dir, entry->d_name) < (int)sizeof(path))
            unlink(path);
    }
    closedir(d);
    rmdir(dir);
}

/* A manifest directory, removed: the manifest and its segments. */
static void remove_manifest_dir(const char *path)
{
    char segments[1024];
    snprintf(segments, sizeof(segments), "%s.segments", path);
    remove_dir(segments);
    unlink(path);
}

/* The rows a manifest names, and its segments. */
static size_t manifest_rows(const char *path, size_t *segments)
{
    size_t len = 0;
    uint8_t *bytes = read_file(path, &len);
    EastValue *manifest = NULL;
    require(east_beast2_read_manifest(bytes, len, &manifest) == 1, "a manifest does not read");
    free(bytes);
    EastValue *entries = east_struct_get_field(manifest, "entries");
    size_t rows = 0;
    *segments = east_array_len(entries);
    for (size_t i = 0; i < *segments; i++)
        rows += (size_t)east_struct_get_field(east_array_get(entries, i), "count")->data.integer;
    east_value_release(manifest);
    return rows;
}

/* ----- a case ------------------------------------------------------------------- */

/* The peak after the first case, which every later one is held to. */
static long g_first_peak_kb = 0;

/* Stages a collection of `rows` rows of `width` bytes and `count` operations,
 * patches it — from a delta, by a job for each of its arms — and holds what it
 * wrote and the memory it took. */
static void run_case(const char *root, const char *what, size_t rows, size_t count, size_t width,
                     bool in_delta)
{
    char base[600], ops[600], out[NUM_ARMS][600];
    snprintf(base, sizeof(base), "%s/base.beast2", root);
    snprintf(ops, sizeof(ops), "%s/ops.beast2", root);

    stage_table(base, rows, width);
    size_t deleted = 0;
    size_t inserted = 0;
    stage_ops(ops, rows, count, width, in_delta, &deleted, &inserted);
    size_t base_segments = 0;
    size_t base_rows = manifest_rows(base, &base_segments);
    CHECK(base_rows == rows, "%s: the collection staged names %zu rows, not %zu", what, base_rows,
          rows);

    EastUnitPatchJob jobs[NUM_ARMS];
    memset(jobs, 0, sizeof(jobs));
    size_t num_jobs = in_delta ? NUM_ARMS : 1;
    for (size_t i = 0; i < num_jobs; i++) {
        snprintf(out[i], sizeof(out[i]), "%s/out-%zu.beast2", root, i);
        jobs[i].base = base;
        jobs[i].output = out[i];
        if (in_delta) {
            jobs[i].delta = ops;
            jobs[i].arm = g_arms[i];
        } else {
            jobs[i].ops = ops;
        }
    }
    EastUnitStep step;
    memset(&step, 0, sizeof(step));
    step.kind = EAST_UNIT_PATCH;
    step.jobs = jobs;
    step.num_jobs = num_jobs;
    EastUnitPatchOutcome outcome;
    east_unit_patch(&step, &outcome);
    CHECK(outcome.outcome == EAST_UNIT_OK, "%s: the unit ended %d: %s", what, (int)outcome.outcome,
          outcome.message ? outcome.message : "no message");
    for (size_t i = 0; outcome.outcome == EAST_UNIT_OK && i < num_jobs; i++) {
        size_t out_segments = 0;
        size_t out_rows = manifest_rows(out[i], &out_segments);
        CHECK(out_rows == rows - deleted + inserted,
              "%s: job %zu's result names %zu rows, not the %zu rows less %zu deleted plus %zu "
              "inserted",
              what, i, out_rows, rows, deleted, inserted);
    }
    double seconds = outcome.execute_ms / 1000.0;
    east_unit_patch_outcome_free(&outcome);

    long peak = east_peak_rss_kb();
    if (g_first_peak_kb == 0) g_first_peak_kb = peak;
    long grown = peak - g_first_peak_kb;
    /* Not under ASan, nor a wide row's where the allocator keeps its blocks. */
    bool held = !UNDER_ASAN && !(KEEPS_WIDE_BLOCKS && width >= WIDE_ROW);
    char mark = '-';
    if (held) mark = grown <= ALLOWANCE_KB ? '+' : 'x';
    printf("[%c] %s: %zu segments, %zu operations, patched in %.2f s; peak %ld MiB, %ld MiB over "
           "the first%s\n",
           mark, what, base_segments, count, seconds, peak / 1024, grown / 1024,
           held ? "" : " (not held)");
    fflush(stdout);
    if (held)
        CHECK(grown <= ALLOWANCE_KB,
              "%s: the peak grew %ld KiB over the first case's, past the %ld KiB a case may add",
              what, grown, ALLOWANCE_KB);

    remove_manifest_dir(base);
    remove_manifest_dir(ops);
    for (size_t i = 0; i < num_jobs; i++)
        remove_manifest_dir(out[i]);
}

int main(void)
{
#ifdef __GLIBC__
    /* A block of 64 KiB or more is mapped, and unmapped when it is freed: a
     * fixed threshold, which also stops glibc raising it as it sees large
     * blocks freed. */
    mallopt(M_MMAP_THRESHOLD, 64 * 1024);
#endif
    east_type_of_type_init();
    BuiltinRegistry *builtins = builtin_registry_new();
    east_register_all_builtins(builtins);
    PlatformRegistry *platform = platform_registry_new();
    east_set_thread_context(platform, builtins);

    const char *names[2] = {"note", "qty"};
    EastType *types[2] = {&east_string_type, &east_integer_type};
    g_row = east_struct_type(names, types, 2);
    g_table = east_dict_type(&east_string_type, g_row);
    g_ops = east_dict_type(&east_string_type, east_dict_patch_ops_type(g_row));
    const char *arms[NUM_ARMS] = {g_arms[0], g_arms[1]};
    EastType *keys[NUM_ARMS] = {&east_string_type, &east_string_type};
    EastType *changes[NUM_ARMS] = {g_ops->data.dict.value, g_ops->data.dict.value};
    g_delta = east_dict_type(east_variant_type(arms, keys, NUM_ARMS),
                             east_variant_type(arms, changes, NUM_ARMS));

    /* In the working directory, which ctest makes the build's. */
    char root[64];
    snprintf(root, sizeof(root), "unit_patch_memory_XXXXXX");
    require(mkdtemp(root) != NULL, "no scratch directory");

    const char *scale = getenv("EAST_SCALE_TESTS");
    bool full = scale && *scale && strcmp(scale, "0") != 0;

    /* The collection grows, the operations stay. */
    run_case(root, "a thousand rows", 1000, 64, 48, false);
    run_case(root, "ten thousand rows", 10000, 64, 48, false);
    run_case(root, "a hundred thousand rows", 100000, 64, 48, false);
    run_case(root, "a million rows", 1000000, 64, 48, false);
    if (full) run_case(root, "ten million rows", 10000000, 64, 48, false);

    /* The operations grow, the collection stays. */
    run_case(root, "a hundred operations over a million rows", 1000000, 100, 48, false);
    run_case(root, "ten thousand operations over a million rows", 1000000, 10000, 48, false);
    run_case(root, "a hundred thousand operations over a million rows", 1000000, 100000, 48, false);
    if (full)
        run_case(root, "a million operations over a million rows", 1000000, 1000000, 48, false);

    /* The same operations, as two arms of one delta. */
    run_case(root, "a delta of a hundred thousand operations for each of two jobs", 1000000, 100000,
             48, true);
    if (full)
        run_case(root, "a delta of a million operations for each of two jobs", 1000000, 1000000, 48,
                 true);

    /* Wide rows: a megabyte each. */
    run_case(root, "rows of a megabyte", 48, 8, 1024 * 1024, false);
    run_case(root, "four times the rows of a megabyte, sixteen times the operations", 192, 128,
             1024 * 1024, false);

    rmdir(root);
    platform_registry_free(platform);
    builtin_registry_free(builtins);
    if (failures > 0) {
        fprintf(stderr, "unit patch memory: %d check(s) failed\n", failures);
        return 1;
    }
    if (UNDER_ASAN)
        printf("unit patch memory: every case patched; memory is not held under ASan\n");
    else if (KEEPS_WIDE_BLOCKS)
        printf("unit patch memory: every case within %ld MiB of the first; the wide rows' memory "
               "is not held here\n",
               ALLOWANCE_KB / 1024);
    else
        printf("unit patch memory: every case within %ld MiB of the first\n", ALLOWANCE_KB / 1024);
    return 0;
}
