/*
 * What `DictCollect` keeps on disk, and what it holds (builtins/dict_collect.c).
 * What it answers is the compliance suite's (libs/east/test/dict.spec.ts); no
 * program sees any of this:
 *
 *   - a collection that fills no run makes no file, so one in a directory that
 *     cannot be written is made all the same;
 *   - one that does is kept in a directory of its own, which only this user
 *     reads, inside the one named (east_spill_directory_set), and nothing of it
 *     is left once the Dict goes, nor once its body, an emit or the disk fails;
 *   - reading a unit names the directory its result goes in, and freeing it
 *     none;
 *   - its memory is the sorter's caps and a segment of each run, however many
 *     entries it takes: five times the entries add no more than an allowance to
 *     the process's peak. Not held under ASan, whose shadow is no measure.
 */

#include <east/builtins.h>
#include <east/compat.h>
#include <east/compiler.h>
#include <east/east.h>
#include <east/type_of_type.h>
#include <east/unit.h>

#ifndef _WIN32
#include <dirent.h>
#include <sys/stat.h>
#include <unistd.h>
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

/* More entries than one run holds. */
#define SPILLS 300000

/* What five times the entries may add to the peak. */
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

static BuiltinRegistry *g_reg;
static char g_root[64];

/* ----- the directory ---------------------------------------------------------- */

/* How many entries the directory `dir` has, and the path of one of them. */
static size_t names_in(const char *dir, char *one, size_t cap)
{
    size_t n = 0;
    DIR *d = opendir(dir);
    if (!d) return 0;
    struct dirent *entry;
    while ((entry = readdir(d)) != NULL) {
        if (strcmp(entry->d_name, ".") == 0 || strcmp(entry->d_name, "..") == 0) continue;
        n++;
        if (one && snprintf(one, cap, "%s/%s", dir, entry->d_name) >= (int)cap) one[0] = '\0';
    }
    closedir(d);
    return n;
}

/* What g_root holds: a directory for each collection kept there. */
static size_t kept(char *one, size_t cap)
{
    return names_in(g_root, one, cap);
}

/* ----- the collection --------------------------------------------------------- */

/* What a body emits: `count` entries, their keys 0 to count - 1 in no order,
 * each a text of `width` bytes; then it says how much of it is on disk, and
 * fails if it is to. */
typedef struct {
    int64_t count;
    size_t width;
    bool fails;
    size_t kept;
    unsigned mode;
} Body;

/* Entry `key`'s text. */
static EastValue *text_of(int64_t key, size_t width)
{
    char text[256];
    int n = snprintf(text, sizeof(text), "%lld ", (long long)key);
    for (size_t i = (size_t)n; i < width && i < sizeof(text) - 1; i++)
        text[i] = (char)('a' + (i * 31 + (size_t)key * 17) % 26);
    size_t len = width > (size_t)n ? width : (size_t)n;
    text[len < sizeof(text) ? len : sizeof(text) - 1] = '\0';
    return east_string(text);
}

static EvalResult body_invoke(EastCompiledFn *self, EastValue **args, size_t n)
{
    (void)n;
    Body *b = self->invoke_userdata;
    for (int64_t i = 0; i < b->count; i++) {
        int64_t at = (i * 7919) % b->count;
        EastValue *entry[2] = {east_integer(at), text_of(at, b->width)};
        EvalResult r = east_call(args[0]->data.function.compiled, entry, 2);
        east_value_release(entry[0]);
        east_value_release(entry[1]);
        if (r.status == EVAL_ERROR) return r;
        east_value_release(r.value);
        eval_result_free(&r);
    }
    char one[600] = "";
    b->kept = kept(one, sizeof(one));
#ifndef _WIN32
    struct stat st;
    if (b->kept > 0 && stat(one, &st) == 0) b->mode = (unsigned)st.st_mode & 0777u;
#endif
    return b->fails ? eval_error("the body failed") : eval_ok(east_null());
}

static EvalResult refuse_invoke(EastCompiledFn *self, EastValue **args, size_t n)
{
    (void)self;
    (void)args;
    (void)n;
    return eval_error("a key was emitted again");
}

/* Runs the builtin: the Dict, or NULL with *err what it said (owned). */
static EastValue *collect(Body *b, char **err)
{
    EastType *type_params[2] = {&east_integer_type, &east_string_type};
    BuiltinImpl impl = builtin_registry_get(g_reg, "DictCollect", type_params, 2);
    EastValue *args[2] = {east_foreign_function(body_invoke, b, NULL, NULL),
                          east_foreign_function(refuse_invoke, NULL, NULL, NULL)};
    free(east_builtin_get_error());
    EastValue *dict = impl(args, 2);
    *err = dict ? NULL : east_builtin_get_error();
    east_value_release(args[0]);
    east_value_release(args[1]);
    return dict;
}

/* Holds that `dict` has the entries a body of `count` emits, at a few keys. */
static void holds(EastValue *dict, int64_t count, size_t width, const char *what)
{
    CHECK(dict && (int64_t)east_dict_len(dict) == count, "%s: %zu entries, not %lld", what,
          dict ? east_dict_len(dict) : 0, (long long)count);
    if (!dict) return;
    EastType *type_params[2] = {&east_integer_type, &east_string_type};
    BuiltinImpl get = builtin_registry_get(g_reg, "DictGet", type_params, 2);
    const int64_t keys[4] = {0, 1, count / 2, count - 1};
    for (size_t i = 0; i < 4; i++) {
        EastValue *key = east_integer(keys[i]), *want = text_of(keys[i], width);
        EastValue *args[2] = {dict, key};
        EastValue *got = get(args, 2);
        CHECK(got && east_value_equal(got, want), "%s: the entry at %lld", what,
              (long long)keys[i]);
        east_value_release(got);
        east_value_release(want);
        east_value_release(key);
    }
}

/* ----- the cases ---------------------------------------------------------------- */

static void test_place(void)
{
    char *err = NULL;
    char one[600] = "";

    /* Large: kept in the directory named, and gone with the Dict. */
    east_spill_directory_set(g_root);
    Body b = {.count = SPILLS, .width = 12};
    EastValue *dict = collect(&b, &err);
    CHECK(dict != NULL, "a large collection failed: %s", err ? err : "no message");
    CHECK(b.kept == 1, "a large collection kept %zu directories, not 1", b.kept);
#ifndef _WIN32
    CHECK(b.mode == 0700, "its directory is one others read: %o", b.mode);
#endif
    /* Its runs are gone: a manifest and its segments are what it reads. */
    CHECK(kept(one, sizeof(one)) == 1 && names_in(one, NULL, 0) == 2,
          "a Dict is kept in %zu files and directories, not 2", names_in(one, NULL, 0));
    holds(dict, SPILLS, 12, "a large collection");
    east_value_release(dict);
    CHECK(kept(one, sizeof(one)) == 0, "files are left once a Dict goes: %s", one);
    free(err);

    /* A body that fails once there are files. */
    b = (Body){.count = SPILLS, .width = 12, .fails = true};
    dict = collect(&b, &err);
    CHECK(!dict && err && strcmp(err, "the body failed") == 0, "a failing body: %s",
          err ? err : "no message");
    CHECK(b.kept == 1, "a failing body kept %zu directories, not 1", b.kept);
    CHECK(kept(one, sizeof(one)) == 0, "files are left once a body fails: %s", one);
    east_value_release(dict);
    free(err);

    /* A directory that is not there: a small collection needs none, and a large
     * one says so. */
    char missing[128];
    snprintf(missing, sizeof(missing), "%s/missing", g_root);
    east_spill_directory_set(missing);
    b = (Body){.count = 1000, .width = 12};
    dict = collect(&b, &err);
    CHECK(dict != NULL, "a small collection failed: %s", err ? err : "no message");
    holds(dict, 1000, 12, "a small collection");
    east_value_release(dict);
    free(err);
    b = (Body){.count = SPILLS, .width = 12};
    dict = collect(&b, &err);
    const char *said = "East.Dict.collect: cannot make the directory ";
    CHECK(!dict && err && strncmp(err, said, strlen(said)) == 0 && strstr(err, missing),
          "a directory that is not there: %s", err ? err : "no message");
    east_value_release(dict);
    free(err);
    east_spill_directory_set(NULL);
}

/* Copies the file at `from` to `to`. */
static bool copied(const char *from, const char *to)
{
    FILE *in = fopen(from, "rb"), *out = in ? east_fopen_write(to, "wb") : NULL;
    char bytes[4096];
    size_t got = 0;
    while (out && (got = fread(bytes, 1, sizeof(bytes), in)) > 0)
        fwrite(bytes, 1, got, out);
    if (in) fclose(in);
    return out && fclose(out) == 0;
}

/* A unit read from g_root, its result beside it, keeps them there. */
static void test_unit(void)
{
    char path[128];
    char *err = NULL;
    snprintf(path, sizeof(path), "%s/unit.beast2", g_root);
    CHECK(copied(EAST_TEST_UNIT, path), "no unit at %s", EAST_TEST_UNIT);
    EastUnit *unit = east_unit_read(path);
    CHECK(unit != NULL, "the unit does not read");
    unlink(path);
    Body b = {.count = SPILLS, .width = 12};
    EastValue *dict = collect(&b, &err);
    CHECK(dict && b.kept == 1, "a unit's collection kept %zu directories beside its result, not 1",
          b.kept);
    east_value_release(dict);
    free(err);
    east_unit_free(unit);
    dict = collect(&b, &err);
    CHECK(dict && b.kept == 0, "a collection after a unit is kept where the unit's were");
    east_value_release(dict);
    free(err);
}

static void test_memory(void)
{
    char *err = NULL;
    long first = 0;
    east_spill_directory_set(g_root);
    for (int64_t count = 400000; count <= 2000000; count += 1600000) {
        Body b = {.count = count, .width = 100};
        EastValue *dict = collect(&b, &err);
        CHECK(dict != NULL, "%lld entries failed: %s", (long long)count, err ? err : "no message");
        holds(dict, count, 100, "a collection of many");
        east_value_release(dict);
        free(err);
        long peak = east_peak_rss_kb();
        if (first == 0) first = peak;
        printf("%lld entries of 100 bytes: peak %ld MiB\n", (long long)count, peak / 1024);
        if (!UNDER_ASAN)
            CHECK(peak - first <= ALLOWANCE_KB, "%lld entries took %ld KiB more than 400000",
                  (long long)count, peak - first);
    }
    east_spill_directory_set(NULL);
}

int main(void)
{
#ifdef __GLIBC__
    /* Freed blocks go back, so the peak is what is held. */
    mallopt(M_MMAP_THRESHOLD, 64 * 1024);
#endif
    east_type_of_type_init();
    g_reg = builtin_registry_new();
    east_register_all_builtins(g_reg);
    /* In the working directory, which ctest makes the build's. */
    snprintf(g_root, sizeof(g_root), "dict_collect_XXXXXX");
    if (!mkdtemp(g_root)) {
        fprintf(stderr, "test_dict_collect: no scratch directory\n");
        return 2;
    }

    test_place();
    test_unit();
    test_memory();

    rmdir(g_root);
    free(east_builtin_get_error());
    builtin_registry_free(g_reg);
    east_type_registry_clear();
    if (failures > 0) {
        fprintf(stderr, "%d failure(s)\n", failures);
        return 1;
    }
    printf("dict collect: all checks passed\n");
    return 0;
}
