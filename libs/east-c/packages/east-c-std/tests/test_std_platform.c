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
 *   - a path that holds a NUL is refused by every function that takes one,
 *     never cut there, and a file is read to its end whatever size the system
 *     gives for it;
 *   - crypto and random: a negative length, an argument no distribution has
 *     and draws no Integer holds are refused; a range as wide as the Integers
 *     stays inside it;
 *   - time: zone names no IANA zone has are refused before any lookup, a
 *     name the tz database has no zone for is refused as Node refuses it, a
 *     zone goes by its file's rule after the last change it lists, and the
 *     TZif reader reads no further than a file's bytes, whatever counts its
 *     header gives;
 *   - fetch: another scheme than http or https, a header that cannot be sent
 *     and a GET with a body are refused before any request; a URL is written
 *     out as Node's URL writes it, and a body unpacked from gzip and deflate.
 *
 * Functions are called through their registrations, with the arguments their
 * signatures declare. Run under ASan/LSan for what the decoders, the TZif
 * reader and the directory read allocate.
 */
#include <east/east.h>
#include <east/compat.h>
#include <east/type_of_type.h>
#include <east/arena.h>
#include <east/checked.h>
#include <east_std/east_std.h>

#include "../src/http_message.h"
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

/* Every function that takes a path, given one that holds a NUL after the name
 * of a file that is there: refused, the file as it was. */
static void test_paths_with_a_nul(void)
{
    static const char path[] = "std_platform_kept\0.tmp";
    const size_t len = sizeof path - 1;
    CHECK(write_bytes("std_platform_kept", "kept", 4), "write failed");
    static const struct {
        const char *name;
        int second; /* 0: none; 1: a String; 2: a Blob */
        const char *says;
    } takers[] = {
        {"fs_read_file", 0, "Failed to read file std_platform_kept\xC0\x80.tmp: the path holds"},
        {"fs_read_file_bytes", 0, "Failed to read file bytes std_platform_kept\xC0\x80.tmp: the"},
        {"fs_write_file", 1, "the path holds a NUL"},
        {"fs_append_file", 1, "the path holds a NUL"},
        {"fs_write_file_bytes", 2, "the path holds a NUL"},
        {"fs_delete_file", 0, "the path holds a NUL"},
        {"fs_create_directory", 0, "the path holds a NUL"},
        {"fs_read_directory", 0, "the path holds a NUL"},
        {"json_open", 1, "json_open: the path holds a NUL"},
    };
    for (size_t i = 0; i < sizeof takers / sizeof takers[0]; i++) {
        EastValue *args[2] = {east_string_len(path, len), NULL};
        if (takers[i].second == 1) args[1] = east_string("");
        if (takers[i].second == 2) args[1] = east_blob((const uint8_t *)"x", 1);
        CHECK(refused_with(call(takers[i].name, args, args[1] ? 2 : 1), takers[i].says), "%s",
              takers[i].name);
    }
    static const char *const askers[] = {"fs_exists", "fs_is_file", "fs_is_directory"};
    for (size_t i = 0; i < 3; i++) {
        EvalResult r = call(askers[i], (EastValue *[]){east_string_len(path, len)}, 1);
        CHECK(r.status == EVAL_OK && !r.value->data.boolean, "%s finds it", askers[i]);
        if (r.status == EVAL_OK) east_value_release(r.value);
        eval_result_free(&r);
    }
    EvalResult r = call("fs_read_file", (EastValue *[]){east_string("std_platform_kept")}, 1);
    CHECK(r.status == EVAL_OK && string_is(r.value, "kept", 4), "the file is not as it was");
    if (r.status == EVAL_OK) east_value_release(r.value);
    eval_result_free(&r);
    remove("std_platform_kept");

    CHECK(refused_with(
              call("json_open_text",
                   (EastValue *[]){east_string("{\"a\":[1]}"), east_string_len("/a\0b", 4)}, 2),
              "a JSON Pointer cannot hold a NUL"),
          "a pointer that holds a NUL");
}

/* A file is read to its end: one whose size the system gives as 0, and one of
 * every length about the size the first read is made with. */
static void test_whole_files(void)
{
#ifdef __linux__
    EvalResult p = call("fs_read_file", (EastValue *[]){east_string("/proc/sys/kernel/ostype")}, 1);
    CHECK(p.status == EVAL_OK && string_is(p.value, "Linux\n", 6), "a file under /proc: %s",
          p.error_message ? p.error_message : "read otherwise");
    if (p.status == EVAL_OK) east_value_release(p.value);
    eval_result_free(&p);
#endif
    static char bytes[70000];
    for (size_t i = 0; i < sizeof bytes; i++)
        bytes[i] = (char)('a' + i % 26);
    static const size_t sizes[] = {0, 1, 4095, 4096, 4097, 65536, 70000};
    for (size_t i = 0; i < sizeof sizes / sizeof sizes[0]; i++) {
        CHECK(write_bytes("std_platform_whole", bytes, sizes[i]), "write failed");
        EvalResult r = call("fs_read_file", (EastValue *[]){east_string("std_platform_whole")}, 1);
        CHECK(r.status == EVAL_OK && string_is(r.value, bytes, sizes[i]), "%zu bytes as text",
              sizes[i]);
        if (r.status == EVAL_OK) east_value_release(r.value);
        eval_result_free(&r);
        r = call("fs_read_file_bytes", (EastValue *[]){east_string("std_platform_whole")}, 1);
        CHECK(r.status == EVAL_OK && r.value->data.blob.len == sizes[i] &&
                  (sizes[i] == 0 || memcmp(r.value->data.blob.data, bytes, sizes[i]) == 0),
              "%zu bytes", sizes[i]);
        if (r.status == EVAL_OK) east_value_release(r.value);
        eval_result_free(&r);
    }
    remove("std_platform_whole");
    CHECK(refused_with(call("fs_read_file", (EastValue *[]){east_string(".")}, 1),
                       "Failed to read file .: "),
          "reading a directory as a file");
}

/* URLs as Node's `new URL` writes them, and those its fetch refuses. */
static void test_urls(void)
{
    static const struct {
        const char *url;
        size_t len;
        const char *written;
    } cases[] = {
        {"http://h/a b", 12, "http://h/a%20b"},
        {"http://h/a\011b\012c", 14, "http://h/abc"},
        {"http://h/\303\251\?\303\251=\303\274#\303\251", 20, "http://h/%C3%A9\?%C3%A9=%C3%BC"},
        {"http://h/a\"<>`{}^|\\b\?a\"<>'`{}^|\\b", 33,
         "http://h/a%22%3C%3E%60%7B%7D^|/b\?a%22%3C%3E%27`{}^|\\b"},
        {"http://h/%zz%", 13, "http://h/%zz%"},
        {"http://h/a/./b/../c", 19, "http://h/a/c"},
        {"http://h/a/%2e/b/%2E%2e/c", 25, "http://h/a/c"},
        {"http://h/..", 11, "http://h/"},
        {"http://h/a/..", 13, "http://h/"},
        {"http://h/a/.", 12, "http://h/a/"},
        {"http://h/a//b/../", 17, "http://h/a//"},
        {"http://h/a/.../b", 16, "http://h/a/.../b"},
        {"http://h/a;b=c,d", 16, "http://h/a;b=c,d"},
        {"http://h/a\000b", 12, "http://h/a%00b"},
        {"http://h/\177\001", 11, "http://h/%7F"},
        {"http://h\?q", 10, "http://h/\?q"},
        {"http://h#f", 10, "http://h/"},
        {"http://h\?", 9, "http://h/"},
        {"http://h/\?b\?c", 13, "http://h/\?b\?c"},
        {"http://h/it's\?it's", 18, "http://h/it's\?it%27s"},
        {" \012 http://h/lead \011", 18, "http://h/lead"},
        {"http:/h/one", 11, "http://h/one"},
        {"http:h/none", 11, "http://h/none"},
        {"http:////h/many", 15, "http://h/many"},
        {"http:\\\\h\\back", 13, "http://h/back"},
        {"ht\012tp://h/x", 11, "http://h/x"},
        {"HTTPS://HOST.Example/Up", 23, "https://host.example/Up"},
        {"http://@h/u", 11, "http://h/u"},
        {"http://:@h/u", 12, "http://h/u"},
        {"http://h\?q@x", 12, "http://h/\?q@x"},
        {"http://h/p@x", 12, "http://h/p@x"},
        {"http://h:8080/x", 15, "http://h:8080/x"},
        {"http://h/a%20b", 14, "http://h/a%20b"},
        {"http://h/..a/.b", 15, "http://h/..a/.b"},
        {"http://h/a/b/../../../c", 23, "http://h/c"},
    };
    for (size_t i = 0; i < sizeof cases / sizeof cases[0]; i++) {
        char *refusal = NULL;
        char *url = http_url(cases[i].url, cases[i].len, "it", &refusal);
        CHECK(url && strcmp(url, cases[i].written) == 0, "URL %zu is written %s, not %s: %s", i,
              url ? url : "nothing", cases[i].written, refusal ? refusal : "");
        east_free(url);
        east_free(refusal);
    }
    static const struct {
        const char *url;
        size_t len;
        const char *says;
    } refused[] = {
        {"ftp://h/", 8, "only http and https URLs are fetched, not ftp"},
        {"", 0, "Failed to parse URL from "},
        {"nope", 4, "Failed to parse URL from nope"},
        {"//x/y", 5, "Failed to parse URL"},
        {"http://", 7, "Failed to parse URL"},
        {"http:///", 8, "Failed to parse URL"},
        {"http://\?q", 9, "Failed to parse URL"},
        {"http://a b/", 11, "Failed to parse URL"},
        {"http://a\000b/", 11, "Failed to parse URL"},
        {"http://user@h/", 14, "includes credentials"},
        {"http://user:pw@h/", 17, "includes credentials"},
        {"http://:pw@h/", 13, "includes credentials"},
        {"1http://h/", 10, "Failed to parse URL"},
    };
    for (size_t i = 0; i < sizeof refused / sizeof refused[0]; i++) {
        char *refusal = NULL;
        char *url = http_url(refused[i].url, refused[i].len, refused[i].url, &refusal);
        CHECK(!url && refusal && strstr(refusal, refused[i].says), "URL %zu: %s", i,
              url       ? url
              : refusal ? refusal
                        : "no reason");
        east_free(url);
        east_free(refusal);
    }
}

/* Bodies as zlib makes them, unpacked; and those that are damaged, cut short
 * or in a coding not known here, refused with a reason. */
static void test_content_codings(void)
{
    static const struct {
        const char *codings;
        const char *body;
        size_t len;
        const char *text;
        size_t text_len;
    } cases[] = {
        {"gzip",
         "\037\213\010\000\000\000\000\000\000\377\313H\315\311\311W\310@"
         "\220\000\200\210\371\345\021\000\000\000",
         28, "hello hello hello", 17},
        {"X-GZIP",
         "\037\213\010\000\000\000\000\000\000\377\313H\315\311\311W\310@"
         "\220\000\200\210\371\345\021\000\000\000",
         28, "hello hello hello", 17},
        {" gzip ",
         "\037\213\010\000\000\000\000\000\000\377\313H\315\311\311W\310@"
         "\220\000\200\210\371\345\021\000\000\000",
         28, "hello hello hello", 17},
        {"gzip",
         "\037\213\010\036\000\000\000\000\000\377\002\000xyname\000note\000\000\000\313H\315\311"
         "\311W\310@\220\000\200\210\371\345\021\000\000\000",
         44, "hello hello hello", 17},
        {"gzip",
         "\037\213\010\000\000\000\000\000\000\377KL\002\000mH\203\236\002\000\000\000\037\213\010"
         "\000\000\000\000\000\000\377KN\001\000\332\217\326E\002\000\000\000",
         44, "abcd", 4},
        {"gzip",
         "\037\213\010\000\000\000\000\000\000\377\313H\315\311\311W\310@"
         "\220\000\200\210\371\345\021\000\000\000tail",
         32, "hello hello hello", 17},
        {"gzip", "\037\213\010\000\000\000\000\000\000\377\003\000\000\000\000\000\000\000\000\000",
         20, "", 0},
        {"deflate", "x\234\313H\315\311\311W\310@\220\000:.\006}", 16, "hello hello hello", 17},
        {"deflate", "\313H\315\311\311W\310@\220\000", 10, "hello hello hello", 17},
        {"deflate, gzip",
         "\037\213\010\000\000\000\000\000\000\377\253\230s\332\343\354\311\223\341'\034&"
         "0X\351\261\325\002\000d\344Q\306\020\000\000\000",
         37, "hello hello hello", 17},
        {"gzip,gzip",
         "\037\213\010\000\000\000\000\000\000\377\223\357\346`\000\203\377\247=\316\236<\031~"
         "\302a\002CC\307\317\247\202@!\000\366&\200\331\034\000\000\000",
         44, "hello hello hello", 17},
        {"", "hello hello hello", 17, "hello hello hello", 17},
        {"identity", "hello hello hello", 17, "hello hello hello", 17},
        {"aws-chunked", "hello hello hello", 17, "hello hello hello", 17},
        {"gzip, aws-chunked",
         "\037\213\010\000\000\000\000\000\000\377\313H\315\311\311W\310@"
         "\220\000\200\210\371\345\021\000\000\000",
         28,
         "\037\213\010\000\000\000\000\000\000\377\313H\315\311\311W\310@"
         "\220\000\200\210\371\345\021\000\000\000",
         28},
        {"gzip", "", 0, "", 0},
    };
    for (size_t i = 0; i < sizeof cases / sizeof cases[0]; i++) {
        HttpBuf body = {0};
        char *refusal = NULL;
        CHECK(http_buf_append(&body, cases[i].body, cases[i].len), "out of memory");
        bool ok = http_unpack(&body, cases[i].codings, strlen(cases[i].codings), &refusal);
        CHECK(ok && body.len == cases[i].text_len &&
                  (body.len == 0 || memcmp(body.data, cases[i].text, body.len) == 0),
              "body %zu (%s) is unpacked otherwise: %s", i, cases[i].codings,
              refusal ? refusal : "");
        east_free(refusal);
        http_buf_free(&body);
    }
    static const struct {
        const char *codings;
        const char *body;
        size_t len;
    } refused[] = {
        {"gzip",
         "\037\213\010\000\000\000\000\000\000\377\313H\315\311\311W\310@"
         "\220\000\200\210\371\345\021\000\000",
         27},
        {"gzip", "\037\213\010\000\000\000\000\000\000\377\313H", 12},
        {"gzip",
         "\037\213\010\000\000\000\000\000\000\377\313H\315\311\311W\310@"
         "\220\000\000\000\000\000\000\000\000\000",
         28},
        {"gzip", "hello hello hello", 17},
        {"gzip", "\037\213", 2},
        {"deflate", "x\234\313H\315\311\311W\310@\220\000:.\006", 15},
        {"deflate", "x\234\313H\315\311\311W\310@\220\000\000\000\000\000", 16},
        {"br", "hello hello hello", 17},
        {"gzip, br", "hello hello hello", 17},
        {"zstd", "hello hello hello", 17},
    };
    for (size_t i = 0; i < sizeof refused / sizeof refused[0]; i++) {
        HttpBuf body = {0};
        char *refusal = NULL;
        CHECK(http_buf_append(&body, refused[i].body, refused[i].len), "out of memory");
        CHECK(!http_unpack(&body, refused[i].codings, strlen(refused[i].codings), &refusal) &&
                  refusal,
              "damaged body %zu (%s) is taken", i, refused[i].codings);
        east_free(refusal);
        http_buf_free(&body);
    }
}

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

    /* The arguments no distribution has, in Node's words; and those at the
     * edge of what one has. */
    static const struct {
        const char *name;
        bool whole; /* takes an Integer */
        double x;
        const char *says;
    } refusals[] = {
        {"random_exponential", false, 0.0, "Expected lambda to be positive"},
        {"random_weibull", false, 0.0, "Expected shape to be positive"},
        {"random_pareto", false, -1.0, "Expected alpha to be non-negative"},
        {"random_bernoulli", false, 1.5, "Expected p to be in [0, 1]"},
        {"random_bernoulli", false, NAN, "Expected p to be in [0, 1]"},
        {"random_irwin_hall", true, -1.0, "Expected n to be a non-negative integer, got -1"},
        {"random_bates", true, 0.0, "Expected n to be a positive integer, got 0"},
    };
    for (size_t i = 0; i < sizeof refusals / sizeof refusals[0]; i++) {
        EastValue *x =
            refusals[i].whole ? east_integer((int64_t)refusals[i].x) : east_float(refusals[i].x);
        CHECK(refused_with(call(refusals[i].name, (EastValue *[]){x}, 1), refusals[i].says), "%s",
              refusals[i].name);
    }
    CHECK(
        refused_with(call("random_binomial", (EastValue *[]){east_integer(-1), east_float(0.3)}, 2),
                     "Expected n to be a non-negative integer, got -1"),
        "a binomial of -1 trials");
    CHECK(
        refused_with(call("random_binomial", (EastValue *[]){east_integer(5), east_float(-0.1)}, 2),
                     "Expected p to be in [0, 1]"),
        "a binomial with p -0.1");
    for (int i = 0; i < 1000; i++) {
        static const double certain[2] = {0.0, 1.0};
        for (int k = 0; k < 2; k++) {
            r = call("random_bernoulli", (EastValue *[]){east_float(certain[k])}, 1);
            CHECK(r.status == EVAL_OK && r.value->data.integer == k, "a trial with p %d", k);
            if (r.status == EVAL_OK) east_value_release(r.value);
            eval_result_free(&r);
        }
    }
    r = call("random_binomial", (EastValue *[]){east_integer(0), east_float(0.3)}, 2);
    CHECK(r.status == EVAL_OK && r.value->data.integer == 0, "a binomial of no trials");
    if (r.status == EVAL_OK) east_value_release(r.value);
    eval_result_free(&r);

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
        {"posix/UTC", 9},
        {"RIGHT/UTC", 9},
        {"Factory", 7},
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
    /* The reader is given TZDIR's files (Windows has none, and reads the
     * database built in alone). */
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

    /* A zone's older name, on a system that ships none of those. */
    snprintf(path, sizeof path, "%s/Australia", dir);
    CHECK(mkdir(path, 0755) == 0, "mkdir failed");
    snprintf(path, sizeof path, "%s/Australia/Sydney", dir);
    CHECK(write_bytes(path, (const char *)good, n), "write failed");
    static const char *const sydney[] = {"Australia/Sydney", "AUSTRALIA/sydney", "Australia/NSW",
                                         "australia/act"};
    for (size_t i = 0; i < sizeof sydney / sizeof sydney[0]; i++) {
        minutes = 0;
        CHECK(east_tzfile_offset_minutes(sydney[i], 0, &minutes) == 0 && minutes == 60,
              "%s is not found", sydney[i]);
    }
    /* The system's own files come first; a zone they lack, by either of its
     * names, and one whose file is not TZif, is in the database built in. */
    CHECK(east_tzfile_offset_minutes("Australia/Perth", 0, &minutes) == 0 && minutes == 480,
          "a zone the system's folder lacks: %lld minutes", (long long)minutes);
    CHECK(east_tzfile_offset_minutes("US/Eastern", 0, &minutes) == 0 && minutes == -300,
          "an older name of a zone that is not there: %lld minutes", (long long)minutes);
    CHECK(write_bytes(path, "TZif2", 5), "write failed");
    CHECK(east_tzfile_offset_minutes("Australia/Sydney", 0, &minutes) == 0 && minutes == 600,
          "a zone whose file is cut short: %lld minutes", (long long)minutes);
    remove(path);
    snprintf(path, sizeof path, "%s/Australia", dir);
    rmdir(path);

    /* The rule after a file's last change: one the listed changes stop short
     * of, by either half of the globe, by day of the year, and all year. */
    static const struct {
        const char *rule;
        int64_t at; /* seconds since 1970 */
        int64_t minutes;
    } rules[] = {
        {"EST5EDT,M3.2.0,M11.1.0", 2367964800, -300}, /* 2045-01-14 */
        {"EST5EDT,M3.2.0,M11.1.0", 2383689600, -240}, /* 2045-07-15 */
        {"EST5EDT,M3.2.0,M11.1.0", 2372914799, -300}, /* the second before 2045's change */
        {"EST5EDT,M3.2.0,M11.1.0", 2372914800, -240}, /* and the change */
        {"AEST-10AEDT,M10.1.0,M4.1.0/3", 2367964800, 660},
        {"AEST-10AEDT,M10.1.0,M4.1.0/3", 2383689600, 600},
        {"<+0330>-3:30<+0430>,J79/24,J263/24", 2383689600, 270},
        {"<+00>0<+01>,0/0,J365/25", 2366841600, 60},
        {"<+00>0<+01>,0/0,J365/25", 2383689600, 60},
        {"JST-9", 2383689600, 540},
        {"nonsense", 2383689600, 60}, /* none: the last type listed */
        {"EST5EDT,M13.2.0,M11.1.0", 2383689600, 60},
        {"EST5EDT", 2383689600, 60},
    };
    for (size_t i = 0; i < sizeof rules / sizeof rules[0]; i++) {
        unsigned char ruled[256];
        size_t m = tzif_header(ruled, '2', (const uint32_t[6]){0, 0, 0, 0, 0, 0});
        m += tzif_header(ruled + m, '2', (const uint32_t[6]){0, 0, 0, 0, 1, 4});
        m += put_u32(ruled + m, 3600);
        memcpy(ruled + m, "\0\0ABC", 6);
        m += 6;
        east_buf_appendf((char *)ruled, sizeof ruled, &m, "\n%s\n", rules[i].rule);
        snprintf(path, sizeof path, "%s/Ruled", dir);
        CHECK(write_bytes(path, (const char *)ruled, m), "write failed");
        minutes = 99999;
        CHECK(east_tzfile_offset_minutes("rULED", rules[i].at, &minutes) == 0 &&
                  minutes == rules[i].minutes,
              "rule %zu, %s: %lld minutes, not %lld", i, rules[i].rule, (long long)minutes,
              (long long)rules[i].minutes);
        remove(path);
    }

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
    /* No folder at all, as a slim image may have none. */
    CHECK(east_tzfile_offset_minutes("Australia/Sydney", 1782828000, &minutes) == 0 &&
              minutes == 600,
          "a zone with no folder: %lld minutes", (long long)minutes); /* 2026-06-30 */
    CHECK(east_tzfile_offset_minutes("AMERICA/new_york", 1782828000, &minutes) == 0 &&
              minutes == -240,
          "a zone in summer time with no folder: %lld minutes", (long long)minutes);
    CHECK(refused_with(call("time_get_timezone_offset",
                            (EastValue *[]){east_datetime(0), east_string("Good")}, 2),
                       "Invalid IANA timezone: \"Good\""),
          "a name neither has");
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
    test_paths_with_a_nul();
    test_whole_files();
    test_urls();
    test_content_codings();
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
