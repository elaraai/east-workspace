/*
 * Standard platform functions gate: what they accept and refuse, held to what
 * the Node platform's do.
 *
 *   - text from outside (a file, the environment, a directory entry's name)
 *     decoded as Node decodes UTF-8: each maximal ill-formed subsequence is
 *     one U+FFFD, and only a fetch body's byte order mark is dropped;
 *   - fs: a delete, a directory made or a directory read that fails says so;
 *     every entry a directory read lists is held by the array alone, and on
 *     POSIX they come in the order Node's readdirSync gives (libuv's, by
 *     their bytes); on POSIX a file a write creates has mode 0644 under any
 *     umask;
 *   - crypto and random: a negative length, a geometric p outside (0, 1), a
 *     Poisson rate that is not positive and draws no Integer holds are
 *     refused; a range as wide as the Integers stays inside it;
 *   - time: zone names no IANA zone has are refused before any lookup, a
 *     name the tz database has no zone for is refused as Node refuses it, and
 *     the TZif reader reads no further than a file's bytes, whatever counts
 *     its header gives;
 *   - fetch: another scheme than http or https, a header that cannot be sent
 *     and a GET with a body are refused before any request.
 *
 * Functions are called through their registrations, with the arguments their
 * signatures declare. Run under ASan/LSan for what the decoders, the TZif
 * reader and the directory read allocate.
 */
#include <east/east.h>
#include <east/compat.h>
#include <east/type_of_type.h>
#include <east_std/east_std.h>

#include "../src/std_internal.h"
#include "../src/tzfile.h"

#include <errno.h>
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#ifndef _WIN32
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

static PlatformRegistry *g_platform;

/* Calls the registered function `name` with `args` (each released after). */
static EvalResult call(const char *name, EastValue **args, size_t num_args)
{
    PlatformFunction *pf = platform_registry_lookup(g_platform, name);
    if (!pf) {
        fprintf(stderr, "no platform function %s\n", name);
        exit(2);
    }
    EvalResult r = pf->fn(args, num_args, pf->input_types, num_args, pf->output_type);
    for (size_t i = 0; i < num_args; i++)
        east_value_release(args[i]);
    return r;
}

/* Whether `r` failed with a message holding `text`; frees it. */
static bool refused_with(EvalResult r, const char *text)
{
    bool ok = r.status == EVAL_ERROR && r.error_message && strstr(r.error_message, text);
    if (!ok)
        fprintf(stderr, "expected an error holding \"%s\", got status %d: %s\n", text,
                (int)r.status, r.error_message ? r.error_message : "");
    if (r.status == EVAL_OK && r.value) east_value_release(r.value);
    eval_result_free(&r);
    return ok;
}

/* Whether `v` is the String of exactly `len` bytes `bytes`. */
static bool string_is(EastValue *v, const char *bytes, size_t len)
{
    return v && v->kind == EAST_VAL_STRING && v->data.string.len == len &&
           memcmp(v->data.string.data, bytes, len) == 0;
}

#define FFFD "\xEF\xBF\xBD"

static void test_text_decoding(void)
{
    static const struct {
        const char *in;
        size_t in_len;
        const char *out;
        size_t out_len;
    } cases[] = {
        {"plain ascii", 11, "plain ascii", 11},
        {"caf\xC3\xA9 \xE2\x82\xAC \xF0\x9F\x98\x80", 14,
         "caf\xC3\xA9 \xE2\x82\xAC \xF0\x9F\x98\x80", 14},
        /* a sequence cut short by the end: one U+FFFD */
        {"ab\xF0\x9F\x98", 5, "ab" FFFD, 5},
        {"\xE2\x82", 2, FFFD, 3},
        /* a lead byte that never leads */
        {"\x80x\xFF", 3, FFFD "x" FFFD, 7},
        /* overlong forms, surrogates and past U+10FFFF: each byte its own */
        {"\xC0\xAF", 2, FFFD FFFD, 6},
        {"\xE0\x80\x80", 3, FFFD FFFD FFFD, 9},
        {"\xED\xA0\x80", 3, FFFD FFFD FFFD, 9},
        {"\xF4\x90\x80\x80", 4, FFFD FFFD FFFD FFFD, 12},
        /* a lead whose continuation is missing: the next byte read anew */
        {"\xC3(", 2, FFFD "(", 4},
        {"\xE2\x82(", 3, FFFD "(", 4},
        /* a NUL is a character like any other */
        {"a\0b", 3, "a\0b", 3},
        /* a long ASCII run before the fault, past the eight-byte steps */
        {"0123456789abcdef\xC3", 17, "0123456789abcdef" FFFD, 19},
    };
    for (size_t i = 0; i < sizeof cases / sizeof cases[0]; i++) {
        EastValue *v = east_std_text(cases[i].in, cases[i].in_len, false);
        CHECK(string_is(v, cases[i].out, cases[i].out_len), "text case %zu decodes otherwise", i);
        if (v) east_value_release(v);
    }
    /* A byte order mark: kept, unless asked to drop it (a fetch body). */
    EastValue *kept = east_std_text("\xEF\xBB\xBFhi", 5, false);
    EastValue *dropped = east_std_text("\xEF\xBB\xBFhi", 5, true);
    CHECK(string_is(kept, "\xEF\xBB\xBFhi", 5), "a byte order mark is kept");
    CHECK(string_is(dropped, "hi", 2), "a byte order mark is dropped");
    east_value_release(kept);
    east_value_release(dropped);
    /* Latin-1: each byte its code point */
    EastValue *latin1 = east_std_latin1("a\xE9\xFF", 3);
    CHECK(string_is(latin1, "a\xC3\xA9\xC3\xBF", 5), "Latin-1 decodes otherwise");
    east_value_release(latin1);
}

/* Writes `len` bytes to `path`. */
static bool write_bytes(const char *path, const char *bytes, size_t len)
{
    FILE *f = east_fopen_write(path, "wb");
    if (!f) return false;
    bool ok = fwrite(bytes, 1, len, f) == len;
    return fclose(f) == 0 && ok;
}

static void test_fs(void)
{
    /* A file that is not UTF-8 reads as Node reads it. */
    CHECK(write_bytes("std_platform_text.txt", "ok\xFF\xC3", 4), "write failed");
    EvalResult r = call("fs_read_file", (EastValue *[]){east_string("std_platform_text.txt")}, 1);
    CHECK(r.status == EVAL_OK && string_is(r.value, "ok" FFFD FFFD, 8),
          "fs_read_file of ill-formed UTF-8: %s", r.error_message ? r.error_message : "");
    if (r.status == EVAL_OK) east_value_release(r.value);
    eval_result_free(&r);

    /* A delete that fails says so. */
    remove("std_platform_missing.txt");
    CHECK(refused_with(
              call("fs_delete_file", (EastValue *[]){east_string("std_platform_missing.txt")}, 1),
              "Failed to delete file std_platform_missing.txt"),
          "deleting a missing file");
    r = call("fs_delete_file", (EastValue *[]){east_string("std_platform_text.txt")}, 1);
    CHECK(r.status == EVAL_OK, "deleting a file: %s", r.error_message ? r.error_message : "");
    eval_result_free(&r);

    /* Making a directory: one already there is no failure; a file in the way,
     * or no name at all, is. */
    r = call("fs_create_directory", (EastValue *[]){east_string("std_platform_dir/a/b")}, 1);
    CHECK(r.status == EVAL_OK, "making nested directories: %s",
          r.error_message ? r.error_message : "");
    eval_result_free(&r);
    r = call("fs_create_directory", (EastValue *[]){east_string("std_platform_dir/a/b/")}, 1);
    CHECK(r.status == EVAL_OK, "making a directory that is there: %s",
          r.error_message ? r.error_message : "");
    eval_result_free(&r);
    CHECK(write_bytes("std_platform_dir/file", "x", 1), "write failed");
    CHECK(refused_with(
              call("fs_create_directory", (EastValue *[]){east_string("std_platform_dir/file")}, 1),
              "Failed to create directory std_platform_dir/file"),
          "making a directory where a file is");
    CHECK(refused_with(call("fs_create_directory",
                            (EastValue *[]){east_string("std_platform_dir/file/sub")}, 1),
                       "Failed to create directory std_platform_dir/file/sub"),
          "making a directory under a file");
    CHECK(refused_with(call("fs_create_directory", (EastValue *[]){east_string("")}, 1),
                       "Failed to create directory"),
          "making a directory of no name");

    /* Reading a directory: its entries, each held by the array alone; a
     * directory that cannot be read says so. */
    r = call("fs_read_directory", (EastValue *[]){east_string("std_platform_dir")}, 1);
    CHECK(r.status == EVAL_OK && r.value && east_array_len(r.value) == 2,
          "reading a directory of two entries: %s", r.error_message ? r.error_message : "");
    if (r.status == EVAL_OK) {
        for (size_t i = 0; i < east_array_len(r.value); i++)
            CHECK(east_array_get(r.value, i)->ref_count == 1,
                  "entry %zu is held by %d, not the array alone", i,
                  east_array_get(r.value, i)->ref_count);
        east_value_release(r.value);
    }
    eval_result_free(&r);
    CHECK(refused_with(call("fs_read_directory",
                            (EastValue *[]){east_string("std_platform_no_such_dir")}, 1),
                       "Failed to read directory std_platform_no_such_dir"),
          "reading a directory that is not there");
#ifdef __linux__
    /* A name that is not UTF-8, as Node lists it. */
    CHECK(write_bytes("std_platform_dir/n\xFF", "x", 1), "write failed");
    r = call("fs_read_directory", (EastValue *[]){east_string("std_platform_dir")}, 1);
    bool found = false;
    for (size_t i = 0; r.status == EVAL_OK && i < east_array_len(r.value); i++)
        found = found || string_is(east_array_get(r.value, i), "n" FFFD, 4);
    CHECK(found, "a name that is not UTF-8 is not listed as n\\uFFFD");
    if (r.status == EVAL_OK) east_value_release(r.value);
    eval_result_free(&r);
    remove("std_platform_dir/n\xFF");
#endif
    remove("std_platform_dir/file");
    rmdir("std_platform_dir/a/b");
    rmdir("std_platform_dir/a");
    rmdir("std_platform_dir");

#ifndef _WIN32
    /* The entries in the order Node's readdirSync lists them on POSIX:
     * libuv's scandir sorts them by their bytes, whatever order the directory
     * keeps them in — "B" before "_x" and "a", which an order that folds case
     * would put it after, and "10" before "9". The names stay distinct when
     * case is folded and have no other normalized form (U+00F8 decomposes to
     * nothing), so a file system that folds case or normalizes names, as
     * macOS's may, holds every one as it was made. */
    static const char *const made[] = {"zeta", "c", "B", "_x", "a", "10", "9", "\xC3\xB8"};
    static const char *const listed[] = {"10", "9", "B", "_x", "a", "c", "zeta", "\xC3\xB8"};
    const size_t entries = sizeof made / sizeof made[0];
    r = call("fs_create_directory", (EastValue *[]){east_string("std_platform_order")}, 1);
    eval_result_free(&r);
    char entry_path[64];
    for (size_t i = 0; i < entries; i++) {
        snprintf(entry_path, sizeof entry_path, "std_platform_order/%s", made[i]);
        CHECK(write_bytes(entry_path, "x", 1), "write failed");
    }
    r = call("fs_read_directory", (EastValue *[]){east_string("std_platform_order")}, 1);
    CHECK(r.status == EVAL_OK && r.value && east_array_len(r.value) == entries,
          "reading a directory of %zu entries: %s", entries,
          r.error_message ? r.error_message : "");
    for (size_t i = 0; r.status == EVAL_OK && i < entries && i < east_array_len(r.value); i++) {
        EastValue *name = east_array_get(r.value, i);
        CHECK(string_is(name, listed[i], strlen(listed[i])), "entry %zu is %.*s, not %s", i,
              (int)name->data.string.len, name->data.string.data, listed[i]);
    }
    if (r.status == EVAL_OK) east_value_release(r.value);
    eval_result_free(&r);
    for (size_t i = 0; i < entries; i++) {
        snprintf(entry_path, sizeof entry_path, "std_platform_order/%s", made[i]);
        remove(entry_path);
    }
    rmdir("std_platform_order");
#endif
}

#ifndef _WIN32
/* A file the write functions create is no one else's to write: under
 * umask(0) its mode is 0644 — Node's would be 0666, a difference east-c makes
 * on purpose (fs.c). */
static void test_fs_modes(void)
{
    static const char *const fns[] = {"fs_write_file", "fs_append_file", "fs_write_file_bytes"};
    const char *path = "std_platform_mode.txt";
    mode_t old = umask(0);
    for (size_t i = 0; i < sizeof fns / sizeof fns[0]; i++) {
        remove(path);
        EastValue *content = i == 2 ? east_blob((const uint8_t *)"x", 1) : east_string("x");
        EvalResult r = call(fns[i], (EastValue *[]){east_string(path), content}, 2);
        CHECK(r.status == EVAL_OK, "%s: %s", fns[i], r.error_message ? r.error_message : "");
        eval_result_free(&r);
        struct stat st;
        int mode = stat(path, &st) == 0 ? (int)(st.st_mode & 07777) : -1;
        CHECK(mode == 0644, "%s creates mode %o under umask 0, not 644", fns[i], (unsigned)mode);
    }
    remove(path);
    umask(old);
}
#endif

static void test_env(void)
{
#ifndef _WIN32
    setenv("STD_PLATFORM_VALUE", "x\xFFy", 1);
    EvalResult r = call("env_get", (EastValue *[]){east_string("STD_PLATFORM_VALUE")}, 1);
    CHECK(r.status == EVAL_OK && r.value && r.value->kind == EAST_VAL_VARIANT &&
              string_is(r.value->data.variant.value, "x" FFFD "y", 5),
          "an environment value that is not UTF-8 is not read as Node reads it");
    if (r.status == EVAL_OK) east_value_release(r.value);
    eval_result_free(&r);
    unsetenv("STD_PLATFORM_VALUE");
#endif
}

static void test_crypto(void)
{
    CHECK(refused_with(call("crypto_random_bytes", (EastValue *[]){east_integer(-1)}, 1),
                       "Failed to generate random bytes"),
          "a negative length");
    EvalResult r = call("crypto_random_bytes", (EastValue *[]){east_integer(0)}, 1);
    CHECK(r.status == EVAL_OK && r.value && r.value->data.blob.len == 0, "a zero length");
    if (r.status == EVAL_OK) east_value_release(r.value);
    eval_result_free(&r);
    r = call("crypto_uuid", NULL, 0);
    CHECK(r.status == EVAL_OK && r.value && r.value->data.string.len == 36 &&
              r.value->data.string.data[14] == '4',
          "a v4 UUID");
    if (r.status == EVAL_OK) east_value_release(r.value);
    eval_result_free(&r);
}

static void test_random(void)
{
    EvalResult r = call("random_seed", (EastValue *[]){east_integer(42)}, 1);
    eval_result_free(&r);

    /* Ranges as wide as the Integers, drawn many times, stay inside them. */
    static const int64_t ranges[3][2] = {{INT64_MIN, INT64_MAX}, {-1, INT64_MAX}, {INT64_MIN, 0}};
    for (size_t k = 0; k < 3; k++) {
        int outside = 0;
        for (int i = 0; i < 1000; i++) {
            r = call("random_range",
                     (EastValue *[]){east_integer(ranges[k][0]), east_integer(ranges[k][1])}, 2);
            if (!(r.status == EVAL_OK && r.value->data.integer >= ranges[k][0] &&
                  r.value->data.integer <= ranges[k][1]))
                outside++;
            if (r.status == EVAL_OK) east_value_release(r.value);
            eval_result_free(&r);
        }
        CHECK(outside == 0, "random_range %zu drew %d of 1000 outside its range", k, outside);
    }
    CHECK(refused_with(call("random_range", (EastValue *[]){east_integer(5), east_integer(1)}, 2),
                       "Invalid range: min (5) > max (1)"),
          "an empty range");

    static const double bad_p[] = {0.0, 1.0, -0.5, 2.0, NAN};
    for (size_t i = 0; i < sizeof bad_p / sizeof bad_p[0]; i++)
        CHECK(refused_with(call("random_geometric", (EastValue *[]){east_float(bad_p[i])}, 1),
                           "Expected p to be in (0, 1)"),
              "geometric p %zu", i);
    /* 1 - p rounds to 1: no finite count of trials. */
    CHECK(refused_with(call("random_geometric", (EastValue *[]){east_float(1e-300)}, 1),
                       "cannot be converted to an Integer"),
          "a geometric p too small for any count");

    static const double bad_lambda[] = {0.0, -1.0, NAN};
    for (size_t i = 0; i < sizeof bad_lambda / sizeof bad_lambda[0]; i++)
        CHECK(refused_with(call("random_poisson", (EastValue *[]){east_float(bad_lambda[i])}, 1),
                           "Expected lambda to be positive"),
              "Poisson rate %zu", i);
    CHECK(refused_with(call("random_poisson", (EastValue *[]){east_float(INFINITY)}, 1),
                       "cannot be converted to an Integer"),
          "an infinite Poisson rate");
    CHECK(refused_with(call("random_poisson", (EastValue *[]){east_float(1e300)}, 1),
                       "cannot be converted to an Integer"),
          "a Poisson rate whose draws no Integer holds");
    r = call("random_poisson", (EastValue *[]){east_float(3.0)}, 1);
    CHECK(r.status == EVAL_OK && r.value->data.integer >= 0, "a Poisson draw");
    if (r.status == EVAL_OK) east_value_release(r.value);
    eval_result_free(&r);
}

static void test_zone_names(void)
{
    static const struct {
        const char *name;
        size_t len;
    } refused[] = {
        {"/etc/passwd", 11},
        {":/dev/stdin", 11},
        {"../../etc/passwd", 16},
        {"Europe/../UTC", 13},
        {"", 0},
        {"UTC\0/x", 6},
    };
    for (size_t i = 0; i < sizeof refused / sizeof refused[0]; i++) {
        CHECK(!east_tzfile_name_ok(refused[i].name, refused[i].len), "zone name %zu passes", i);
        CHECK(refused_with(call("time_get_timezone_offset",
                                (EastValue *[]){east_datetime(0),
                                                east_string_len(refused[i].name, refused[i].len)},
                                2),
                           "Invalid IANA timezone"),
              "zone name %zu is looked up", i);
    }
    CHECK(east_tzfile_name_ok("America/New_York", 16), "an IANA name is refused");
#ifdef _WIN32
    /* The embedded database (POSIX looks zones up in TZDIR: test_tzif_reader) */
    EvalResult r =
        call("time_get_timezone_offset", (EastValue *[]){east_datetime(0), east_string("UTC")}, 2);
    CHECK(r.status == EVAL_OK && r.value->data.integer == 0, "UTC: %s",
          r.error_message ? r.error_message : "");
    if (r.status == EVAL_OK) east_value_release(r.value);
    eval_result_free(&r);
    CHECK(refused_with(call("time_get_timezone_offset",
                            (EastValue *[]){east_datetime(0), east_string("Nowhere/At_All")}, 2),
                       "Invalid IANA timezone: \"Nowhere/At_All\""),
          "a zone the database does not have");
#endif
}

/* Appends a big-endian u32. */
static size_t put_u32(unsigned char *p, uint32_t v)
{
    p[0] = (unsigned char)(v >> 24);
    p[1] = (unsigned char)(v >> 16);
    p[2] = (unsigned char)(v >> 8);
    p[3] = (unsigned char)v;
    return 4;
}

/* A TZif header of `version` with the six counts, at `p`. */
static size_t tzif_header(unsigned char *p, char version, const uint32_t counts[6])
{
    memset(p, 0, 44);
    memcpy(p, "TZif", 4);
    p[4] = (unsigned char)version;
    for (size_t i = 0; i < 6; i++)
        put_u32(p + 20 + 4 * i, counts[i]);
    return 44;
}

static void test_tzif_reader(void)
{
#if !defined(_WIN32)
    /* The reader is given TZDIR's files directly (the POSIX build looks zones
     * up through TZ; Windows reads its embedded database). */
    char dir[] = "std_platform_tzXXXXXX";
    CHECK(mkdtemp(dir) != NULL, "mkdtemp failed");
    setenv("TZDIR", dir, 1);
    char path[256];

    /* One type, offset +01:00, no transitions: 60 minutes. */
    unsigned char good[64];
    size_t n = tzif_header(good, '\0', (const uint32_t[6]){0, 0, 0, 0, 1, 4});
    n += put_u32(good + n, 3600);
    good[n++] = 0; /* isdst */
    good[n++] = 0; /* abbreviation index */
    memcpy(good + n, "ABC", 4);
    n += 4;
    snprintf(path, sizeof path, "%s/Good", dir);
    CHECK(write_bytes(path, (const char *)good, n), "write failed");
    int64_t minutes = 0;
    CHECK(east_tzfile_offset_minutes("Good", 0, &minutes) == 0 && minutes == 60,
          "a one-type zone: %lld minutes", (long long)minutes);

    /* Through the platform function: a zone the database has is answered —
     * by the C library, which reads TZDIR where it is glibc — and one it does
     * not have is refused as Node refuses it, where the C library would have
     * answered UTC. */
#ifdef __GLIBC__
    EvalResult r =
        call("time_get_timezone_offset", (EastValue *[]){east_datetime(0), east_string("Good")}, 2);
    CHECK(r.status == EVAL_OK && r.value->data.integer == 60, "Good: %s",
          r.error_message ? r.error_message : "");
    if (r.status == EVAL_OK) east_value_release(r.value);
    eval_result_free(&r);
#endif
    CHECK(refused_with(call("time_get_timezone_offset",
                            (EastValue *[]){east_datetime(0), east_string("Nowhere/At_All")}, 2),
                       "Invalid IANA timezone: \"Nowhere/At_All\". Use a valid IANA timezone name"),
          "a zone the database does not have");
    CHECK(refused_with(call("time_get_timezone_offset",
                            (EastValue *[]){east_datetime(0), east_string("Short")}, 2),
                       "Invalid IANA timezone: \"Short\""),
          "a zone name with no file");

    /* Counts far past the file's bytes, in the v1 block and in the v2 block
     * the v1 one is skipped for: refused without a read outside the file. */
    static const uint32_t huge[3][6] = {
        {0, 0, 0, 0xFFFFFFFFu, 0xFFFFFFFFu, 0},
        {0, 0, 0, 0x40000000u, 1, 0},
        {0xFFFFFFFFu, 0xFFFFFFFFu, 0xFFFFFFFFu, 0xFFFFFFFFu, 0xFFFFFFFFu, 0xFFFFFFFFu},
    };
    for (size_t i = 0; i < 3; i++) {
        unsigned char bad[160];
        memset(bad, 0, sizeof bad);
        size_t m = tzif_header(bad, '\0', huge[i]);
        snprintf(path, sizeof path, "%s/BadV1_%zu", dir, i);
        CHECK(write_bytes(path, (const char *)bad, m + 16), "write failed");
        char zone[32];
        snprintf(zone, sizeof zone, "BadV1_%zu", i);
        CHECK(east_tzfile_offset_minutes(zone, 0, &minutes) != 0, "v1 counts %zu are read", i);
        remove(path);

        m = tzif_header(bad, '2', (const uint32_t[6]){0, 0, 0, 0, 1, 4});
        m += put_u32(bad + m, 0);
        bad[m++] = 0;
        bad[m++] = 0;
        memcpy(bad + m, "UTC", 4);
        m += 4;
        m += tzif_header(bad + m, '2', huge[i]);
        snprintf(path, sizeof path, "%s/BadV2_%zu", dir, i);
        CHECK(write_bytes(path, (const char *)bad, m + 16), "write failed");
        snprintf(zone, sizeof zone, "BadV2_%zu", i);
        CHECK(east_tzfile_offset_minutes(zone, 0, &minutes) != 0, "v2 counts %zu are read", i);
        remove(path);
    }
    /* A file shorter than a header. */
    snprintf(path, sizeof path, "%s/Short", dir);
    CHECK(write_bytes(path, "TZif2", 5), "write failed");
    CHECK(east_tzfile_offset_minutes("Short", 0, &minutes) != 0, "a short file is read");
    remove(path);
    snprintf(path, sizeof path, "%s/Good", dir);
    remove(path);
    rmdir(dir);
    /* No database at all: said so, rather than taken for an unknown name. */
    char message[128];
    snprintf(message, sizeof message, "no time zone database at %s", dir);
    CHECK(refused_with(call("time_get_timezone_offset",
                            (EastValue *[]){east_datetime(0), east_string("Good")}, 2),
                       message),
          "a database that is not there");
    unsetenv("TZDIR");
#endif
}

/* A FetchRequestConfig: `method`, one header, and a body when `body` is
 * given. */
static EastValue *request_config(const char *url, const char *method, const char *header,
                                 const char *value, const char *body)
{
    PlatformFunction *pf = platform_registry_lookup(g_platform, "fetch_request");
    EastType *config_type = pf->input_types[0];
    EastType *method_type = config_type->data.struct_.fields[1].type;
    EastType *headers_type = config_type->data.struct_.fields[2].type;
    EastType *body_type = config_type->data.struct_.fields[3].type;
    EastValue *headers = east_dict_new(headers_type->data.dict.key, headers_type->data.dict.value);
    if (header) {
        EastValue *k = east_string(header), *v = east_string(value);
        east_dict_set(headers, k, v);
        east_value_release(k);
        east_value_release(v);
    }
    EastValue *b = body ? east_string(body) : NULL;
    EastValue *fields[4] = {east_string(url), east_variant_new(method, east_null(), method_type),
                            headers,
                            b ? east_variant_new("some", b, body_type)
                              : east_variant_new("none", east_null(), body_type)};
    if (b) east_value_release(b);
    static const char *names[4] = {"url", "method", "headers", "body"};
    return east_struct_new_owned(names, fields, 4, config_type);
}

static void test_fetch_refusals(void)
{
    /* Another scheme, or none: refused before any request. */
    CHECK(refused_with(call("fetch_get", (EastValue *[]){east_string("file:///etc/passwd")}, 1),
                       "Failed to fetch file:///etc/passwd: only http and https URLs are "
                       "fetched, not file"),
          "a file: URL");
    CHECK(
        refused_with(call("fetch_get_bytes", (EastValue *[]){east_string("ftp://127.0.0.1/x")}, 1),
                     "only http and https URLs are fetched, not ftp"),
        "an ftp: URL");
    CHECK(refused_with(
              call("fetch_post",
                   (EastValue *[]){east_string("gopher://127.0.0.1/"), east_string("body")}, 2),
              "Failed to post to gopher://127.0.0.1/: only http and https"),
          "a gopher: URL");
    CHECK(refused_with(call("fetch_get", (EastValue *[]){east_string("example.com/x")}, 1),
                       "Failed to parse URL from example.com/x"),
          "a URL with no scheme");
    CHECK(refused_with(
              call("fetch_request",
                   (EastValue *[]){request_config("dict://127.0.0.1:1/", "GET", NULL, NULL, NULL)},
                   1),
              "only http and https URLs are fetched, not dict"),
          "a dict: URL");

    /* Headers Node's Headers refuses; a GET or HEAD with a body. */
    CHECK(refused_with(call("fetch_request",
                            (EastValue *[]){request_config("http://127.0.0.1:1/", "GET", "X-Ok",
                                                           "a\r\nX-Injected: 1", NULL)},
                            1),
                       "is an invalid header value"),
          "a header value holding CR LF");
    CHECK(refused_with(call("fetch_request",
                            (EastValue *[]){request_config("http://127.0.0.1:1/", "GET", "Bad Name",
                                                           "v", NULL)},
                            1),
                       "\"Bad Name\" is an invalid header name"),
          "a header name holding a space");
    CHECK(refused_with(call("fetch_request",
                            (EastValue *[]){request_config("http://127.0.0.1:1/", "GET", "X-Wide",
                                                           "\xE2\x82\xAC", NULL)},
                            1),
                       "past U+00FF"),
          "a header value holding U+20AC");
    CHECK(refused_with(call("fetch_request",
                            (EastValue *[]){
                                request_config("http://127.0.0.1:1/", "HEAD", NULL, NULL, "body")},
                            1),
                       "Request with GET/HEAD method cannot have body."),
          "a HEAD with a body");
}

int main(void)
{
    east_type_of_type_init();
    g_platform = platform_registry_new();
    east_std_register_all(g_platform);

    test_text_decoding();
    test_fs();
#ifndef _WIN32
    test_fs_modes();
#endif
    test_env();
    test_crypto();
    test_random();
    test_zone_names();
    test_tzif_reader();
    test_fetch_refusals();

    platform_registry_release(g_platform);
    east_type_registry_clear();
    if (failures) {
        fprintf(stderr, "%d failure(s)\n", failures);
        return 1;
    }
    printf("test_std_platform: OK\n");
    return 0;
}
