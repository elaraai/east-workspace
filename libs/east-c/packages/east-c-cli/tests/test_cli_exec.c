/*
 * CLI exec gate: the runner protocol's conformance corpus.
 *
 * TypeScript writes the corpus beside the compliance IR
 * (east/test/runner_corpus.spec.ts): each case a directory — unit.beast2
 * beside the files it names, under relative paths — and a case.beast2 naming
 * what executing it must come to: the outcome, every file the unit writes
 * besides its result with its bytes, and paths it must not write. This gate
 * copies each case into a scratch directory, runs `east-c exec` on it — its
 * inputs read as the unit's `decode` says — and holds the exit status, the
 * result's outcome and every output byte to the corpus, so east-c writes what
 * east-node and east-py write for every unit.
 *
 * First, whatever the corpus, a unit given no platform: its program calls one,
 * and fails naming it (#1031). The program and its unit are TypeScript-written
 * fixtures (generate_fixtures.mjs) east-py-cli's tests run too.
 *
 * Skips (exit 77) unless `make test-export` has produced the corpus. Run under
 * ASan/LSan the spawned CLI is itself instrumented, and its stderr is scanned
 * for sanitizer reports. The cases run in a fresh directory under the working
 * directory, removed when every case passes and kept for a look otherwise.
 *
 * usage: test_cli_exec <east-c-binary> [<corpus-dir>]
 *   (default corpus: $EAST_TEST_IR_DIR/runner_corpus — the root paths.mk sets
 *   EAST_TEST_IR_DIR when this runs through make, `make -C libs/east-c unit`;
 *   unset, the corpus is skipped)
 */
#include <east/compat.h>
#include <east/east.h>
#include <east/type_of_type.h>

#include <errno.h>
#include <stdarg.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>

#ifndef _WIN32
#include <dirent.h>
#include <sys/wait.h>
#endif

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

/* Writes `fmt` formatted into out[cap]: true when the whole of it fits, and
 * otherwise false, with a failure counted — a path cut short names another
 * file. */
static bool fmt_path(char *out, size_t cap, const char *fmt, ...) EAST_PRINTF_FMT(3, 4);
static bool fmt_path(char *out, size_t cap, const char *fmt, ...)
{
    va_list ap;
    va_start(ap, fmt);
    int n = vsnprintf(out, cap, fmt, ap);
    va_end(ap);
    CHECK(n >= 0 && (size_t)n < cap, "a path does not fit in %zu bytes: %s...", cap, out);
    return n >= 0 && (size_t)n < cap;
}

static uint8_t *read_file(const char *path, size_t *out_len)
{
    FILE *f = fopen(path, "rb");
    if (!f) return NULL;
    fseek(f, 0, SEEK_END);
    long len = ftell(f);
    fseek(f, 0, SEEK_SET);
    uint8_t *buf = malloc(len > 0 ? (size_t)len + 1 : 1);
    if (!buf) {
        fclose(f);
        return NULL;
    }
    size_t rd = fread(buf, 1, (size_t)len, f);
    fclose(f);
    buf[rd] = '\0';
    *out_len = rd;
    return buf;
}

static bool file_exists(const char *path)
{
    struct stat st;
    return stat(path, &st) == 0;
}

/* Removes the directory `path` and everything in it. */
static void remove_tree(const char *path)
{
    DIR *d = opendir(path);
    if (d) {
        struct dirent *entry;
        while ((entry = readdir(d)) != NULL) {
            if (strcmp(entry->d_name, ".") == 0 || strcmp(entry->d_name, "..") == 0) continue;
            char child[4096];
            if (!fmt_path(child, sizeof(child), "%s/%s", path, entry->d_name)) continue;
            struct stat st;
            if (stat(child, &st) == 0 && S_ISDIR(st.st_mode))
                remove_tree(child);
            else
                unlink(child);
        }
        closedir(d);
    }
    rmdir(path);
}

/* Copies the directory `from` to `to`, subdirectories included. */
static bool copy_tree(const char *from, const char *to)
{
    if (east_mkdir(to) != 0 && errno != EEXIST) return false;
    DIR *d = opendir(from);
    if (!d) return false;
    bool ok = true;
    struct dirent *entry;
    while (ok && (entry = readdir(d)) != NULL) {
        if (strcmp(entry->d_name, ".") == 0 || strcmp(entry->d_name, "..") == 0) continue;
        char src[4096], dst[4096];
        struct stat st;
        if (!fmt_path(src, sizeof(src), "%s/%s", from, entry->d_name) ||
            !fmt_path(dst, sizeof(dst), "%s/%s", to, entry->d_name) || stat(src, &st) != 0) {
            ok = false;
        } else if (S_ISDIR(st.st_mode)) {
            ok = copy_tree(src, dst);
        } else {
            size_t len = 0;
            uint8_t *bytes = read_file(src, &len);
            FILE *f = bytes ? east_fopen_write(dst, "wb") : NULL;
            ok = f && fwrite(bytes, 1, len, f) == len;
            if (f) ok = fclose(f) == 0 && ok;
            free(bytes);
        }
    }
    closedir(d);
    return ok;
}

/* Runs `exec` on a unit with stderr captured to `err_path`; returns the exit
 * status (-1 when the spawn failed) and fails the gate on a sanitizer report
 * in the child's stderr. */
static int run_exec(const char *bin, const char *unit, const char *err_path)
{
    char full[20000];
#ifdef _WIN32
    /* cmd.exe strips a leading quote unless the whole line is re-quoted. */
    if (!fmt_path(full, sizeof(full), "\"\"%s\" exec \"%s\" 2> \"%s\"\"", bin, unit, err_path))
        return -1;
#else
    if (!fmt_path(full, sizeof(full), "\"%s\" exec \"%s\" 2> \"%s\"", bin, unit, err_path))
        return -1;
#endif
    int rc = system(full);
#ifndef _WIN32
    rc = rc == -1 ? -1 : WEXITSTATUS(rc);
#endif
    size_t len = 0;
    uint8_t *err = read_file(err_path, &len);
    if (err) {
        CHECK(strstr((const char *)err, "AddressSanitizer") == NULL &&
                  strstr((const char *)err, "LeakSanitizer") == NULL,
              "sanitizer report in CLI stderr:\n%s", (const char *)err);
        free(err);
    }
    return rc;
}

/* A case's record, as TypeScript's RunnerCaseType declares it. */
static EastType *case_type(void)
{
    const char *output_names[2] = {"path", "bytes"};
    EastType *output_types[2] = {&east_string_type, &east_blob_type};
    const char *names[4] = {"name", "outcome", "outputs", "absent"};
    EastType *types[4] = {&east_string_type, east_unit_result_type()->data.struct_.fields[0].type,
                          east_array_type(east_struct_type(output_names, output_types, 2)),
                          east_array_type(&east_string_type)};
    return east_struct_type(names, types, 4);
}

/* Decodes the beast2 file at `path` as `type`. */
static EastValue *load(const char *path, EastType *type)
{
    size_t len = 0;
    uint8_t *bytes = read_file(path, &len);
    if (!bytes) return NULL;
    EastValue *value = east_beast2_decode_full(bytes, len, type);
    free(bytes);
    return value;
}

static void test_case(const char *bin, const char *corpus, const char *scratch, const char *name)
{
    /* A path under `dir` has room for `dir` itself and a name after it. */
    char case_dir[4096], dir[4096], path[8192];
    if (!fmt_path(case_dir, sizeof(case_dir), "%s/%s", corpus, name) ||
        !fmt_path(dir, sizeof(dir), "%s/%s", scratch, name) ||
        !fmt_path(path, sizeof(path), "%s/case.beast2", case_dir))
        return;
    EastValue *expected = load(path, case_type());
    CHECK(expected != NULL, "%s: case.beast2 does not decode", name);
    if (!expected) {
        free(east_builtin_get_error());
        return;
    }
    CHECK(copy_tree(case_dir, dir), "%s: cannot copy the case to %s", name, dir);

    EastValue *outcome = east_struct_get_field_idx(expected, 1);
    bool ok = strcmp(east_variant_case_name(outcome), "ok") == 0;
    char unit[8192], err[8192];
    if (!fmt_path(unit, sizeof(unit), "%s/unit.beast2", dir) ||
        !fmt_path(err, sizeof(err), "%s.stderr.txt", dir)) {
        east_value_release(expected);
        return;
    }
    int rc = run_exec(bin, unit, err);
    CHECK(rc == (ok ? 0 : 1), "%s: exit %d, expected %d", name, rc, ok ? 0 : 1);

    fmt_path(path, sizeof(path), "%s/result.beast2", dir);
    EastValue *result = load(path, east_unit_result_type());
    CHECK(result != NULL, "%s: no result", name);
    if (result) {
        EastValue *actual = east_struct_get_field_idx(result, 0);
        if (!east_value_equal(actual, outcome)) {
            char *got =
                east_print_value(actual, east_unit_result_type()->data.struct_.fields[0].type);
            char *want =
                east_print_value(outcome, east_unit_result_type()->data.struct_.fields[0].type);
            CHECK(false, "%s: the outcome\n  %s\nexpected\n  %s", name, got ? got : "?",
                  want ? want : "?");
            free(got);
            free(want);
        }
        CHECK(east_struct_get_field_idx(result, 1)->data.integer > 0, "%s: no peak measured", name);
        east_value_release(result);
    }
    free(east_builtin_get_error());

    EastValue *outputs = east_struct_get_field_idx(expected, 2);
    for (size_t i = 0; i < outputs->data.array.len; i++) {
        EastValue *output = outputs->data.array.items[i];
        EastValue *rel = east_struct_get_field_idx(output, 0);
        EastValue *bytes = east_struct_get_field_idx(output, 1);
        if (!fmt_path(path, sizeof(path), "%s/%s", dir, rel->data.string.data)) continue;
        size_t len = 0;
        uint8_t *written = read_file(path, &len);
        CHECK(written != NULL, "%s: %s is not written", name, rel->data.string.data);
        if (written) {
            CHECK(len == bytes->data.blob.len && memcmp(written, bytes->data.blob.data, len) == 0,
                  "%s: %s differs (%zu bytes, expected %zu)", name, rel->data.string.data, len,
                  bytes->data.blob.len);
            free(written);
        }
    }
    EastValue *absent = east_struct_get_field_idx(expected, 3);
    for (size_t i = 0; i < absent->data.array.len; i++) {
        const char *rel = absent->data.array.items[i]->data.string.data;
        if (!fmt_path(path, sizeof(path), "%s/%s", dir, rel)) continue;
        CHECK(!file_exists(path), "%s: %s is written", name, rel);
    }
    east_value_release(expected);
}

/* A unit whose platforms are empty loads none, so a program calling one fails,
 * naming it: e3 lets a reader run a one-shot on such a unit. The program calls
 * east-node-std's console_log. */
static void test_no_platform(const char *bin, const char *scratch)
{
    char dir[4096], unit[8192], err[8192], path[8192];
    if (!fmt_path(dir, sizeof(dir), "%s/no_platform", scratch)) return;
    /* The unit's paths are relative: it runs beside its program. */
    CHECK(copy_tree(EAST_CLI_FIXTURES, dir), "no platform: cannot copy the fixtures to %s", dir);
    if (!fmt_path(unit, sizeof(unit), "%s/platform_call_unit.beast2", dir) ||
        !fmt_path(err, sizeof(err), "%s.stderr.txt", dir))
        return;
    int rc = run_exec(bin, unit, err);
    CHECK(rc == 1, "no platform: exit %d, expected 1", rc);

    fmt_path(path, sizeof(path), "%s/platform_call_result.beast2", dir);
    EastValue *result = load(path, east_unit_result_type());
    CHECK(result != NULL, "no platform: no result");
    if (result) {
        EastValue *outcome = east_struct_get_field_idx(result, 0);
        const char *tag = east_variant_case_name(outcome);
        CHECK(strcmp(tag, "failed") == 0, "no platform: the outcome is %s, expected failed", tag);
        if (strcmp(tag, "failed") == 0) {
            const char *message =
                east_struct_get_field_idx(outcome->data.variant.value, 0)->data.string.data;
            CHECK(strstr(message, "console_log") != NULL,
                  "no platform: the failure does not name console_log: %s", message);
        }
        east_value_release(result);
    }
    free(east_builtin_get_error());
    if (fmt_path(path, sizeof(path), "%s/platform_call_output.beast2", dir))
        CHECK(!file_exists(path), "no platform: an output is written");
}

int main(int argc, char **argv)
{
    if (argc < 2 || argc > 3) {
        fprintf(stderr, "usage: %s <east-c-binary> [<corpus-dir>]\n", argv[0]);
        return 2;
    }
    char default_corpus[4096];
    const char *corpus = argc > 2 ? argv[2] : NULL;
    if (!corpus) {
        const char *ir = getenv("EAST_TEST_IR_DIR");
        if (ir && *ir) {
            if (!fmt_path(default_corpus, sizeof(default_corpus), "%s/runner_corpus", ir)) return 2;
            corpus = default_corpus;
        }
    }
    east_type_of_type_init();
    /* A unit refuses an output directory that holds anything, so every run
     * starts from fresh copies. */
    char scratch[] = "cli_exec_XXXXXX";
    if (!mkdtemp(scratch)) {
        fprintf(stderr, "cannot create a scratch directory\n");
        return 2;
    }
    test_no_platform(argv[1], scratch);
    /* A path under the corpus has room for the corpus itself and a name after it. */
    char index[8192];
    if (corpus && !fmt_path(index, sizeof(index), "%s/index.beast2", corpus)) return 2;
    if (!corpus || !file_exists(index)) {
        if (failures > 0) {
            fprintf(stderr, "%d failure(s); the cases ran in %s\n", failures, scratch);
            return 1;
        }
        remove_tree(scratch);
        if (corpus)
            printf("cli exec gate: a unit given no platform fails naming it; the corpus is skipped "
                   "(no runner corpus at %s — run `make test-export`)\n",
                   corpus);
        else
            printf("cli exec gate: a unit given no platform fails naming it; the corpus is skipped "
                   "(EAST_TEST_IR_DIR is unset: run it through make, make -C libs/east-c unit)\n");
        return 77;
    }
    EastValue *names = load(index, east_array_type(&east_string_type));
    if (!names) {
        fprintf(stderr, "%s does not decode\n", index);
        return 1;
    }
    for (size_t i = 0; i < names->data.array.len; i++)
        test_case(argv[1], corpus, scratch, names->data.array.items[i]->data.string.data);
    size_t count = names->data.array.len;
    east_value_release(names);
    if (failures > 0) {
        fprintf(stderr, "%d failure(s); the cases ran in %s\n", failures, scratch);
        return 1;
    }
    remove_tree(scratch);
    printf("cli exec gate: a unit given no platform fails naming it, and all %zu corpus cases "
           "pass\n",
           count);
    return 0;
}
