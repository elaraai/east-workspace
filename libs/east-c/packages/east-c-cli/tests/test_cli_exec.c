/*
 * CLI exec gate: the runner protocol's conformance corpus.
 *
 * TypeScript writes the corpus beside the compliance IR
 * (east/test/runner_corpus.spec.ts): each case a directory — unit.beast2, or
 * unit.east-c.beast2 where its programs call platform functions, beside the
 * files it names, under relative paths — and a case.beast2 naming
 * what executing it must come to: the outcome, every file the unit writes
 * besides its result with its bytes, paths it must not write, and for each step
 * it begins the patch jobs that had nothing to apply. This gate copies each case
 * into a scratch directory, runs `east-c exec` on it — its inputs read as the
 * unit's `decode` says — and holds the exit status, the result's outcome, its
 * steps and every output byte to the corpus, so east-c writes what east-node and
 * east-py write for every unit. A unit that does not end ok must also say why on
 * its stderr in the words every runner writes: `Error: ` and its message,
 * `Conflict: job <n>: ` and its message, then a line per source location, or
 * `Refused: <case>: ` and its message.
 *
 * Then a patch unit's host, which the corpus cannot play: a unit whose host
 * places segments as they are asked for asks for every segment its ops land in
 * before it waits for any, takes each as the host places it, and fails in the
 * host's words when the host says it cannot place one, the others placed or
 * not. One of several jobs of a delta asks for all of theirs so, and not a job
 * at a time (not on Windows, where this gate does not start a process it does
 * not wait for).
 *
 * Every unit runs in a directory whose name holds letters outside ASCII, and
 * DEEP_CASES again below a path longer than the 260 characters Windows held one
 * to, where its long paths are turned on: this gate carries the CLI's own
 * Windows settings (src/windows.manifest), so the name it makes is the name the
 * unit must open.
 *
 * First, whatever the corpus, a unit given no platform: its program calls one,
 * and fails naming it (#1031). The program and its unit are TypeScript-written
 * fixtures (generate_fixtures.mjs) east-py-cli's tests run too. Then the same
 * program given its platform, whose line reaches stdout with no byte added, a
 * carriage return on Windows among them. And the same unit cut short, which does
 * not read: it exits 2 and leaves no result.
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
#include <east/checked.h>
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
#include <signal.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>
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
    const char *names[5] = {"name", "outcome", "outputs", "absent", "unchanged"};
    EastType *types[5] = {&east_string_type, east_unit_result_type()->data.struct_.fields[0].type,
                          east_array_type(east_struct_type(output_names, output_types, 2)),
                          east_array_type(&east_string_type),
                          east_array_type(east_array_type(&east_integer_type))};
    return east_struct_type(names, types, 5);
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

/* What a runner writes to its stderr for an outcome that is not ok, as
 * TypeScript's unitOutcomeReport gives it: `Error: ` and the message, or
 * `Conflict: job <n>: ` and the message, then a line per source location, or
 * `Refused: <case>: ` and the message, each line ended. Allocated; NULL when out
 * of memory. */
static char *report_of(EastValue *outcome)
{
    bool conflict = strcmp(east_variant_case_name(outcome), "conflict") == 0;
    EastValue *said = outcome->data.variant.value;
    EastValue *message = east_struct_get_field(said, "message");
    if (strcmp(east_variant_case_name(outcome), "refused") == 0) {
        EastValue *refusal = east_struct_get_field(said, "case");
        size_t room = refusal->data.string.len + message->data.string.len + 16;
        char *refused = malloc(room);
        size_t end = 0;
        if (refused)
            east_buf_appendf(refused, room, &end, "Refused: %s: %s\n", refusal->data.string.data,
                             message->data.string.data);
        return refused;
    }
    EastValue *locations = east_struct_get_field(said, "locations");
    size_t cap = message->data.string.len + 64;
    for (size_t i = 0; i < locations->data.array.len; i++)
        cap +=
            east_struct_get_field(locations->data.array.items[i], "filename")->data.string.len + 64;
    char *report = malloc(cap);
    if (!report) return NULL;
    size_t at = 0;
    if (conflict)
        east_buf_appendf(report, cap, &at, "Conflict: job %lld: %s\n",
                         (long long)east_struct_get_field(said, "job")->data.integer,
                         message->data.string.data);
    else
        east_buf_appendf(report, cap, &at, "Error: %s\n", message->data.string.data);
    for (size_t i = 0; i < locations->data.array.len; i++) {
        EastValue *location = locations->data.array.items[i];
        east_buf_appendf(report, cap, &at, "  at %s:%lld:%lld\n",
                         east_struct_get_field(location, "filename")->data.string.data,
                         (long long)east_struct_get_field(location, "line")->data.integer,
                         (long long)east_struct_get_field(location, "column")->data.integer);
    }
    return report;
}

/* Holds the steps a unit's result says it began to its case: as many, and of
 * each the same jobs that had nothing to apply. */
static void hold_steps(const char *name, EastValue *result, EastValue *expected)
{
    EastValue *steps = east_struct_get_field_idx(result, 2);
    EastValue *unchanged = east_struct_get_field_idx(expected, 4);
    CHECK(steps->data.array.len == unchanged->data.array.len, "%s: %zu steps begun, expected %zu",
          name, steps->data.array.len, unchanged->data.array.len);
    for (size_t i = 0; i < steps->data.array.len && i < unchanged->data.array.len; i++)
        CHECK(east_value_equal(east_struct_get_field_idx(steps->data.array.items[i], 1),
                               unchanged->data.array.items[i]),
              "%s: step %zu's jobs that had nothing to apply differ", name, i);
}

/* Holds a unit that has run in `dir` to its case: the exit status, the result's
 * outcome and steps, what its stderr says of an outcome that is not ok, every
 * output byte, and — unless a host played the case, whose asks are then files of
 * their own — the paths it must not write. */
static void hold_case(const char *name, const char *dir, EastValue *expected, int rc, bool hosted)
{
    char path[8192];
    EastValue *outcome = east_struct_get_field_idx(expected, 1);
    bool ok = strcmp(east_variant_case_name(outcome), "ok") == 0;
    /* A failure exits 1, and a patch's conflict or refusal 4. */
    int exits = ok ? 0 : strcmp(east_variant_case_name(outcome), "failed") == 0 ? 1 : 4;
    CHECK(rc == exits, "%s: exit %d, expected %d", name, rc, exits);

    if (!ok) {
        /* The report ends the unit's stderr: a program's own lines may come
         * before it. */
        char *report = report_of(outcome);
        size_t len = 0;
        uint8_t *said =
            fmt_path(path, sizeof(path), "%s.stderr.txt", dir) ? read_file(path, &len) : NULL;
        size_t want = report ? strlen(report) : 0;
        CHECK(report && said && len >= want && memcmp(said + len - want, report, want) == 0,
              "%s: its stderr\n%s\ndoes not end with\n%s", name, said ? (const char *)said : "?",
              report ? report : "?");
        free(said);
        free(report);
    }

    if (!fmt_path(path, sizeof(path), "%s/result.beast2", dir)) return;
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
        hold_steps(name, result, expected);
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
    for (size_t i = 0; !hosted && i < absent->data.array.len; i++) {
        const char *rel = absent->data.array.items[i]->data.string.data;
        if (!fmt_path(path, sizeof(path), "%s/%s", dir, rel)) continue;
        CHECK(!file_exists(path), "%s: %s is written", name, rel);
    }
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

    /* A case whose programs call platform functions holds a unit for each
     * runner, and a program finds its case's files by the variable. */
    char unit[8192], err[8192];
    setenv("EAST_RUNNER_CASE", dir, 1);
    if (fmt_path(unit, sizeof(unit), "%s/unit.east-c.beast2", dir) &&
        (file_exists(unit) || fmt_path(unit, sizeof(unit), "%s/unit.beast2", dir)) &&
        fmt_path(err, sizeof(err), "%s.stderr.txt", dir))
        hold_case(name, dir, expected, run_exec(bin, unit, err), false);
    east_value_release(expected);
}

/* Cases that between them read a program, read and write manifest directories
 * and fold what they hold. */
static const char *const DEEP_CASES[] = {"array-producer", "merge-folds-arrays",
                                         "patch-every-segment"};
#define NUM_DEEP_CASES (sizeof(DEEP_CASES) / sizeof(*DEEP_CASES))

/* Runs DEEP_CASES below a path longer than 260 characters, which Windows opens
 * only for a program that says it takes one, and only where the machine's
 * long paths are turned on: elsewhere it says so, and runs none. */
static void test_deep_paths(const char *bin, const char *corpus, const char *scratch)
{
    char deep[1024];
    if (!fmt_path(deep, sizeof(deep), "%s", scratch)) return;
    for (int level = 0; level < 3; level++) {
        char name[101], next[1024];
        memset(name, 'a' + level, sizeof(name) - 1);
        name[sizeof(name) - 1] = '\0';
        if (!fmt_path(next, sizeof(next), "%s/%s", deep, name)) return;
        if (east_mkdir(next) != 0) {
#ifdef _WIN32
            printf("cli exec gate: no unit runs below a path longer than 260 characters: Windows' "
                   "long paths are turned off here\n");
#else
            CHECK(false, "cannot create %s: %s", next, strerror(errno));
#endif
            return;
        }
        memcpy(deep, next, sizeof(deep));
    }
    for (size_t i = 0; i < NUM_DEEP_CASES; i++)
        test_case(bin, corpus, deep, DEEP_CASES[i]);
}

#ifndef _WIN32

/* The corpus's patch unit whose host places segments: three ops, each landing
 * in a segment of its own. */
#define HOSTED_CASE "patch-fetch"
#define HOSTED_OPS 3

static bool ends_with(const char *name, const char *suffix)
{
    size_t n = strlen(name);
    size_t m = strlen(suffix);
    return n >= m && strcmp(name + n - m, suffix) == 0;
}

/* The files of a directory whose names end with `suffix`. */
static size_t count_files(const char *dir, const char *suffix)
{
    size_t count = 0;
    DIR *d = opendir(dir);
    if (!d) return 0;
    struct dirent *entry;
    while ((entry = readdir(d)) != NULL)
        if (ends_with(entry->d_name, suffix)) count++;
    closedir(d);
    return count;
}

/* Renames every file of a directory whose name ends with `from` to end with
 * `to` in its place. */
static void rename_files(const char *dir, const char *from, const char *to)
{
    DIR *d = opendir(dir);
    if (!d) return;
    struct dirent *entry;
    while ((entry = readdir(d)) != NULL) {
        if (!ends_with(entry->d_name, from)) continue;
        char old[8192], new[8192];
        size_t stem = strlen(entry->d_name) - strlen(from);
        if (snprintf(old, sizeof(old), "%s/%s", dir, entry->d_name) >= (int)sizeof(old) ||
            snprintf(new, sizeof(new), "%s/%.*s%s", dir, (int)stem, entry->d_name, to) >=
                (int)sizeof(new))
            continue;
        rename(old, new);
    }
    closedir(d);
}

/* Writes to `name` the ask (`<segment>.want`) of a directory that `nth` others
 * sort before. Returns false, and leaves it empty, when there are no more than
 * `nth`. */
static bool nth_ask(const char *dir, size_t nth, char *name, size_t cap)
{
    name[0] = '\0';
    for (size_t i = 0; i <= nth; i++) {
        char next[256] = "";
        DIR *d = opendir(dir);
        if (d) {
            struct dirent *entry;
            while ((entry = readdir(d)) != NULL)
                if (ends_with(entry->d_name, ".want") && strcmp(entry->d_name, name) > 0 &&
                    (next[0] == '\0' || strcmp(entry->d_name, next) < 0))
                    snprintf(next, sizeof(next), "%s", entry->d_name);
            closedir(d);
        }
        snprintf(name, cap, "%s", next);
        if (next[0] == '\0') return false;
    }
    return true;
}

/* Answers every ask in a directory of held-back segments: a segment asked for
 * (`<segment>.want`) and still held (`<segment>.held`) is placed, by a rename,
 * or — when the host refuses — answered with `<segment>.error`, written under
 * another name and renamed, as a host writes one. With `only`, that ask alone
 * is refused, and every other segment placed. Returns how many it answered. */
static size_t answer_asks(const char *dir, const char *refusal, const char *only)
{
    size_t answered = 0;
    DIR *d = opendir(dir);
    if (!d) return 0;
    struct dirent *entry;
    while ((entry = readdir(d)) != NULL) {
        if (!ends_with(entry->d_name, ".want")) continue;
        char segment[8192], held[8224], answer[8224], partial[8224];
        if (snprintf(segment, sizeof(segment), "%s/%.*s", dir, (int)(strlen(entry->d_name) - 5),
                     entry->d_name) >= (int)sizeof(segment))
            continue;
        snprintf(held, sizeof(held), "%s.held", segment);
        if (!file_exists(held)) continue;
        if (refusal && (!only || strcmp(entry->d_name, only) == 0)) {
            snprintf(answer, sizeof(answer), "%s.error", segment);
            snprintf(partial, sizeof(partial), "%s.error.partial", segment);
            FILE *f = east_fopen_write(partial, "wb");
            if (f) {
                fputs(refusal, f);
                fclose(f);
                rename(partial, answer);
            }
            unlink(held);
        } else {
            rename(held, segment);
        }
        answered++;
    }
    closedir(d);
    return answered;
}

/* A patch unit under a host that places segments as they are asked for. The
 * case's segments are held back, the unit started, and its asks answered until
 * it ends. Before the first is answered the unit has asked for every segment
 * its ops land in, and for no other: a job asks for them all before it waits
 * for any, so its host places them together. With `refusal`, the host answers
 * that it cannot place a segment, and the unit fails in those words, naming it:
 * every segment, or — from 0 — the `only`-th by name of those its ops land in,
 * with the others placed. Returns how many segments the unit left written. */
static size_t test_patch_host(const char *bin, const char *corpus, const char *scratch,
                              const char *refusal, int only)
{
    char what[64], run[32];
    if (!refusal)
        snprintf(run, sizeof(run), "hosted");
    else if (only < 0)
        snprintf(run, sizeof(run), "refused");
    else
        snprintf(run, sizeof(run), "refused-%d", only);
    snprintf(what, sizeof(what), HOSTED_CASE " (%s)", run);
    char case_dir[4096], dir[4096], path[8192], segments[8192], unit[8192], err[8192];
    if (!fmt_path(case_dir, sizeof(case_dir), "%s/%s", corpus, HOSTED_CASE) ||
        !fmt_path(dir, sizeof(dir), "%s/%s-%s", scratch, HOSTED_CASE, run) ||
        !fmt_path(path, sizeof(path), "%s/case.beast2", case_dir) ||
        !fmt_path(segments, sizeof(segments), "%s/base.beast2.segments", dir) ||
        !fmt_path(unit, sizeof(unit), "%s/unit.beast2", dir) ||
        !fmt_path(err, sizeof(err), "%s.stderr.txt", dir))
        return 0;
    EastValue *expected = load(path, case_type());
    CHECK(expected != NULL, "%s: case.beast2 does not decode", what);
    if (!expected) {
        free(east_builtin_get_error());
        return 0;
    }
    CHECK(copy_tree(case_dir, dir), "%s: cannot copy the case to %s", what, dir);
    rename_files(segments, ".beast2", ".beast2.held");
    size_t held = count_files(segments, ".held");
    CHECK(held >= HOSTED_OPS, "%s: the case stages %zu segments, fewer than its ops land in", what,
          held);

    pid_t pid = fork();
    if (pid == 0) {
        if (!freopen(err, "w", stderr)) _exit(126);
        execl(bin, bin, "exec", unit, (char *)NULL);
        _exit(127);
    }
    CHECK(pid > 0, "%s: the runner did not start", what);

    /* A minute for the whole unit: it does its work in well under a second. */
    size_t together = 0;
    size_t answered = 0;
    char refused[256] = "";
    int status = 0;
    bool ended = pid <= 0;
    for (int tick = 0; !ended && tick < 6000; tick++) {
        size_t asks = count_files(segments, ".want");
        /* Nothing is answered until the unit has asked for every segment its
         * ops land in. */
        if (answered > 0 || asks >= HOSTED_OPS) {
            if (answered == 0) {
                together = asks;
                if (only >= 0)
                    CHECK(nth_ask(segments, (size_t)only, refused, sizeof(refused)),
                          "%s: no ask to refuse", what);
            }
            answered += answer_asks(segments, refusal, only >= 0 ? refused : NULL);
        }
        ended = waitpid(pid, &status, WNOHANG) == pid;
        if (!ended) {
            struct timespec pause = {0, 10 * 1000 * 1000};
            nanosleep(&pause, NULL);
        }
    }
    if (!ended) {
        kill(pid, SIGKILL);
        waitpid(pid, &status, 0);
    }
    CHECK(ended, "%s: the unit did not end: it asked for %zu segments, and %zu were answered", what,
          count_files(segments, ".want"), answered);
    CHECK(together == HOSTED_OPS,
          "%s: the unit asked for %zu segments before any was placed, where a job asks for the %d "
          "its ops land in, and for no other",
          what, together, HOSTED_OPS);
    int rc = ended && WIFEXITED(status) ? WEXITSTATUS(status) : -1;

    if (!refusal) {
        hold_case(what, dir, expected, rc, true);
    } else {
        CHECK(rc == 1, "%s: exit %d, expected 1", what, rc);
        EastValue *result = fmt_path(path, sizeof(path), "%s/result.beast2", dir)
                                ? load(path, east_unit_result_type())
                                : NULL;
        CHECK(result != NULL, "%s: no result", what);
        if (result) {
            EastValue *outcome = east_struct_get_field_idx(result, 0);
            const char *tag = east_variant_case_name(outcome);
            CHECK(strcmp(tag, "failed") == 0, "%s: the outcome is %s, expected failed", what, tag);
            if (strcmp(tag, "failed") == 0) {
                const char *message =
                    east_struct_get_field(outcome->data.variant.value, "message")->data.string.data;
                CHECK(strncmp(message, "patch: job 0: ", 14) == 0 && strstr(message, refusal),
                      "%s: the failure is not the job's, in its host's words: %s", what, message);
                /* The segment refused, its ask's name less ".want". */
                if (refused[0] != '\0') {
                    refused[strlen(refused) - strlen(".want")] = '\0';
                    CHECK(strstr(message, refused), "%s: the failure does not name %s: %s", what,
                          refused, message);
                }
            }
            east_value_release(result);
        }
        free(east_builtin_get_error());
        if (fmt_path(path, sizeof(path), "%s/out.beast2", dir))
            CHECK(!file_exists(path), "%s: a manifest is written", what);
    }
    east_value_release(expected);
    return fmt_path(path, sizeof(path), "%s/out.beast2.segments", dir)
               ? count_files(path, ".beast2")
               : 0;
}

/* The corpus's patch unit of several jobs of one delta whose host places
 * segments: the collections its delta changes, and how many segments of them
 * the changes land in. */
#define HOSTED_JOBS_CASE "patch-delta-fetch"
#define HOSTED_JOBS_LAND 7
static const char *const HOSTED_JOBS_BASES[] = {"base-1", "base-4", "base-7", "base-9"};
#define NUM_HOSTED_JOBS_BASES (sizeof(HOSTED_JOBS_BASES) / sizeof(*HOSTED_JOBS_BASES))

/* A unit of several jobs of one delta, under a host that answers nothing until
 * the unit has asked for every segment the changes of all its jobs land in: one
 * that asked a job at a time would wait for its first job's, and never ask for
 * its second's. */
static void test_patch_host_jobs(const char *bin, const char *corpus, const char *scratch)
{
    static const char what[] = HOSTED_JOBS_CASE " (hosted)";
    char case_dir[4096], dir[4096], path[8192], unit[8192], err[8192];
    char segments[NUM_HOSTED_JOBS_BASES][8192];
    if (!fmt_path(case_dir, sizeof(case_dir), "%s/%s", corpus, HOSTED_JOBS_CASE) ||
        !fmt_path(dir, sizeof(dir), "%s/%s-hosted", scratch, HOSTED_JOBS_CASE) ||
        !fmt_path(path, sizeof(path), "%s/case.beast2", case_dir) ||
        !fmt_path(unit, sizeof(unit), "%s/unit.beast2", dir) ||
        !fmt_path(err, sizeof(err), "%s.stderr.txt", dir))
        return;
    EastValue *expected = load(path, case_type());
    CHECK(expected != NULL, "%s: case.beast2 does not decode", what);
    if (!expected) {
        free(east_builtin_get_error());
        return;
    }
    CHECK(copy_tree(case_dir, dir), "%s: cannot copy the case to %s", what, dir);
    for (size_t i = 0; i < NUM_HOSTED_JOBS_BASES; i++) {
        if (!fmt_path(segments[i], sizeof(segments[i]), "%s/%s.beast2.segments", dir,
                      HOSTED_JOBS_BASES[i])) {
            east_value_release(expected);
            return;
        }
        rename_files(segments[i], ".beast2", ".beast2.held");
        CHECK(count_files(segments[i], ".held") > 0, "%s: the case stages no segment of %s", what,
              HOSTED_JOBS_BASES[i]);
    }

    pid_t pid = fork();
    if (pid == 0) {
        if (!freopen(err, "w", stderr)) _exit(126);
        execl(bin, bin, "exec", unit, (char *)NULL);
        _exit(127);
    }
    CHECK(pid > 0, "%s: the runner did not start", what);

    /* Ten seconds for the unit: it does its work in well under one, and one that
     * waits a job at a time never ends. */
    size_t together = 0;
    int status = 0;
    bool ended = pid <= 0;
    for (int tick = 0; !ended && tick < 1000; tick++) {
        size_t asks = 0;
        for (size_t i = 0; i < NUM_HOSTED_JOBS_BASES; i++)
            asks += count_files(segments[i], ".want");
        if (together == 0 && asks >= HOSTED_JOBS_LAND) together = asks;
        for (size_t i = 0; together > 0 && i < NUM_HOSTED_JOBS_BASES; i++)
            answer_asks(segments[i], NULL, NULL);
        ended = waitpid(pid, &status, WNOHANG) == pid;
        if (!ended) {
            struct timespec pause = {0, 10 * 1000 * 1000};
            nanosleep(&pause, NULL);
        }
    }
    size_t asked = 0;
    for (size_t i = 0; i < NUM_HOSTED_JOBS_BASES; i++)
        asked += count_files(segments[i], ".want");
    if (!ended) {
        kill(pid, SIGKILL);
        waitpid(pid, &status, 0);
    }
    CHECK(ended,
          "%s: the unit did not end: it asked for %zu segments and waited, where its jobs' "
          "changes land in %d",
          what, asked, HOSTED_JOBS_LAND);
    CHECK(together == HOSTED_JOBS_LAND,
          "%s: the unit asked for %zu segments before any was placed, where its jobs' changes land "
          "in %d",
          what, together, HOSTED_JOBS_LAND);
    hold_case(what, dir, expected, ended && WIFEXITED(status) ? WEXITSTATUS(status) : -1, true);
    east_value_release(expected);
}

#endif /* !_WIN32 */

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

/* What a program prints reaches stdout as it printed it, byte for byte, on
 * every system: the same program given its platform prints a line, and then
 * `run` prints what it returned. */
static void test_prints_its_own_bytes(const char *bin, const char *scratch)
{
    static const char want[] = "called\n1\n";
    char out[8192], full[20000];
    if (!fmt_path(out, sizeof(out), "%s/printed.txt", scratch)) return;
#ifdef _WIN32
    /* cmd.exe strips a leading quote unless the whole line is re-quoted. */
    if (!fmt_path(full, sizeof(full),
                  "\"\"%s\" run \"%s/platform_call.beast2\" -p east-c-std > \"%s\"\"", bin,
                  EAST_CLI_FIXTURES, out))
        return;
#else
    if (!fmt_path(full, sizeof(full),
                  "\"%s\" run \"%s/platform_call.beast2\" -p east-c-std > \"%s\"", bin,
                  EAST_CLI_FIXTURES, out))
        return;
#endif
    CHECK(system(full) == 0, "prints its own bytes: the program did not run");
    size_t len = 0;
    uint8_t *printed = read_file(out, &len);
    CHECK(printed && len == strlen(want) && memcmp(printed, want, len) == 0,
          "prints its own bytes: %zu bytes, expected %zu:\n%s", len, strlen(want),
          printed ? (const char *)printed : "?");
    free(printed);
}

/* A unit that does not read, as one of another release may not, exits 2, says
 * why, and leaves no result: e3 tells by that that the unit has not failed. */
static void test_unread_unit(const char *bin, const char *scratch)
{
    char dir[4096], unit[8192], err[8192], result[8192];
    if (!fmt_path(dir, sizeof(dir), "%s/unread", scratch)) return;
    CHECK(copy_tree(EAST_CLI_FIXTURES, dir), "unread: cannot copy the fixtures to %s", dir);
    if (!fmt_path(unit, sizeof(unit), "%s/platform_call_unit.beast2", dir) ||
        !fmt_path(err, sizeof(err), "%s.stderr.txt", dir) ||
        !fmt_path(result, sizeof(result), "%s/platform_call_result.beast2", dir))
        return;
    size_t len = 0;
    uint8_t *bytes = read_file(unit, &len);
    FILE *f = bytes ? east_fopen_write(unit, "wb") : NULL;
    bool cut = f && fwrite(bytes, 1, len / 2, f) == len / 2;
    if (f) cut = fclose(f) == 0 && cut;
    free(bytes);
    CHECK(cut, "unread: cannot cut %s short", unit);

    int rc = run_exec(bin, unit, err);
    CHECK(rc == 2, "unread: exit %d, expected 2", rc);
    uint8_t *said = read_file(err, &len);
    CHECK(said && strncmp((const char *)said, "Error: exec ", 12) == 0,
          "unread: its stderr does not say why: %s", said ? (const char *)said : "?");
    free(said);
    CHECK(!file_exists(result), "unread: a result is left");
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
     * starts from fresh copies. The letters are U+00E9 and U+6F22, as UTF-8:
     * no one of Windows' older code pages for the West holds the second. */
    char scratch[] = "cli_exec_\xc3\xa9\xe6\xbc\xa2_XXXXXX";
    if (!mkdtemp(scratch)) {
        fprintf(stderr, "cannot create a scratch directory\n");
        return 2;
    }
    test_no_platform(argv[1], scratch);
    test_prints_its_own_bytes(argv[1], scratch);
    test_unread_unit(argv[1], scratch);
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
    test_deep_paths(argv[1], corpus, scratch);
#ifndef _WIN32
    test_patch_host(argv[1], corpus, scratch, NULL, -1);
    test_patch_host(argv[1], corpus, scratch, "the store is closed", -1);
    /* Each segment its ops land in refused in turn, the others placed: one of
     * them is the last the job comes to, after it has written what the ops
     * before it made. */
    size_t begun = 0;
    for (int only = 0; only < HOSTED_OPS; only++)
        begun += test_patch_host(argv[1], corpus, scratch, "the store is closed", only);
    CHECK(begun > 0, "no job had written a segment before it came to the one refused");
    test_patch_host_jobs(argv[1], corpus, scratch);
#endif
    size_t count = names->data.array.len;
    east_value_release(names);
    if (failures > 0) {
        fprintf(stderr, "%d failure(s); the cases ran in %s\n", failures, scratch);
        return 1;
    }
    remove_tree(scratch);
    printf("cli exec gate: a unit given no platform fails naming it, a patch unit asks its host "
           "for its segments together, and all %zu corpus cases pass\n",
           count);
    return 0;
}
