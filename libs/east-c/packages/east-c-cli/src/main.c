/*
 * east-c CLI — Run compiled East IR programs from the command line.
 *
 * Usage:
 *   east-c run <ir_file> [-p PACKAGE...] [-i FILE...] [-o FILE] [--decode lazy|whole] [-v]
 *   east-c exec <unit> [-v]
 *   east-c version [-p PACKAGE...]
 */

#include <east/east.h>
#include <east/arena.h>
#include <east/checked.h>
#include <east/eval_result.h>
#include <east/file_map.h>
#include <east/type_of_type.h>
#include <east/ir_normalize.h>
#include <east_std/east_std.h>
#include "package_loader.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <sys/stat.h>
#include <east/hashmap.h>
#include <east/compat.h>
#ifdef _WIN32
#include <fcntl.h> /* _O_BINARY */
#endif

static double elapsed_ms(struct timespec *start, struct timespec *end)
{
    return (double)(end->tv_sec - start->tv_sec) * 1000.0 +
           (double)(end->tv_nsec - start->tv_nsec) / 1e6;
}

/* Format an EastType as east-text (matches TS printType / Python print_type).
 * Caller must free the returned string. Returns NULL on allocation failure. */
static char *format_type(EastType *t)
{
    EastValue *tv = east_type_to_value(t);
    if (!tv) return NULL;
    char *s = east_print_value(tv, east_type_type);
    east_value_release(tv);
    return s;
}

/* Write a size string into buf. Uses B / KB / MB depending on size. */
static void format_size(uint64_t bytes, char *buf, size_t buflen)
{
    if (bytes < 1024) {
        snprintf(buf, buflen, "%llu B", (unsigned long long)bytes);
    } else if (bytes < 1024u * 1024u) {
        snprintf(buf, buflen, "%.1f KB", (double)bytes / 1024.0);
    } else {
        snprintf(buf, buflen, "%.1f MB", (double)bytes / (1024.0 * 1024.0));
    }
}

/* Stat a file and format its size; returns "?" on failure. */
static void format_file_size(const char *path, char *buf, size_t buflen)
{
    struct stat st;
    if (stat(path, &st) == 0) {
        format_size((uint64_t)st.st_size, buf, buflen);
    } else {
        snprintf(buf, buflen, "?");
    }
}

/* Version is set by CMake from the VERSION file */
#ifndef EAST_CLI_VERSION
#define EAST_CLI_VERSION "0.0.0-dev"
#endif
#ifndef EAST_RUNTIME_VERSION
#define EAST_RUNTIME_VERSION "0.0.0-dev"
#endif
#define MAX_PACKAGES 16
#define MAX_INPUTS 64
/* What `exec` exits with when a patch was refused, an outcome of conflict or
 * refused: the runner protocol's, which every runner gives. */
#define UNIT_REFUSED_EXIT_CODE 4

/* ------------------------------------------------------------------ */
/*  Format detection                                                   */
/* ------------------------------------------------------------------ */

typedef enum {
    FMT_JSON,
    FMT_BEAST2,
    FMT_BEAST,
    FMT_EAST,
    FMT_UNKNOWN,
} FileFormat;

static const char *format_name(FileFormat fmt)
{
    switch (fmt) {
    case FMT_JSON:
        return "json";
    case FMT_BEAST2:
        return "beast2";
    case FMT_BEAST:
        return "beast";
    case FMT_EAST:
        return "east";
    default:
        return "unknown";
    }
}

static FileFormat detect_format(const char *path)
{
    const char *dot = strrchr(path, '.');
    if (!dot) return FMT_UNKNOWN;
    if (strcmp(dot, ".json") == 0) return FMT_JSON;
    if (strcmp(dot, ".beast2") == 0) return FMT_BEAST2;
    if (strcmp(dot, ".beast") == 0) return FMT_BEAST;
    if (strcmp(dot, ".east") == 0) return FMT_EAST;
    return FMT_UNKNOWN;
}

/* ------------------------------------------------------------------ */
/*  File I/O helpers                                                   */
/* ------------------------------------------------------------------ */

/* 64-bit file positions: `long` is 32 bits on Windows, where ftell cannot
 * tell the size of a file past 2 GiB. */
#ifdef _WIN32
#define cli_fseek _fseeki64
#define cli_ftell _ftelli64
#else
#define cli_fseek fseeko
#define cli_ftell ftello
#endif

/* The whole of file `path` in a block that holds `extra` more bytes after it,
 * and in *out_len the bytes read. The block is sized to what the file's size
 * says, and no more than that is ever read into it. NULL, with a message on
 * stderr, when the file cannot be opened or read, or its size cannot be told
 * — a pipe or a terminal has none. */
static void *read_file_whole(const char *path, size_t extra, size_t *out_len)
{
    FILE *f = fopen(path, "rb");
    if (!f) {
        fprintf(stderr, "Error: Cannot open file: %s\n", path);
        return NULL;
    }
    long long size = -1;
    if (cli_fseek(f, 0, SEEK_END) == 0) size = (long long)cli_ftell(f);
    if (size < 0 || cli_fseek(f, 0, SEEK_SET) != 0) {
        fprintf(stderr, "Error: Cannot read file: %s: its size cannot be told\n", path);
        fclose(f);
        return NULL;
    }
    size_t cap = 0;
    uint8_t *buf = NULL;
    if ((unsigned long long)size <= (unsigned long long)SIZE_MAX &&
        east_size_add((size_t)size, extra > 0 ? extra : 1, &cap))
        buf = malloc(cap);
    if (!buf) {
        fprintf(stderr, "Error: Cannot read file: %s: out of memory\n", path);
        fclose(f);
        return NULL;
    }
    size_t rd = fread(buf, 1, (size_t)size, f);
    bool failed = ferror(f) != 0;
    fclose(f);
    if (failed) {
        fprintf(stderr, "Error: Cannot read file: %s\n", path);
        free(buf);
        return NULL;
    }
    *out_len = rd;
    return buf;
}

static char *read_file_text(const char *path, size_t *out_len)
{
    size_t len = 0;
    char *buf = read_file_whole(path, 1, &len);
    if (!buf) return NULL;
    buf[len] = '\0';
    if (out_len) *out_len = len;
    return buf;
}

static uint8_t *read_file_binary(const char *path, size_t *out_len)
{
    size_t len = 0;
    uint8_t *buf = read_file_whole(path, 0, &len);
    if (buf && out_len) *out_len = len;
    return buf;
}

/* Closes `f`, which `ok` says was written whole: -1 with a message on stderr
 * when it was not, or the close fails — a full disk shows only there. */
static int finish_written_file(FILE *f, bool ok, const char *path)
{
    if (fclose(f) != 0) ok = false;
    if (ok) return 0;
    fprintf(stderr, "Error: Cannot write file: %s\n", path);
    return -1;
}

static int write_file_text(const char *path, const char *text)
{
    FILE *f = east_fopen_write(path, "w");
    if (!f) {
        fprintf(stderr, "Error: Cannot write file: %s\n", path);
        return -1;
    }
    return finish_written_file(f, fputs(text, f) != EOF, path);
}

static int write_file_binary(const char *path, const uint8_t *data, size_t len)
{
    FILE *f = east_fopen_write(path, "wb");
    if (!f) {
        fprintf(stderr, "Error: Cannot write file: %s\n", path);
        return -1;
    }
    return finish_written_file(f, fwrite(data, 1, len, f) == len, path);
}

/* Writes `len` bytes of text and a newline to stdout: -1 with a message on
 * stderr when they are not all written, which a full disk shows only once they
 * are flushed. */
static int write_stdout(const char *text, size_t len)
{
    if (fwrite(text, 1, len, stdout) == len && fputc('\n', stdout) != EOF && fflush(stdout) == 0)
        return 0;
    fprintf(stderr, "Error: Cannot write to stdout\n");
    return -1;
}

/* An error's message on stderr after `what`, whole (east_error_string). */
static void report_message(const char *what, const char *message)
{
    EastValue *text = east_error_string(message);
    fputs(what, stderr);
    if (text)
        fwrite(text->data.string.data, 1, text->data.string.len, stderr);
    else
        fputs(message, stderr);
    fputc('\n', stderr);
    if (text) east_value_release(text);
}

/* Says that a file could not be read as `what` — "decode Beast2" — and why,
 * when the library posted it. */
static void report_unread(const char *what, const char *path)
{
    char *why = east_builtin_get_error();
    fprintf(stderr, "Error: Failed to %s from %s%s%s\n", what, path, why ? ": " : "",
            why ? why : "");
    free(why);
}

/* ------------------------------------------------------------------ */
/*  IR / value loading and saving                                      */
/* ------------------------------------------------------------------ */

static EastValue *load_ir(const char *path, bool verbose)
{
    FileFormat fmt = detect_format(path);
    if (fmt == FMT_UNKNOWN) {
        fprintf(stderr,
                "Error: Unknown file extension for: %s\n"
                "Supported: .beast2, .beast, .east, .json\n",
                path);
        return NULL;
    }

    if (verbose) fprintf(stderr, "Loading IR from %s (format: %s)\n", path, format_name(fmt));
    free(east_builtin_get_error()); /* a reason reported is this load's own */

    if (fmt == FMT_JSON) {
        size_t len = 0;
        char *text = read_file_text(path, &len);
        if (!text) return NULL;
        char *why = NULL;
        EastValue *val = east_json_decode_bytes((const uint8_t *)text, len, east_ir_type, &why);
        free(text);
        if (!val)
            fprintf(stderr, "Error: Failed to decode JSON IR from %s%s%s\n", path, why ? ": " : "",
                    why ? why : "");
        free(why);
        return val;
    }
    if (fmt == FMT_BEAST2) {
        size_t len = 0;
        uint8_t *data = read_file_binary(path, &len);
        if (!data) return NULL;
        EastValue *val = east_beast2_decode_full(data, len, east_ir_type);
        if (!val) east_beast2_explain_failure(data, len);
        free(data);
        if (!val) report_unread("decode Beast2 IR", path);
        return val;
    }
    if (fmt == FMT_BEAST) {
        size_t len = 0;
        uint8_t *data = read_file_binary(path, &len);
        if (!data) return NULL;
        EastValue *val = east_beast_decode(data, len, east_ir_type);
        free(data);
        if (!val) report_unread("decode Beast IR", path);
        return val;
    }
    if (fmt == FMT_EAST) {
        size_t len = 0;
        char *text = read_file_text(path, &len);
        if (!text) return NULL;
        char *err = NULL;
        EastValue *val = east_parse_value_len(text, len, east_ir_type, &err);
        free(text);
        if (!val)
            fprintf(stderr, "Error: Failed to parse East IR from %s: %s\n", path,
                    err ? err : "the text does not parse");
        free(err);
        return val;
    }
    return NULL;
}

static EastValue *load_value(const char *path, EastType *type)
{
    FileFormat fmt = detect_format(path);
    if (fmt == FMT_UNKNOWN) {
        fprintf(stderr, "Error: Unknown file extension for: %s\n", path);
        return NULL;
    }
    free(east_builtin_get_error()); /* a reason reported is this load's own */

    if (fmt == FMT_JSON) {
        size_t len = 0;
        char *text = read_file_text(path, &len);
        if (!text) return NULL;
        char *why = NULL;
        EastValue *val = east_json_decode_bytes((const uint8_t *)text, len, type, &why);
        free(text);
        if (!val)
            fprintf(stderr, "Error: Failed to decode JSON from %s%s%s\n", path, why ? ": " : "",
                    why ? why : "");
        free(why);
        return val;
    }
    if (fmt == FMT_BEAST2) {
        size_t len = 0;
        uint8_t *data = read_file_binary(path, &len);
        if (!data) return NULL;
        EastValue *val = east_beast2_decode_full(data, len, type);
        if (!val) east_beast2_explain_failure(data, len);
        free(data);
        if (!val) report_unread("decode Beast2", path);
        return val;
    }
    if (fmt == FMT_BEAST) {
        size_t len = 0;
        uint8_t *data = read_file_binary(path, &len);
        if (!data) return NULL;
        EastValue *val = east_beast_decode(data, len, type);
        free(data);
        if (!val) report_unread("decode Beast", path);
        return val;
    }
    if (fmt == FMT_EAST) {
        size_t len = 0;
        char *text = read_file_text(path, &len);
        if (!text) return NULL;
        char *err = NULL;
        EastValue *val = east_parse_value_len(text, len, type, &err);
        free(text);
        if (!val)
            fprintf(stderr, "Error: Failed to parse East from %s: %s\n", path,
                    err ? err : "the text does not parse");
        free(err);
        return val;
    }
    return NULL;
}

/* The bytes a manifest's collection comes to: the segments it names. A
 * manifest is a few dozen bytes per segment whatever the collection weighs,
 * so its own file's size would say nothing of what the input holds. */
static size_t manifest_segment_bytes(EastValue *manifest)
{
    EastValue *entries = east_struct_get_field_idx(manifest, 5);
    size_t total = 0;
    for (size_t i = 0; i < east_array_len(entries); i++) {
        EastValue *bytes = east_struct_get_field_idx(east_array_get(entries, i), 3);
        if (bytes && bytes->kind == EAST_VAL_INTEGER && bytes->data.integer > 0)
            total += (size_t)bytes->data.integer;
    }
    return total;
}

/* Loads a manifest-rooted input: the collection its manifest names, read from
 * the directory beside it (`<path>.segments/`), lazily when asked — only the
 * segments the body touches are ever read — else whole. A shape the pager
 * cannot serve decodes whole, as a blob's does. */
static EastValue *load_manifest_input(const char *path, EastValue *manifest, EastType *type,
                                      bool lazy, bool *mapped_out)
{
    EastValue *val = lazy ? east_beast2_open_manifest_dir(path, manifest, type, true) : NULL;
    if (val) {
        if (mapped_out) *mapped_out = true;
        return val;
    }
    if (lazy) free(east_builtin_get_error());
    val = east_beast2_decode_manifest_dir(path, manifest, type, true);
    if (!val) {
        char *err = east_builtin_get_error();
        fprintf(stderr, "Error: Failed to decode Beast2 from %s: %s\n", path,
                err ? err : "the manifest directory does not decode");
        free(err);
    }
    return val;
}

/* Loads input value `path`, always FROZEN — task inputs are immutable
 * (mutating builtins raise the uniform copy-first error, and frozen
 * collections compare by value). With `lazy`, a beast2 collection input opens
 * lazily, whatever it weighs: an indexed blob as a paged value over a mapping
 * of the file (map_input_file: the input's residency is the page cache and
 * the heap holds one decoded segment at a time — issue #505; the value
 * releases the mapping through input_release_mapping; *mapped_out reports
 * it), and a manifest over its directory's segment files. Anything not
 * pageable (other formats, index-less or aliased blobs, Ref- or
 * function-bearing element shapes) silently decodes whole, exactly like
 * east-node's runner, as does every input without `lazy`. Non-beast2 formats
 * have no frozen decoder, so the decoded value round-trips through a canonical
 * beast2 encode + frozen decode, like east-py's runner. */
static EastValue *load_input_value(const char *path, EastType *type, bool lazy, bool *mapped_out)
{
    if (mapped_out) *mapped_out = false;
    if (detect_format(path) != FMT_BEAST2) {
        EastValue *plain = load_value(path, type);
        if (!plain) return NULL;
        ByteBuffer *buf = east_beast2_encode_full(plain, type);
        east_value_release(plain);
        if (!buf) {
            fprintf(stderr, "Error: Failed to freeze input %s\n", path);
            return NULL;
        }
        EastValue *val = east_beast2_decode_full_frozen(buf->data, buf->len, type);
        byte_buffer_free(buf);
        if (!val) fprintf(stderr, "Error: Failed to freeze input %s\n", path);
        return val;
    }
    free(east_builtin_get_error()); /* a reason reported is this load's own */
    size_t len = 0;
    void *map_ctx = NULL;
    uint8_t *data = map_input_file(path, &len, &map_ctx);
    if (!data) {
        /* An empty or unmappable file is read whole, and refused as before. */
        uint8_t *bytes = read_file_binary(path, &len);
        if (!bytes) return NULL;
        EastValue *val = east_beast2_decode_full_frozen(bytes, len, type);
        if (!val) east_beast2_explain_failure(bytes, len);
        free(bytes);
        if (!val) report_unread("decode Beast2", path);
        return val;
    }
    bool collection = type->kind == EAST_TYPE_ARRAY || type->kind == EAST_TYPE_SET ||
                      type->kind == EAST_TYPE_DICT;
    EastValue *manifest = NULL;
    int found = collection ? east_beast2_read_manifest(data, len, &manifest) : 0;
    if (found != 0) {
        input_release_mapping(map_ctx, data, len);
        if (found == -1) {
            char *err = east_builtin_get_error();
            fprintf(stderr, "Error: Failed to decode Beast2 from %s: %s\n", path,
                    err ? err : "the manifest does not decode");
            free(err);
            return NULL;
        }
        EastValue *val = load_manifest_input(path, manifest, type, lazy, mapped_out);
        east_value_release(manifest);
        return val;
    }
    if (collection && lazy) {
        EastValue *paged =
            east_beast2_open_paged_external(data, len, type, true, input_release_mapping, map_ctx);
        if (paged) {
            if (mapped_out) *mapped_out = true;
            return paged; /* the value releases the mapping */
        }
        free(east_builtin_get_error());
    }
    /* Decoded whole from the mapping, which is dropped at once. */
    EastValue *val = east_beast2_decode_full_frozen(data, len, type);
    if (!val) east_beast2_explain_failure(data, len);
    input_release_mapping(map_ctx, data, len);
    if (!val) report_unread("decode Beast2", path);
    return val;
}

/* What input `path` weighs, for the -v account: a manifest's own file is a
 * few dozen bytes per segment, so a manifest counts the segments it names. */
static void format_input_size(const char *path, char *buf, size_t buflen)
{
    size_t len = 0;
    void *map_ctx = NULL;
    uint8_t *data = detect_format(path) == FMT_BEAST2 ? map_input_file(path, &len, &map_ctx) : NULL;
    EastValue *manifest = NULL;
    int found = data ? east_beast2_read_manifest(data, len, &manifest) : 0;
    if (found == 1) {
        format_size((uint64_t)(len + manifest_segment_bytes(manifest)), buf, buflen);
        east_value_release(manifest);
    } else {
        if (found == -1) free(east_builtin_get_error());
        format_file_size(path, buf, buflen);
    }
    if (data) input_release_mapping(map_ctx, data, len);
}

/* The -v account of input `i` before it is read: its file, what it weighs,
 * and the type it is read as. `run -v` and `exec -v` print it alike, so a
 * task's log carries it. */
static void report_input(size_t i, const char *path, EastType *type)
{
    char size[32];
    format_input_size(path, size, sizeof(size));
    char *printed = format_type(type);
    fprintf(stderr, "  input %zu: %s  (%s)\n    %s\n", i, path, size, printed ? printed : "?");
    free(printed);
}

/* The -v account of an input that opened lazily. */
static void report_input_lazy(size_t i)
{
    fprintf(stderr, "  input %zu: opened lazily — mapped from the file\n", i);
}

/* What a whole decode added to resident memory, `kb` KB, as the -v account
 * says it: "+X resident", never below 0 B, since memory freed across the
 * decode can leave the process smaller after it. The load-time and the mid-run
 * whole-decode accounts both say it through here. */
static void format_resident_kb(long kb, char *buf, size_t buflen)
{
    char size[32];
    format_size((uint64_t)(kb > 0 ? kb : 0) * 1024u, size, sizeof(size));
    snprintf(buf, buflen, "+%s resident", size);
}

/* The -v account of an input decoded whole as it was loaded: the growth in
 * resident memory across its decode — what it holds in memory, as a runner
 * that loads its inputs first sees it — beside what it weighs on disk. */
static void report_input_whole(size_t i, long kb)
{
    char grown[48];
    format_resident_kb(kb, grown, sizeof(grown));
    fprintf(stderr, "  input %zu: decoded whole — %s\n", i, grown);
}

/* The -v account of what reading a lazily opened input came to — the account
 * residency cannot give on a mapping, where the kernel decides how much of a
 * touched file is resident. An operation the pager cannot serve decodes it
 * whole, and says how much resident memory that added; reads that decode
 * segments again came back to segments the pager no longer held — a scan
 * repeated, which keeps no segment it has passed (#1129), or reads at random
 * beyond the segments the pager keeps. Nothing for an input read whole. */
static void report_input_reads(size_t i, EastValue *input)
{
    size_t segments = 0, decoded = 0, fences = 0;
    bool hydrated = false;
    if (!east_paged_stats(input, &segments, &decoded, &fences, &hydrated)) return;
    if (hydrated) {
        char grown[48];
        format_resident_kb(east_paged_hydrated_kb(input), grown, sizeof(grown));
        fprintf(stderr, "  input %zu: decoded whole (an operation the pager cannot serve) — %s\n",
                i, grown);
    } else if (decoded > segments) {
        fprintf(stderr,
                "  input %zu: %zu segment decodes of its %zu segments, %zu fences probed — it "
                "read segments again that the pager no longer held (a scan repeated, or reads "
                "at random); decoding it whole would decode each once, but hold the whole input "
                "at once\n",
                i, decoded, segments, fences);
    } else {
        fprintf(stderr, "  input %zu: %zu of %zu segments decoded, %zu fences probed\n", i, decoded,
                segments, fences);
    }
}

/* Whether any of a program's inputs opened lazily: only then can a loop of
 * the program page one. */
static bool any_paged(EastValue **args, size_t n)
{
    for (size_t i = 0; i < n; i++)
        if (args[i] && args[i]->kind == EAST_VAL_PAGED) return true;
    return false;
}

/* The -v account of the program's paged loops (#1112): the segments they
 * decoded to the fields their bodies read, and those they decoded whole — a
 * body that reads its row whole, a Set's, or a segment whose projected decode
 * fell back. `projected` and `whole` are the counters before the run. */
static void report_paged_loops(size_t projected, size_t whole)
{
    size_t projected_now = 0, whole_now = 0;
    east_beast2_paged_loop_stats(&projected_now, &whole_now);
    fprintf(stderr, "  paged loops: %zu segments decoded to the fields read, %zu in full\n",
            projected_now - projected, whole_now - whole);
}

/* Says that a value could not be written — `step`, "Beast2 encode" — and why,
 * when the library posted it. */
static void report_unwritten(const char *step)
{
    char *why = east_builtin_get_error();
    fprintf(stderr, "Error: %s failed%s%s\n", step, why ? ": " : "", why ? why : "");
    free(why);
}

/* Prints a value to stdout as East text, at its length: -1 with a message on
 * stderr when it cannot be printed or written. */
static int print_value(EastValue *value, EastType *type)
{
    free(east_builtin_get_error()); /* a reason reported is this print's own */
    size_t len = 0;
    char *text = east_print_value_len(value, type, &len);
    if (!text) {
        report_unwritten("East print");
        return -1;
    }
    int rc = write_stdout(text, len);
    free(text);
    return rc;
}

static int save_value(const char *path, EastValue *value, EastType *type)
{
    FileFormat fmt = detect_format(path);
    if (fmt == FMT_UNKNOWN) {
        fprintf(stderr, "Error: Unknown file extension for output: %s\n", path);
        return -1;
    }
    free(east_builtin_get_error()); /* a reason reported is this save's own */

    if (fmt == FMT_JSON) {
        char *text = east_json_encode(value, type);
        if (!text) {
            report_unwritten("JSON encode");
            return -1;
        }
        int rc = write_file_text(path, text);
        free(text);
        return rc;
    }
    if (fmt == FMT_BEAST2) {
        /* Collection-rooted outputs are ALWAYS written segmented + indexed,
         * cut by the content-defined rule, so e3's paged dataset reads can
         * seek — one encoding per logical value, at every size. */
        bool collection = type->kind == EAST_TYPE_ARRAY || type->kind == EAST_TYPE_SET ||
                          type->kind == EAST_TYPE_DICT;
        ByteBuffer *buf = collection
                              ? east_beast2_encode_paged(value, type, EAST_BEAST2_CODEC_DEFLATE)
                              : east_beast2_encode_full(value, type);
        if (!buf) {
            report_unwritten("Beast2 encode");
            return -1;
        }
        int rc = write_file_binary(path, buf->data, buf->len);
        byte_buffer_free(buf);
        return rc;
    }
    if (fmt == FMT_BEAST) {
        ByteBuffer *buf = east_beast_encode(value, type);
        if (!buf) {
            report_unwritten("Beast encode");
            return -1;
        }
        int rc = write_file_binary(path, buf->data, buf->len);
        byte_buffer_free(buf);
        return rc;
    }
    if (fmt == FMT_EAST) {
        /* The text's bytes as printed: a string's NUL or newline is written as
         * itself, never cut short or translated */
        size_t len = 0;
        char *text = east_print_value_len(value, type, &len);
        if (!text) {
            report_unwritten("East print");
            return -1;
        }
        int rc = write_file_binary(path, (const uint8_t *)text, len);
        free(text);
        return rc;
    }
    return -1;
}

/* ------------------------------------------------------------------ */
/*  Package resolution                                                 */
/* ------------------------------------------------------------------ */

static bool is_std_package(const char *name)
{
    return strcmp(name, "east-c-std") == 0 || strcmp(name, "std") == 0;
}

/* The platform packages this runner knows, as its messages list them: its own,
 * then those it opens when a program names one (package_loader.c). */
static void available_packages(char *buf, size_t len)
{
    size_t count;
    const EastPackageInfo *known = east_packages_known(&count);
    size_t used = (size_t)snprintf(buf, len, "east-c-std (or shorthand: std)");
    for (size_t i = 0; i < count && used < len; i++) {
        used += (size_t)snprintf(buf + used, len - used,
                                 ", %s (or shorthand: %s; installed beside the runner — `east-c "
                                 "version -p %s` says whether it is)",
                                 known[i].name, known[i].shorthand, known[i].name);
    }
}

/* Registers one named package's platform functions. False for a package this
 * runner does not know, or one that is not installed, with the message in
 * `err`. */
static bool register_package(PlatformRegistry *platform, const char *name, char *err,
                             size_t err_len)
{
    if (is_std_package(name)) {
        east_std_register_all(platform);
        return true;
    }
    const EastPackageInfo *info = east_package_named(name);
    if (info) {
        const EastPackage *package = east_package_open(info, err, err_len);
        if (!package) return false;
        package->register_all(platform);
        return true;
    }
    char available[1024];
    available_packages(available, sizeof available);
    snprintf(err, err_len, "Unknown platform package: %s (available: %s)", name, available);
    return false;
}

/* Registers the -p packages' platform functions. Returns false with a
 * message on stderr for a package this runner does not know. */
static bool register_platform_packages(PlatformRegistry *platform, const char **packages,
                                       int num_packages)
{
    char err[4096];
    for (int i = 0; i < num_packages; i++) {
        if (!register_package(platform, packages[i], err, sizeof(err))) {
            fprintf(stderr, "Error: %s\n", err);
            return false;
        }
    }
    return true;
}

/* Fresh registries: the builtins, every one registered, and an empty
 * platform. False, with neither left behind, when memory for them cannot be
 * had. */
static bool new_registries(BuiltinRegistry **builtins_out, PlatformRegistry **platform_out)
{
    BuiltinRegistry *builtins = builtin_registry_new();
    PlatformRegistry *platform = platform_registry_new();
    if (!builtins || !builtins->factories || !platform || !platform->functions ||
        !platform->generic_functions) {
        builtin_registry_free(builtins);
        platform_registry_free(platform);
        return false;
    }
    east_register_all_builtins(builtins);
    *builtins_out = builtins;
    *platform_out = platform;
    return true;
}

/* ------------------------------------------------------------------ */
/*  The function a unit's output folds with                           */
/* ------------------------------------------------------------------ */

static EastValue *load_ir_with_map(const char *path, EastSourceMap **map_out);

/* A dict's merge or a fold's combine, compiled, and the IR it was compiled
 * from: freed after the sink that borrows it. */
typedef struct {
    IRNode *ir;
    EastCompiledFn *fn;
} UnitFunction;

static void unit_function_free(UnitFunction *function)
{
    if (function->fn) east_compiled_fn_free(function->fn);
    if (function->ir) ir_node_release(function->ir);
    function->fn = NULL;
    function->ir = NULL;
}

/* ------------------------------------------------------------------ */
/*  Commands                                                           */
/* ------------------------------------------------------------------ */

/* Loads a program: the IR file's function node, and in *map_out the source map
 * its locations resolve through (or NULL), the caller's. NULL with a message
 * on stderr when the file does not hold a function. */
static IRNode *load_program(const char *ir_path, bool verbose, EastSourceMap **map_out)
{
    *map_out = NULL;
    IRNode *ir = NULL;
    EastValue *ir_val = NULL;
    FileFormat ir_fmt = detect_format(ir_path);

    if (ir_fmt == FMT_BEAST2) {
        /* Beast2: use combined decode+convert for O(1) type resolution */
        size_t flen = 0;
        uint8_t *fdata = read_file_binary(ir_path, &flen);
        if (!fdata) return NULL;
        free(east_builtin_get_error()); /* a reason reported is this load's own */
        ir = east_beast2_decode_ir(fdata, flen, &ir_val, map_out);
        if (!ir && !ir_val) east_beast2_explain_failure(fdata, flen);
        free(fdata);
    } else if (ir_fmt == FMT_JSON) {
        /* JSON: decode wrapper {ir, source_map} with source map extraction */
        size_t flen = 0;
        char *text = read_file_text(ir_path, &flen);
        if (!text) return NULL;
        ir = east_json_decode_ir(text, &ir_val, map_out);
        free(text);
    } else {
        /* Beast v1/East text: decode IR value, then convert */
        ir_val = load_ir(ir_path, verbose);
        if (!ir_val) return NULL;
        ir = east_ir_from_value(ir_val);
    }

    /* ir_val is retained by the decode functions;
     * the IRNode's source_ir holds its own ref if needed for re-serialization. */
    if (ir_val) east_value_release(ir_val);

    if (!ir) {
        /* The loader posts why a program it decoded cannot be built. */
        char *why = east_builtin_get_error();
        fprintf(stderr, "Error: Failed to convert IR value to IR node%s%s\n", why ? ": " : "",
                why ? why : "");
        free(why);
        east_source_map_release(*map_out);
        *map_out = NULL;
        return NULL;
    }

    /* Validate IR is a function */
    if (ir->kind != IR_FUNCTION && ir->kind != IR_ASYNC_FUNCTION) {
        fprintf(stderr,
                "Error: IR must be a Function or AsyncFunction node, got kind %d\n"
                "The IR file should contain compiled function IR.\n",
                ir->kind);
    } else if (!ir->type || (ir->type->kind != EAST_TYPE_FUNCTION &&
                             ir->type->kind != EAST_TYPE_ASYNC_FUNCTION)) {
        fprintf(stderr, "Error: IR function node has invalid type\n");
    } else {
        return ir;
    }
    ir_node_release(ir);
    east_source_map_release(*map_out);
    *map_out = NULL;
    return NULL;
}

/* A function type's signature, `(A, B) -> C`, as the runners print it, at
 * its whole length however long its types print. Allocated (free with
 * east_free); NULL when memory cannot be had. */
static char *format_signature(EastType *fn_type)
{
    size_t num_params = fn_type->data.function.num_inputs;
    char *sig = east_strfmt("(");
    for (size_t i = 0; sig && i < num_params; i++) {
        char *ts = format_type(fn_type->data.function.inputs[i]);
        char *longer = east_strfmt("%s%s%s", sig, i > 0 ? ", " : "", ts ? ts : "?");
        free(ts);
        east_free(sig);
        sig = longer;
    }
    if (!sig) return NULL;
    char *rs = format_type(fn_type->data.function.output);
    char *whole = east_strfmt("%s) -> %s", sig, rs ? rs : "?");
    free(rs);
    east_free(sig);
    return whole;
}

/* An input a step of a unit opened that a later one names too. */
typedef struct {
    const char *path; /* the step's own, which the unit holds */
    bool whole;
    EastType *type;   /* retained */
    EastValue *value; /* retained */
} HeldInput;

/* The inputs a unit's steps share: one several run steps name, at one type and
 * read one way, is opened once, and let go after the last of them. */
typedef struct {
    const EastUnit *unit;
    size_t step; /* the step in hand */
    HeldInput *inputs;
    size_t count, cap;
} HeldInputs;

/* Whether a step after the one in hand names an input. */
static bool held_wanted(const HeldInputs *held, const char *path, bool whole)
{
    for (size_t s = held->step + 1; s < held->unit->num_steps; s++) {
        const EastUnitStep *step = &held->unit->steps[s];
        if (step->kind != EAST_UNIT_RUN || step->whole != whole) continue;
        for (size_t i = 0; i < step->num_inputs; i++)
            if (strcmp(step->inputs[i], path) == 0) return true;
    }
    return false;
}

/* The input an earlier step opened so, the caller's reference, or NULL. */
static EastValue *held_find(const HeldInputs *held, const char *path, EastType *type, bool whole)
{
    for (size_t i = 0; i < held->count; i++) {
        const HeldInput *input = &held->inputs[i];
        if (input->whole != whole || strcmp(input->path, path) != 0 ||
            !east_type_equal(input->type, type))
            continue;
        east_value_retain(input->value);
        return input->value;
    }
    return NULL;
}

/* Holds an input the step in hand opened, if a later one names it. With no
 * memory to, the later step opens its own. */
static void held_keep(HeldInputs *held, const char *path, EastType *type, bool whole,
                      EastValue *value)
{
    if (!held_wanted(held, path, whole)) return;
    if (held->count == held->cap) {
        size_t cap = held->cap ? held->cap * 2 : 8;
        HeldInput *grown = realloc(held->inputs, cap * sizeof(*grown));
        if (!grown) return;
        held->inputs = grown;
        held->cap = cap;
    }
    east_type_retain(type);
    east_value_retain(value);
    held->inputs[held->count++] = (HeldInput){path, whole, type, value};
}

/* The step in hand has begun its output, or ended, and reads its inputs no
 * more: lets go of those no later step names. */
static void held_let_go(HeldInputs *held)
{
    size_t kept = 0;
    for (size_t i = 0; i < held->count; i++) {
        HeldInput *input = &held->inputs[i];
        if (held_wanted(held, input->path, input->whole)) {
            held->inputs[kept++] = *input;
            continue;
        }
        east_value_release(input->value);
        east_type_release(input->type);
    }
    held->count = kept;
}

/* Loads a program's inputs, frozen: each collection lazily unless `whole`
 * says to decode every input whole — or, given `held`, the value an earlier
 * step of the unit opened. With `verbose`, says how each opened — lazily, or
 * decoded whole, and then the resident memory it added. Returns `n` when every
 * input loaded; otherwise the index of the one that could not be read (message
 * on stderr), with those before it released. */
static size_t load_inputs(const char *const *paths, EastType **types, size_t n, bool whole,
                          bool verbose, HeldInputs *held, EastValue **args)
{
    for (size_t i = 0; i < n; i++) {
        args[i] = held ? held_find(held, paths[i], types[i], whole) : NULL;
        if (args[i]) continue;
        bool mapped = false;
        long before = verbose ? east_resident_kb() : 0;
        args[i] = load_input_value(paths[i], types[i], !whole, &mapped);
        if (!args[i]) {
            for (size_t j = 0; j < i; j++) {
                east_value_release(args[j]);
                args[j] = NULL;
            }
            return i;
        }
        /* A profile names the time its segment decodes take as this account
         * names the input. */
        char label[32];
        snprintf(label, sizeof(label), "input %zu", i);
        east_paged_set_label(args[i], label);
        if (held) held_keep(held, paths[i], types[i], whole, args[i]);
        if (verbose && mapped)
            report_input_lazy(i);
        else if (verbose)
            report_input_whole(i, east_resident_kb() - before);
    }
    return n;
}

static int cmd_run(const char *ir_path, const char **packages, int num_packages,
                   const char **input_files, int num_inputs, const char *output_file, bool whole,
                   bool verbose, bool profile)
{
    /* Init type system */
    east_type_of_type_init();

    /* Create registries */
    BuiltinRegistry *builtins = NULL;
    PlatformRegistry *platform = NULL;
    if (!new_registries(&builtins, &platform)) {
        fprintf(stderr, "Error: out of memory\n");
        return 1;
    }

    /* Register platform packages */
    if (!register_platform_packages(platform, packages, num_packages)) {
        platform_registry_free(platform);
        builtin_registry_free(builtins);
        return 1;
    }

    /* Verbose header: Running + Platform sections */
    if (verbose) {
        char sz[32];
        format_file_size(ir_path, sz, sizeof(sz));
        fprintf(stderr, "Running: %s  (%s)\n", ir_path, sz);
        if (num_packages > 0) {
            size_t total_fns =
                hashmap_count(platform->functions) + hashmap_count(platform->generic_functions);
            fprintf(stderr, "Platform: %d package(s), %zu function(s)\n", num_packages, total_fns);
            for (int i = 0; i < num_packages; i++) {
                fprintf(stderr, "  - %s\n", packages[i]);
            }
        }
    }

    struct timespec t0, t1, t2, t3, t4, t5;

    /* Load IR */
    clock_gettime(CLOCK_MONOTONIC, &t0);

    EastSourceMap *decoded_source_map = NULL;
    IRNode *ir = load_program(ir_path, verbose, &decoded_source_map);
    if (!ir) {
        platform_registry_free(platform);
        builtin_registry_free(builtins);
        return 1;
    }

    /* Extract function signature */
    EastType *fn_type = ir->type;
    size_t num_params = fn_type->data.function.num_inputs;
    EastType **param_types = fn_type->data.function.inputs;
    EastType *return_type = fn_type->data.function.output;

    if (verbose) {
        fprintf(stderr, "Function: %zu inputs, %s\n", num_params,
                ir->kind == IR_ASYNC_FUNCTION ? "async" : "sync");
        for (size_t i = 0; i < num_params; i++) {
            if (i < (size_t)num_inputs && input_files[i]) {
                report_input(i, input_files[i], param_types[i]);
            } else {
                char *ts = format_type(param_types[i]);
                fprintf(stderr, "  input %zu:\n    %s\n", i, ts ? ts : "?");
                free(ts);
            }
        }
        char *rs = format_type(return_type);
        fprintf(stderr, "  return:\n    %s\n", rs ? rs : "?");
        free(rs);
    }

    /* Validate input count */
    if ((size_t)num_inputs != num_params) {
        char *signature = format_signature(fn_type);
        fprintf(stderr, "Error: Function expects %zu inputs, got %d\nSignature: %s\n", num_params,
                num_inputs, signature ? signature : "?");
        east_free(signature);
        ir_node_release(ir);
        east_source_map_release(decoded_source_map);
        platform_registry_free(platform);
        builtin_registry_free(builtins);
        return 1;
    }

    /* Load inputs with type-directed parsing (paths already listed in the
     * Function section above): each collection lazily, unless --decode whole
     * says to decode them whole. */
    size_t num_args = (size_t)num_inputs;
    EastValue **args = NULL;
    if (num_args > 0) {
        args = calloc(num_args, sizeof(EastValue *));
        if (!args) {
            fprintf(stderr, "Error: out of memory\n");
            ir_node_release(ir);
            east_source_map_release(decoded_source_map);
            platform_registry_free(platform);
            builtin_registry_free(builtins);
            return 1;
        }
        size_t i = load_inputs(input_files, param_types, num_args, whole, verbose, NULL, args);
        if (i < num_args) {
            char *ts = format_type(param_types[i]);
            fprintf(stderr, "Error: Failed to parse input %zu (%s) as %s\n", i, input_files[i],
                    ts ? ts : "?");
            free(ts);
            free(args);
            ir_node_release(ir);
            east_source_map_release(decoded_source_map);
            platform_registry_free(platform);
            builtin_registry_free(builtins);
            return 1;
        }
    }

    /* Compile */
    clock_gettime(CLOCK_MONOTONIC, &t1);

    /* Install the decoded map before compiling: a compile error names the
     * offending node by source location, which only resolves while its map is
     * the current one. */
    if (decoded_source_map) east_set_source_map(decoded_source_map);

    char *compile_err = NULL;
    EastCompiledFn *fn = east_compile_fn(ir, platform, builtins, &compile_err);
    if (!fn) {
        fprintf(stderr, "Error: %s\n", compile_err ? compile_err : "Failed to compile IR");
        free(compile_err);
        for (size_t i = 0; i < num_args; i++)
            east_value_release(args[i]);
        free(args);
        /* The map never reached a compiled function: stop it being the
         * current one, then drop it. */
        east_set_source_map(NULL);
        east_source_map_release(decoded_source_map);
        ir_node_release(ir);
        platform_registry_free(platform);
        builtin_registry_free(builtins);
        return 1;
    }

    /* Hand the map to the compiled function, which owns it from here (it is
     * already installed as the current map, from before the compile). */
    if (decoded_source_map) {
        fn->source_map = decoded_source_map;
    }

    /* Execute, profiled when --profile or EAST_PROFILE says to */
    clock_gettime(CLOCK_MONOTONIC, &t2);

    bool profiling = east_profile_start(profile);
    size_t loops_projected = 0, loops_whole = 0;
    east_beast2_paged_loop_stats(&loops_projected, &loops_whole);
    EvalResult result = east_call(fn, args, num_args);
    east_profile_enable(false);
    clock_gettime(CLOCK_MONOTONIC, &t3);

    int exit_code = 0;

    if (result.status == EVAL_ERROR) {
        report_message("Error: ", result.error_message ? result.error_message : "unknown error");
        for (size_t i = 0; i < result.num_locations; i++) {
            fprintf(stderr, "  at %s:%ld:%ld\n",
                    result.locations[i].filename ? result.locations[i].filename : "?",
                    (long)result.locations[i].line, (long)result.locations[i].column);
        }
        exit_code = 1;
    } else {
        /* Save or print result. A paged input returned as the output
         * hydrates here — the encoders and printer walk eager values. */
        EastValue *out_val = east_paged_hydrated(result.value);
        if (!out_val) {
            char *err = east_builtin_get_error();
            fprintf(stderr, "Error: %s\n", err ? err : "failed to hydrate the paged output");
            free(err);
            exit_code = 1;
        } else if (output_file) {
            if (save_value(output_file, out_val, return_type) != 0) {
                exit_code = 1;
            } else if (verbose) {
                char *ts = format_type(return_type);
                char sz[32];
                format_file_size(output_file, sz, sizeof(sz));
                fprintf(stderr, "Output: %s  (%s)\n  %s\n", output_file, sz, ts ? ts : "?");
                free(ts);
            }
        } else if (print_value(out_val, return_type) != 0) {
            exit_code = 1;
        }
    }

    clock_gettime(CLOCK_MONOTONIC, &t4);

    /* What reading each lazy input came to, and what the loops that paged
     * them decoded. */
    if (verbose) {
        for (size_t i = 0; i < num_args; i++)
            report_input_reads(i, args[i]);
        if (any_paged(args, num_args)) report_paged_loops(loops_projected, loops_whole);
    }

    if (profiling) east_profile_finish(stderr);

    /* Cleanup. The compiled function owns the map that is current: it stops
     * being the current one before the function frees it. */
    if (result.value) east_value_release(result.value);
    eval_result_free(&result);
    east_set_source_map(NULL);
    east_compiled_fn_free(fn);
    for (size_t i = 0; i < num_args; i++)
        east_value_release(args[i]);
    free(args);
    ir_node_release(ir);
    platform_registry_free(platform);
    builtin_registry_free(builtins);

    clock_gettime(CLOCK_MONOTONIC, &t5);

    if (verbose) {
        long peak_kb = east_peak_rss_kb();

        fprintf(stderr, "\nTiming:\n");
        fprintf(stderr, "  Load:     %8.1f ms\n", elapsed_ms(&t0, &t1));
        fprintf(stderr, "  Compile:  %8.1f ms\n", elapsed_ms(&t1, &t2));
        fprintf(stderr, "  Execute:  %8.1f ms\n", elapsed_ms(&t2, &t3));
        fprintf(stderr, "  Output:   %8.1f ms\n", elapsed_ms(&t3, &t4));
        fprintf(stderr, "  Total:    %8.1f ms\n", elapsed_ms(&t0, &t5));
        fprintf(stderr, "\nMemory:\n");
        if (peak_kb >= 1024)
            fprintf(stderr, "  Peak RSS: %8.1f MB\n", (double)peak_kb / 1024.0);
        else
            fprintf(stderr, "  Peak RSS: %8ld KB\n", peak_kb);
    }

    return exit_code;
}

/* ------------------------------------------------------------------ */
/*  Exec: the runner protocol (east/unit.h)                            */
/* ------------------------------------------------------------------ */

/* What a unit's steps share as they are done. */
typedef struct {
    const EastUnit *unit;
    BuiltinRegistry *builtins; /* NULL for a unit that only patches */
    PlatformRegistry *platform;
    bool verbose;
    HeldInputs held;
    struct timespec mark;          /* when the last lap ended */
    EastUnitStepResult *steps;     /* what each step begun came to, in order */
    EastUnitPatchOutcome *patches; /* what each that is a patch did */
    size_t begun;
} Exec;

/* Adds the time since the last lap to `phase`, one of the step's in hand. */
static void exec_lap(Exec *exec, double *phase)
{
    struct timespec now;
    clock_gettime(CLOCK_MONOTONIC, &now);
    *phase += elapsed_ms(&exec->mark, &now);
    exec->mark = now;
}

/* A failed exec step: the message the library posted, else `fallback`. */
static EvalResult exec_error(const char *fallback)
{
    char *posted = east_builtin_get_error();
    EvalResult r = eval_error(posted ? posted : fallback);
    free(posted);
    return r;
}

/* Writes a step's output, given what its program returned, whose value it takes:
 * ok, or why it cannot be written. */
static EvalResult exec_finish(EastUnitSink *sink, EvalResult returned)
{
    bool ok = east_unit_sink_finish(sink, returned.value);
    if (returned.value) east_value_release(returned.value);
    eval_result_free(&returned);
    return ok ? eval_ok(east_null()) : exec_error("exec: the output cannot be written");
}

/* The registries a unit's functions compile against: the builtins, and the
 * platform packages the unit names. False with the message posted. */
static bool exec_registries(const EastUnit *unit, BuiltinRegistry **builtins_out,
                            PlatformRegistry **platform_out)
{
    BuiltinRegistry *builtins = NULL;
    PlatformRegistry *platform = NULL;
    if (!new_registries(&builtins, &platform)) {
        east_builtin_error("exec: out of memory");
        return false;
    }
    char err[4096];
    for (size_t i = 0; i < unit->num_platforms; i++) {
        if (!register_package(platform, unit->platforms[i], err, sizeof(err))) {
            east_builtin_error(err);
            platform_registry_free(platform);
            builtin_registry_free(builtins);
            return false;
        }
    }
    *builtins_out = builtins;
    *platform_out = platform;
    return true;
}

/* The function in an IR file, compiled with the unit's registries: what a
 * dict's equal keys or a fold's values fold with. `out` takes the IR and the
 * compiled function, which own the file's source map. False with the message
 * posted. */
static bool exec_function(const char *path, PlatformRegistry *platform, BuiltinRegistry *builtins,
                          UnitFunction *out)
{
    out->ir = NULL;
    out->fn = NULL;
    char msg[1024];
    EastSourceMap *map = NULL;
    EastValue *ir_val = load_ir_with_map(path, &map);
    IRNode *ir = ir_val ? east_ir_from_value(ir_val) : NULL;
    /* Why the program cannot be built, when the loader says. */
    char *why = ir_val && !ir ? east_builtin_get_error() : NULL;
    if (ir_val) east_value_release(ir_val);
    if (!ir || ir->kind != IR_FUNCTION) {
        snprintf(msg, sizeof(msg), "exec: %s does not hold a function%s%s", path, why ? ": " : "",
                 why ? why : "");
        free(why);
        east_builtin_error(msg);
        if (ir) ir_node_release(ir);
        east_source_map_release(map);
        return false;
    }
    const EastSourceMap *saved_map = east_get_source_map();
    if (map) east_set_source_map(map);
    char *err = NULL;
    EastCompiledFn *fn = east_compile_fn(ir, platform, builtins, &err);
    east_set_source_map(saved_map);
    if (!fn) {
        snprintf(msg, sizeof(msg), "exec: %s: %s", path,
                 err ? err : "the function does not compile");
        east_builtin_error(msg);
        free(err);
        ir_node_release(ir);
        east_source_map_release(map);
        return false;
    }
    if (map) fn->source_map = map;
    out->ir = ir;
    out->fn = fn;
    return true;
}

/* A run step: the program evaluated on its inputs, its output written by
 * kind. A verbose exec gives the account of each input `run -v` gives — its
 * file, how it opened, and what reading it came to — which is what reaches a
 * task's log. */
static EvalResult exec_run(Exec *exec, const EastUnitStep *step, EastUnitStepResult *took)
{
    bool verbose = exec->verbose;
    char msg[1024];
    EastSourceMap *map = NULL;
    IRNode *ir = load_program(step->program, false, &map);
    if (!ir) {
        snprintf(msg, sizeof(msg), "exec: %s does not hold a program", step->program);
        return eval_error(msg);
    }
    EastType *fn_type = ir->type;
    size_t num_params = fn_type->data.function.num_inputs;
    EastType **param_types = fn_type->data.function.inputs;
    /* Every kind but a value is emitted, through the trailing parameter. */
    bool emitted = step->output.kind != EAST_UNIT_VALUE;
    static const char *kinds[5] = {"value", "array", "set", "dict", "fold"};
    EvalResult r = eval_ok(east_null());
    UnitFunction fold = {NULL, NULL};
    EastValue *zero = NULL;
    EastValue **args = calloc(num_params ? num_params : 1, sizeof(EastValue *));
    EastCompiledFn *fn = NULL;
    EastUnitSink *sink = NULL;
    size_t file_params = emitted && num_params > 0 ? num_params - 1 : num_params;
    if (!args) {
        r = eval_error("exec: out of memory");
    } else if (emitted && num_params == 0) {
        snprintf(msg, sizeof(msg),
                 "exec: a %s output is emitted: the program's trailing parameter must be emit, "
                 "a function",
                 step->output.changes ? "changes" : kinds[step->output.kind]);
        r = eval_error(msg);
    } else if (step->num_inputs != file_params) {
        /* The whole signature, however long its types print. */
        char *signature = format_signature(fn_type);
        char *text = east_strfmt("Function expects %zu inputs, got %zu\nSignature: %s", file_params,
                                 step->num_inputs, signature ? signature : "?");
        east_free(signature);
        r = eval_error(text ? text : "exec: out of memory");
        east_free(text);
    }

    /* What the output folds with: a dict's merge, a fold's combine and zero.
     * A program with no parameters has no emit to read: it was refused above. */
    EastType *emit_type = emitted && num_params > 0 ? param_types[num_params - 1] : NULL;
    const char *fold_path = step->output.kind == EAST_UNIT_DICT   ? step->output.merge
                            : step->output.kind == EAST_UNIT_FOLD ? step->output.combine
                                                                  : NULL;
    if (r.status != EVAL_ERROR && fold_path &&
        !exec_function(fold_path, exec->platform, exec->builtins, &fold))
        r = exec_error("exec: the output's function cannot be loaded");
    if (r.status != EVAL_ERROR && step->output.kind == EAST_UNIT_FOLD && emit_type &&
        emit_type->kind == EAST_TYPE_FUNCTION && emit_type->data.function.num_inputs == 1) {
        zero = load_input_value(step->output.zero, emit_type->data.function.inputs[0], false, NULL);
        if (!zero) {
            snprintf(msg, sizeof(msg), "exec: fold: the zero %s cannot be read", step->output.zero);
            r = eval_error(msg);
        }
    }

    /* The inputs, frozen: each collection opened lazily, or every input
     * decoded whole, as the step's `decode` says. */
    if (verbose && r.status != EVAL_ERROR) {
        char size[32];
        format_file_size(step->program, size, sizeof(size));
        fprintf(stderr, "Running: %s  (%s)\n", step->program, size);
        for (size_t i = 0; i < file_params; i++)
            report_input(i, step->inputs[i], param_types[i]);
    }
    if (r.status != EVAL_ERROR) {
        size_t i = load_inputs((const char *const *)step->inputs, param_types, file_params,
                               step->whole, verbose, &exec->held, args);
        if (i < file_params) {
            char *ts = format_type(param_types[i]);
            snprintf(msg, sizeof(msg), "exec: input %zu (%s) cannot be read as %s", i,
                     step->inputs[i], ts ? ts : "?");
            free(ts);
            r = eval_error(msg);
        }
    }
    exec_lap(exec, &took->load_ms);

    if (r.status != EVAL_ERROR) {
        /* The program's map is current while it compiles, so a compile error
         * names its node's location, and stays current while it runs. */
        if (map) east_set_source_map(map);
        char *err = NULL;
        fn = east_compile_fn(ir, exec->platform, exec->builtins, &err);
        if (fn) {
            if (map) fn->source_map = map;
            map = NULL;
        } else {
            r = eval_error(err ? err : "Failed to compile IR");
            free(err);
        }
    }
    if (r.status != EVAL_ERROR) {
        sink = east_unit_sink_new(
            &step->output, emitted ? emit_type : fn_type->data.function.output,
            step->output.kind == EAST_UNIT_DICT ? fold.fn : NULL,
            step->output.kind == EAST_UNIT_FOLD ? fold.fn : NULL, zero, fn->source_map);
        if (!sink) r = exec_error("exec: the output cannot be opened");
    }
    if (r.status != EVAL_ERROR && emitted) {
        args[num_params - 1] = east_unit_sink_function(sink, emit_type);
        if (!args[num_params - 1]) r = eval_error("exec: failed to construct the emit capability");
    }
    exec_lap(exec, &took->compile_ms);

    if (r.status != EVAL_ERROR) {
        eval_result_free(&r);
        size_t loops_projected = 0, loops_whole = 0;
        east_beast2_paged_loop_stats(&loops_projected, &loops_whole);
        r = east_call(fn, args, num_params);
        exec_lap(exec, &took->execute_ms);
        /* A value and a fold may hand back a lazy input, which writing them
         * reads. What a set or a dict emitted is encoded already, and merging
         * its runs takes memory of its own: the inputs go first, but those a
         * later step reads. */
        bool reads_on = step->output.kind == EAST_UNIT_VALUE || step->output.kind == EAST_UNIT_FOLD;
        bool ran = r.status != EVAL_ERROR;
        if (ran && reads_on) r = exec_finish(sink, r);
        /* What reading each lazy input came to, up to a failure, and what the
         * loops that paged them decoded. */
        if (verbose) {
            for (size_t i = 0; i < file_params; i++)
                report_input_reads(i, args[i]);
            if (any_paged(args, file_params)) report_paged_loops(loops_projected, loops_whole);
        }
        for (size_t i = 0; i < file_params; i++) {
            if (args[i]) east_value_release(args[i]);
            args[i] = NULL;
        }
        held_let_go(&exec->held);
        if (ran && !reads_on) r = exec_finish(sink, r);
        if (ran) exec_lap(exec, &took->output_ms);
    }

    /* The emit capability refers to the sink, so it goes first. */
    for (size_t i = 0; args && i < num_params; i++)
        if (args[i]) east_value_release(args[i]);
    free(args);
    east_unit_sink_free(sink);
    if (zero) east_value_release(zero);
    unit_function_free(&fold);
    if (fn) east_compiled_fn_free(fn);
    east_set_source_map(NULL);
    east_source_map_release(map);
    ir_node_release(ir);
    return r;
}

/* A merge step: set or dict parts merged into one, or fold partials folded in
 * order from zero. */
static EvalResult exec_merge(Exec *exec, const EastUnitStep *step, EastUnitStepResult *took)
{
    if (step->output.kind == EAST_UNIT_ARRAY)
        return eval_error("exec: an array's parts are concatenated, never merged: a merge unit "
                          "takes set, dict, changes or fold parts");
    if (step->output.kind == EAST_UNIT_VALUE)
        return eval_error("exec: a value has no parts: a merge unit takes set, dict, changes or "
                          "fold parts");
    char msg[1024];
    EvalResult r = eval_ok(east_null());
    UnitFunction fold = {NULL, NULL};
    const char *fold_path = step->output.kind == EAST_UNIT_DICT   ? step->output.merge
                            : step->output.kind == EAST_UNIT_FOLD ? step->output.combine
                                                                  : NULL;
    if (fold_path && !exec_function(fold_path, exec->platform, exec->builtins, &fold))
        r = exec_error("exec: the output's function cannot be loaded");

    if (r.status != EVAL_ERROR && step->output.kind == EAST_UNIT_FOLD) {
        /* A merge of fold partials has no program to say what was emitted:
         * the combine's own type does — read as a function type only once
         * it is one. */
        EastType *t = fold.fn->fn_type;
        bool is_function =
            t && (t->kind == EAST_TYPE_FUNCTION || t->kind == EAST_TYPE_ASYNC_FUNCTION);
        EastType *value_type = is_function ? t->data.function.output : NULL;
        if (!is_function) {
            char *printed = t ? format_type(t) : NULL;
            snprintf(msg, sizeof(msg), "exec: combine: expected a function (T, T) -> T, got %s",
                     printed ? printed : "no function type");
            free(printed);
            r = eval_error(msg);
        } else if (t->data.function.num_inputs != 2 ||
                   !east_type_equal(t->data.function.inputs[0], value_type) ||
                   !east_type_equal(t->data.function.inputs[1], value_type)) {
            char *printed_t = format_type(value_type);
            char *printed = format_type(t);
            snprintf(msg, sizeof(msg),
                     "exec: combine: expected a function (T, T) -> T (T = %s), got %s",
                     printed_t ? printed_t : "?", printed ? printed : "?");
            free(printed_t);
            free(printed);
            r = eval_error(msg);
        }
        EastValue *acc = r.status != EVAL_ERROR
                             ? load_input_value(step->output.zero, value_type, false, NULL)
                             : NULL;
        if (r.status != EVAL_ERROR && !acc) {
            snprintf(msg, sizeof(msg), "exec: fold: the zero %s cannot be read", step->output.zero);
            r = eval_error(msg);
        }
        exec_lap(exec, &took->compile_ms);
        for (size_t i = 0; r.status != EVAL_ERROR && i < step->num_inputs; i++) {
            EastValue *part = load_input_value(step->inputs[i], value_type, false, NULL);
            if (!part) {
                snprintf(msg, sizeof(msg), "exec: part %zu (%s) cannot be read", i,
                         step->inputs[i]);
                eval_result_free(&r);
                r = eval_error(msg);
                break;
            }
            EastValue *fold_args[2] = {acc, part};
            EvalResult c = east_call(fold.fn, fold_args, 2);
            east_value_release(part);
            if (c.status == EVAL_ERROR) {
                eval_result_free(&r);
                r = c;
                break;
            }
            east_value_release(acc);
            acc = c.value; /* the result's reference */
            eval_result_free(&c);
        }
        exec_lap(exec, &took->execute_ms);
        /* An accumulator holding functions is written under the partials'
         * map, as the units that wrote them wrote them. */
        EastSourceMap *sm =
            r.status != EVAL_ERROR && step->num_inputs > 0 && east_type_holds_function(value_type)
                ? east_merge_part_source_map(step->inputs[0])
                : NULL;
        if (r.status != EVAL_ERROR &&
            !east_unit_write_value(step->output.path, acc, value_type, sm)) {
            eval_result_free(&r);
            r = exec_error("exec: the output cannot be written");
        }
        east_source_map_release(sm);
        if (acc) east_value_release(acc);
        exec_lap(exec, &took->output_ms);
    } else if (r.status != EVAL_ERROR) {
        exec_lap(exec, &took->load_ms);
        if (!east_unit_merge_parts(step, fold.fn)) {
            eval_result_free(&r);
            r = exec_error("exec: the parts cannot be merged");
        }
        exec_lap(exec, &took->execute_ms);
    }
    unit_function_free(&fold);
    return r;
}

/* An intake step: a delivered collection taken in as the Writer writes it, a
 * segment at a time, into the manifest directory the step names. */
static EvalResult exec_intake(Exec *exec, const EastUnitStep *step, EastUnitStepResult *took)
{
    exec_lap(exec, &took->load_ms);
    EastBeast2IntakeStats stats;
    bool ok = east_unit_intake(step, &stats);
    exec_lap(exec, &took->execute_ms);
    return ok ? eval_ok(east_null()) : exec_error("exec: the delivery cannot be taken in");
}

/* A patch step: its jobs done by the library, which loads each job's fold
 * itself, since a patch calls no platform function. `patched` takes how it
 * ended: a conflict and a refusal are outcomes of their own, never a failure. */
static EvalResult exec_patch(Exec *exec, const EastUnitStep *step, EastUnitStepResult *took,
                             EastUnitPatchOutcome *patched)
{
    east_unit_patch(step, patched);
    took->load_ms += patched->load_ms;
    took->compile_ms += patched->compile_ms;
    took->execute_ms += patched->execute_ms;
    took->output_ms += patched->output_ms;
    took->unchanged = patched->unchanged;
    took->num_unchanged = patched->num_unchanged;
    clock_gettime(CLOCK_MONOTONIC, &exec->mark);
    if (patched->outcome == EAST_UNIT_OK) return eval_ok(east_null());
    return eval_error(patched->message ? patched->message : "exec: the patch cannot be applied");
}

/* Does a unit's steps in order, each begun once the one before it has ended ok,
 * and answers how the last one begun ended. */
static EvalResult exec_steps(Exec *exec)
{
    const EastUnit *unit = exec->unit;
    const char *refusal = east_unit_refusal(unit);
    if (refusal) return eval_error(refusal);
    exec->steps = calloc(unit->num_steps, sizeof(*exec->steps));
    exec->patches = calloc(unit->num_steps, sizeof(*exec->patches));
    if (!exec->steps || !exec->patches) return eval_error("exec: out of memory");
    /* A patch loads its folds itself: a unit of nothing else needs no
     * registries. */
    bool patches = true;
    for (size_t i = 0; i < unit->num_steps; i++)
        patches = patches && unit->steps[i].kind == EAST_UNIT_PATCH;
    if (!patches && !exec_registries(unit, &exec->builtins, &exec->platform))
        return exec_error("exec: the platforms cannot be loaded");
    EvalResult r = eval_ok(east_null());
    for (size_t i = 0; r.status != EVAL_ERROR && i < unit->num_steps; i++) {
        const EastUnitStep *step = &unit->steps[i];
        EastUnitStepResult *took = &exec->steps[i];
        exec->begun++;
        exec->held.step = i;
        eval_result_free(&r);
        switch (step->kind) {
        case EAST_UNIT_INTAKE:
            r = exec_intake(exec, step, took);
            break;
        case EAST_UNIT_MERGE:
            r = exec_merge(exec, step, took);
            break;
        case EAST_UNIT_PATCH:
            r = exec_patch(exec, step, took, &exec->patches[i]);
            break;
        default:
            r = exec_run(exec, step, took);
            break;
        }
        held_let_go(&exec->held);
    }
    return r;
}

/* Lets go of what a unit's steps shared. */
static void exec_dispose(Exec *exec)
{
    exec->held.step = exec->unit->num_steps;
    held_let_go(&exec->held);
    free(exec->held.inputs);
    for (size_t i = 0; exec->patches && i < exec->unit->num_steps; i++)
        east_unit_patch_outcome_free(&exec->patches[i]);
    free(exec->patches);
    free(exec->steps);
    platform_registry_free(exec->platform);
    builtin_registry_free(exec->builtins);
}

/* Prints where each step's time went, and the process's peak memory, in the
 * words east-node and east-py print them. */
static void report_result(const EastUnitResult *result)
{
    for (size_t i = 0; i < result->num_steps; i++) {
        const EastUnitStepResult *took = &result->steps[i];
        if (result->num_steps == 1)
            fprintf(stderr, "\nTiming:\n");
        else
            fprintf(stderr, "\nTiming, step %zu:\n", i + 1);
        fprintf(stderr, "  Load:     %8.1f ms\n", took->load_ms);
        fprintf(stderr, "  Compile:  %8.1f ms\n", took->compile_ms);
        fprintf(stderr, "  Execute:  %8.1f ms\n", took->execute_ms);
        fprintf(stderr, "  Output:   %8.1f ms\n", took->output_ms);
        fprintf(stderr, "  Total:    %8.1f ms\n",
                took->load_ms + took->compile_ms + took->execute_ms + took->output_ms);
    }
    fprintf(stderr, "\nMemory:\n");
    fprintf(stderr, "  Peak RSS: %8.1f MB\n", (double)result->peak_bytes / (1024.0 * 1024.0));
}

/* Prints how a unit that did not end ok ended, as every runner does. */
static void report_outcome(const EastUnitResult *result)
{
    if (result->outcome == EAST_UNIT_CONFLICT)
        fprintf(stderr, "Conflict: job %lld: ", (long long)result->job);
    else if (result->outcome == EAST_UNIT_REFUSED)
        fprintf(stderr, "Refused: %s: ", result->refusal);
    else
        fputs("Error: ", stderr);
    report_message("", result->message);
    for (size_t i = 0; i < result->num_locations; i++)
        fprintf(stderr, "  at %s:%lld:%lld\n", result->locations[i].filename,
                (long long)result->locations[i].line, (long long)result->locations[i].column);
}

/* `exec <unit>`: the unit's work done, its output written and its result
 * recorded where it says. Exits 0 for an ok outcome, 1 for a failure and
 * UNIT_REFUSED_EXIT_CODE for a patch's conflict or refusal, whose message and
 * locations also go to stderr; a unit that cannot be read, or a result that
 * cannot be written, leaves no result and exits 2. With `profile`, or
 * EAST_PROFILE set, the work is profiled and its report printed on stderr after
 * the outcome. */
static int cmd_exec(const char *unit_path, bool verbose, bool profile)
{
    east_type_of_type_init();
    EastUnit *unit = east_unit_read(unit_path);
    if (!unit) {
        char *err = east_builtin_get_error();
        fprintf(stderr, "Error: exec %s: %s\n", unit_path, err ? err : "the unit cannot be read");
        free(err);
        return 2;
    }
    /* The grant caps every pool the library starts; one thread frames every
     * output inline. */
    east_set_thread_limit(unit->threads < 1 ? 1 : unit->threads > 1024 ? 1024 : (int)unit->threads);
    /* A unit whose host places segments as they are read turns the manifest
     * openers' asking on for this process, and only such a unit does. */
    if (unit->fetch)
        setenv(EAST_BEAST2_FETCH_SEGMENTS_ENV, "1", 1);
    else
        unsetenv(EAST_BEAST2_FETCH_SEGMENTS_ENV);
    Exec exec;
    memset(&exec, 0, sizeof(exec));
    exec.unit = unit;
    exec.verbose = verbose;
    exec.held.unit = unit;
    clock_gettime(CLOCK_MONOTONIC, &exec.mark);
    bool profiling = east_profile_start(profile);
    EvalResult outcome = exec_steps(&exec);
    east_profile_enable(false);

    bool ok = outcome.status != EVAL_ERROR;
    /* A patch that did not end ok says how itself, with its own locations:
     * where a job's fold raised its conflict. */
    const EastUnitPatchOutcome *patched = NULL;
    if (!ok && exec.begun > 0 && unit->steps[exec.begun - 1].kind == EAST_UNIT_PATCH)
        patched = &exec.patches[exec.begun - 1];
    size_t num_locations = ok ? 0 : patched ? patched->num_locations : outcome.num_locations;
    EastUnitLocation *locations =
        num_locations > 0 ? calloc(num_locations, sizeof(EastUnitLocation)) : NULL;
    if (!locations) num_locations = 0;
    for (size_t i = 0; i < num_locations; i++) {
        if (patched) {
            locations[i] = patched->locations[i];
        } else {
            locations[i].filename = outcome.locations[i].filename;
            locations[i].line = outcome.locations[i].line;
            locations[i].column = outcome.locations[i].column;
        }
        if (!locations[i].filename) locations[i].filename = "";
    }
    const char *message = ok                      ? NULL
                          : outcome.error_message ? outcome.error_message
                                                  : "unknown error";
    EastUnitResult result = {
        .outcome = ok        ? EAST_UNIT_OK
                   : patched ? patched->outcome
                             : EAST_UNIT_FAILED,
        .job = patched ? patched->job : 0,
        .refusal = patched && patched->refusal ? patched->refusal : "",
        .message = message,
        .locations = locations,
        .num_locations = num_locations,
        .peak_bytes = (uint64_t)east_peak_rss_kb() * 1024u,
        .steps = exec.steps,
        .num_steps = exec.begun,
    };
    int code = ok ? 0 : result.outcome == EAST_UNIT_FAILED ? 1 : UNIT_REFUSED_EXIT_CODE;
    if (!east_unit_write_result(unit->result, &result)) {
        char *err = east_builtin_get_error();
        fprintf(stderr, "Error: exec %s: %s\n", unit_path,
                err ? err : "the result cannot be written");
        free(err);
        code = 2;
    } else if (!ok) {
        report_outcome(&result);
    }
    if (profiling) east_profile_finish(stderr);
    if (verbose) report_result(&result);
    free(locations);
    exec_dispose(&exec);
    if (outcome.value) east_value_release(outcome.value);
    eval_result_free(&outcome);
    east_unit_free(unit);
    return code;
}

/* ------------------------------------------------------------------ */
/*  Convert: decode a value file and re-encode in another format       */
/* ------------------------------------------------------------------ */

static int cmd_convert(const char *in_path, const char *out_path, const char *type_text,
                       bool verbose)
{
    east_type_of_type_init();

    FileFormat in_fmt = detect_format(in_path);
    if (in_fmt == FMT_UNKNOWN) {
        fprintf(stderr,
                "Error: Unknown input file extension: %s\n"
                "Supported: .beast2, .beast, .east, .json\n",
                in_path);
        return 1;
    }

    /* Determine the value type: either from user's --type (east-text form),
     * or extracted from beast2-full's embedded type table. Other formats
     * (.beast v1, .east, .json) don't self-describe, so --type is required. */
    EastType *type = NULL;
    EastValue *value = NULL;

    if (type_text) {
        type = east_parse_type(type_text);
        if (!type) {
            fprintf(stderr, "Error: Failed to parse --type: %s\n", type_text);
            return 1;
        }
        value = load_value(in_path, type);
    } else if (in_fmt == FMT_BEAST2) {
        size_t len = 0;
        uint8_t *data = read_file_binary(in_path, &len);
        if (!data) return 1;
        /* Auto-decode: reads type from embedded header. */
        free(east_builtin_get_error());
        value = east_beast2_decode_auto(data, len);
        if (!value) {
            east_beast2_explain_failure(data, len);
            report_unread("decode Beast2", in_path);
            free(data);
            return 1;
        }
        type = east_beast2_extract_type(data, len);
        free(data);
    } else {
        fprintf(stderr, "Error: --type is required for .%s input (only .beast2 self-describes)\n",
                format_name(in_fmt));
        return 1;
    }

    if (!value || !type) {
        fprintf(stderr, "Error: Failed to load value\n");
        if (type) east_type_release(type);
        if (value) east_value_release(value);
        return 1;
    }

    int rc;
    if (out_path) {
        rc = save_value(out_path, value, type);
        if (verbose && rc == 0) {
            char sz[32];
            format_file_size(out_path, sz, sizeof(sz));
            fprintf(stderr, "Wrote %s  (%s)\n", out_path, sz);
        }
    } else {
        /* Default: print east-text to stdout. */
        rc = print_value(value, type) == 0 ? 0 : 1;
    }

    east_value_release(value);
    east_type_release(type);
    return rc;
}

/* ------------------------------------------------------------------ */
/*  ir: the IR toolbox (normalize / diff / convert), issue #627           */
/* ------------------------------------------------------------------ */

/* Load an IR file with its source map: the JSON wrapper {ir, source_map}
 * (or raw IR JSON), or a beast2 blob whose header carries the map. */
static EastValue *load_ir_with_map(const char *path, EastSourceMap **map_out)
{
    *map_out = NULL;
    FileFormat fmt = detect_format(path);
    if (fmt == FMT_JSON) {
        size_t len = 0;
        char *text = read_file_text(path, &len);
        if (!text) return NULL;
        EastValue *ir_val = NULL;
        IRNode *node = east_json_decode_ir(text, &ir_val, map_out);
        free(text);
        if (node) ir_node_release(node);
        if (!ir_val) fprintf(stderr, "Error: Failed to decode JSON IR from %s\n", path);
        return ir_val;
    }
    if (fmt == FMT_BEAST2) {
        size_t len = 0;
        uint8_t *data = read_file_binary(path, &len);
        if (!data) return NULL;
        EastValue *ir_val = NULL;
        free(east_builtin_get_error()); /* a reason reported is this load's own */
        IRNode *node = east_beast2_decode_ir(data, len, &ir_val, map_out);
        if (!ir_val) east_beast2_explain_failure(data, len);
        free(data);
        if (node) ir_node_release(node);
        if (!ir_val) report_unread("decode Beast2 IR", path);
        return ir_val;
    }
    EastValue *v = load_ir(path, false);
    return v;
}

/* Write an IR value with its map: .json (the wrapper) or .beast2 (header map). */
static int save_ir_with_map(const char *path, EastValue *ir, EastSourceMap *map)
{
    FileFormat fmt = path ? detect_format(path) : FMT_JSON;
    if (fmt == FMT_BEAST2) {
        ByteBuffer *buf = east_beast2_encode_ir(ir, map);
        if (!buf) {
            report_unwritten("Beast2 encode");
            return 1;
        }
        int rc = write_file_binary(path, buf->data, buf->len);
        byte_buffer_free(buf);
        return rc == 0 ? 0 : 1;
    }
    if (fmt != FMT_JSON) {
        fprintf(stderr, "Error: ir writes .json or .beast2, got %s\n", path);
        return 1;
    }
    EastValue *sm_val = east_source_map_to_value(map);
    EastValue *fields[2] = {ir, sm_val};
    EastValue *wrapper = sm_val ? east_struct_new((const char *[]){"ir", "source_map"}, fields, 2,
                                                  east_ir_wrapper_type())
                                : NULL;
    if (sm_val) east_value_release(sm_val);
    char *text = wrapper ? east_json_encode(wrapper, east_ir_wrapper_type()) : NULL;
    if (wrapper) east_value_release(wrapper);
    if (!text) {
        report_unwritten("JSON encode");
        return 1;
    }
    int rc = path ? write_file_text(path, text) : write_stdout(text, strlen(text));
    free(text);
    return rc == 0 ? 0 : 1;
}

static int cmd_ir_normalize(const char *in_path, const char *out_path)
{
    east_type_of_type_init();
    EastSourceMap *map = NULL;
    EastValue *ir = load_ir_with_map(in_path, &map);
    if (!ir) return 1;
    EastValue *norm = east_ir_normalize(ir);
    east_value_release(ir);
    east_source_map_release(map);
    if (!norm) {
        fprintf(stderr, "Error: IR normalization failed (unknown node kind?)\n");
        return 1;
    }
    int rc = save_ir_with_map(out_path, norm, NULL);
    east_value_release(norm);
    return rc;
}

static int cmd_ir_diff(const char *a_path, const char *b_path, bool raw)
{
    east_type_of_type_init();
    EastSourceMap *ma = NULL, *mb = NULL;
    EastValue *a = load_ir_with_map(a_path, &ma);
    EastValue *b = a ? load_ir_with_map(b_path, &mb) : NULL;
    east_source_map_release(ma);
    east_source_map_release(mb);
    if (!a || !b) {
        if (a) east_value_release(a);
        return 2;
    }
    EastValue *na = a, *nb = b;
    if (!raw) {
        na = east_ir_normalize(a);
        nb = east_ir_normalize(b);
        east_value_release(a);
        east_value_release(b);
        if (!na || !nb) {
            fprintf(stderr, "Error: IR normalization failed\n");
            if (na) east_value_release(na);
            if (nb) east_value_release(nb);
            return 2;
        }
    }
    char *path = east_value_diff_path(na, nb);
    east_value_release(na);
    east_value_release(nb);
    if (path) {
        printf("differ at %s\n", path);
        free(path);
        return 1;
    }
    printf("identical\n");
    return 0;
}

static int cmd_ir_convert(const char *in_path, const char *out_path)
{
    east_type_of_type_init();
    if (!out_path) {
        fprintf(stderr, "Error: ir convert requires -o <out.json|out.beast2>\n");
        return 1;
    }
    EastSourceMap *map = NULL;
    EastValue *ir = load_ir_with_map(in_path, &map);
    if (!ir) return 1;
    int rc = save_ir_with_map(out_path, ir, map);
    east_value_release(ir);
    east_source_map_release(map);
    return rc;
}

static int cmd_ir(int argc, char **argv)
{
    if (argc < 3) {
        fprintf(stderr, "Error: ir requires a subcommand: normalize | diff | convert\n");
        return 1;
    }
    const char *sub = argv[2];
    const char *positional[2] = {NULL, NULL};
    int n_pos = 0;
    const char *out_path = NULL;
    bool raw = false;
    for (int i = 3; i < argc; i++) {
        if ((strcmp(argv[i], "-o") == 0 || strcmp(argv[i], "--output") == 0) && i + 1 < argc) {
            out_path = argv[++i];
        } else if (strcmp(argv[i], "--raw") == 0) {
            raw = true;
        } else if (argv[i][0] != '-' && n_pos < 2) {
            positional[n_pos++] = argv[i];
        } else {
            fprintf(stderr, "Error: Unknown option: %s\n", argv[i]);
            return 1;
        }
    }
    if (strcmp(sub, "normalize") == 0) {
        if (n_pos != 1) {
            fprintf(stderr, "Error: ir normalize <ir_file> [-o FILE]\n");
            return 1;
        }
        return cmd_ir_normalize(positional[0], out_path);
    }
    if (strcmp(sub, "diff") == 0) {
        if (n_pos != 2) {
            fprintf(stderr, "Error: ir diff <ir_file_a> <ir_file_b> [--raw]\n");
            return 1;
        }
        return cmd_ir_diff(positional[0], positional[1], raw);
    }
    if (strcmp(sub, "convert") == 0) {
        if (n_pos != 1) {
            fprintf(stderr, "Error: ir convert <ir_file> -o FILE\n");
            return 1;
        }
        return cmd_ir_convert(positional[0], out_path);
    }
    fprintf(stderr, "Error: Unknown ir subcommand: %s (normalize | diff | convert)\n", sub);
    return 1;
}

static int cmd_version(const char **packages, int num_packages)
{
    printf("east-c-cli %s\n", EAST_CLI_VERSION);
    printf("east-c %s\n", EAST_RUNTIME_VERSION);

    if (num_packages > 0) {
        printf("\nPlatforms:\n");
        for (int i = 0; i < num_packages; i++) {
            if (is_std_package(packages[i])) {
                /* Count functions by registering into a temp registry */
                PlatformRegistry *tmp = platform_registry_new();
                if (!tmp) {
                    fprintf(stderr, "Error: out of memory\n");
                    return 1;
                }
                east_std_register_all(tmp);
                size_t fn_count =
                    hashmap_count(tmp->functions) + hashmap_count(tmp->generic_functions);
                printf("  east-c-std %s (%zu platform functions)\n", EAST_RUNTIME_VERSION,
                       fn_count);
                platform_registry_free(tmp);
            } else if (east_package_named(packages[i])) {
                const EastPackageInfo *info = east_package_named(packages[i]);
                char err[4096];
                const EastPackage *package = east_package_open(info, err, sizeof err);
                if (!package) {
                    printf("  %s: %s\n", info->name, err);
                    continue;
                }
                PlatformRegistry *tmp = platform_registry_new();
                if (!tmp) {
                    fprintf(stderr, "Error: out of memory\n");
                    return 1;
                }
                package->register_all(tmp);
                size_t fn_count =
                    hashmap_count(tmp->functions) + hashmap_count(tmp->generic_functions);
                printf("  %s %s (%zu platform functions; %s)\n    %s\n", info->name,
                       package->version(), fn_count, package->libraries(), package->path);
                platform_registry_free(tmp);
            } else {
                printf("  %s: not available\n", packages[i]);
            }
        }
    }

    return 0;
}

/* ------------------------------------------------------------------ */
/*  Usage / help                                                       */
/* ------------------------------------------------------------------ */

static void print_usage(const char *prog)
{
    /* A process started with an empty argument vector has no name. */
    if (!prog) prog = "east-c";
    fprintf(stderr,
            "Usage:\n"
            "  %s run <ir_file> [-p PACKAGE...] [-i FILE...] [-o FILE] [--decode lazy|whole]\n"
            "      [-v] [--profile]\n"
            "  %s exec <unit> [-v] [--profile]\n"
            "  %s convert <in_file> [-o FILE] [--type TYPE] [-v]\n"
            "  %s ir normalize <ir_file> [-o FILE]\n"
            "  %s ir diff <ir_file_a> <ir_file_b> [--raw]\n"
            "  %s ir convert <ir_file> -o FILE\n"
            "  %s version [-p PACKAGE...]\n"
            "\n"
            "Commands:\n"
            "  run      Run an East IR program\n"
            "  exec     Execute a unit, the runner protocol: run a program, merge the parts\n"
            "           of an output, take a delivered collection in, or patch stored\n"
            "           collections, or several of these in order, as the unit file says,\n"
            "           write the output and record the result; exit 0 when it is ok, 1 when\n"
            "           it failed and 4 when a patch met a conflict or a refusal. Relative\n"
            "           paths in the unit are relative to its directory.\n"
            "  convert  Decode a value file and re-encode in another format.\n"
            "           Output format is determined by -o's extension; omit -o to\n"
            "           print east-text to stdout. Auto-extracts the type from\n"
            "           .beast2 input; --type (east-text) required for other formats.\n"
            "  ir       The IR toolbox. normalize: the canonical form of an IR file\n"
            "           (loc_ids stripped, variables/labels renamed in lowering order,\n"
            "           captures recomputed, recursive type ids renumbered) — the\n"
            "           round-trip equality contract. diff: normalize two IR files and\n"
            "           report the first structural difference (exit 1) or 'identical'\n"
            "           (--raw compares as-is). convert: json <-> beast2 with the\n"
            "           source map intact.\n"
            "  version  Show version information\n"
            "\n"
            "Options:\n"
            "  -p, --package PACKAGE   Platform package: std (east-c-std), datascience\n"
            "                          (east-c-datascience: OR-Tools, XGBoost and the neural\n"
            "                          networks) or llm (east-c-llm: language models on\n"
            "                          llama.cpp). The last two are installed beside the\n"
            "                          runner as @elaraai/<package>, or found through\n"
            "                          EAST_C_PACKAGE_PATH\n"
            "  -i, --input FILE        Input data file (repeatable, order matches params)\n"
            "  -o, --output FILE       Output file for result\n"
            "      --decode MODE       How collection inputs are read: lazy (the default)\n"
            "                          opens each over its file and decodes a segment as the\n"
            "                          program reads it; whole decodes every input before the\n"
            "                          program runs. exec reads it from the unit (`decode`)\n"
            "  -v, --verbose           Enable verbose output\n"
            "      --exit-with-parent  Exit with status 1 once stdin reaches end of file —\n"
            "                          for a parent that holds a stdin pipe it never writes\n"
            "                          to, and takes the runner down with it (any command)\n"
            "      --profile           Print every East function and platform function\n"
            "                          called, by self time, with its call count and\n"
            "                          source location (run and exec)\n"
            "\n"
            "Environment:\n"
            "  EAST_C_PACKAGE_PATH       Directories holding a package's library (PATH-style),\n"
            "                            searched instead of the installed packages\n"
            "  EAST_PROFILE=1            Profile as --profile does, without the flag\n"
            "  EAST_PROFILE_INTERVAL=N   While profiling, print the profile so far every\n"
            "                            N seconds\n"
            "\n"
            "Supported formats: .json, .beast2, .beast, .east\n",
            prog, prog, prog, prog, prog, prog, prog);
}

/* ------------------------------------------------------------------ */
/*  Main                                                               */
/* ------------------------------------------------------------------ */

typedef struct {
    int argc;
    char **argv;
} cli_args;

/* Runs on a large-stack worker thread (see east_run_on_large_stack) so deeply
 * recursive East programs don't overflow the main thread's fixed stack. */
static int cli_main(void *arg)
{
    int argc = ((cli_args *)arg)->argc;
    char **argv = ((cli_args *)arg)->argv;

    if (argc < 2) {
        print_usage(argv[0]);
        return 1;
    }

    const char *command = argv[1];

    /* Collect options */
    const char *packages[MAX_PACKAGES];
    int num_packages = 0;
    const char *input_files[MAX_INPUTS];
    int num_inputs = 0;
    const char *output_file = NULL;
    bool verbose = false;
    const char *ir_path = NULL;
    bool profile = false;
    bool whole = false;

    if (strcmp(command, "run") == 0) {
        int i = 2;
        while (i < argc) {
            const char *a = argv[i];
            if ((strcmp(a, "-p") == 0 || strcmp(a, "--package") == 0) && i + 1 < argc) {
                if (num_packages >= MAX_PACKAGES) {
                    fprintf(stderr, "Error: Too many packages (max %d)\n", MAX_PACKAGES);
                    return 1;
                }
                packages[num_packages++] = argv[i + 1];
                i += 2;
            } else if ((strcmp(a, "-i") == 0 || strcmp(a, "--input") == 0) && i + 1 < argc) {
                if (num_inputs >= MAX_INPUTS) {
                    fprintf(stderr, "Error: Too many inputs (max %d)\n", MAX_INPUTS);
                    return 1;
                }
                input_files[num_inputs++] = argv[i + 1];
                i += 2;
            } else if ((strcmp(a, "-o") == 0 || strcmp(a, "--output") == 0) && i + 1 < argc) {
                output_file = argv[i + 1];
                i += 2;
            } else if (strcmp(a, "--decode") == 0 && i + 1 < argc) {
                if (strcmp(argv[i + 1], "whole") == 0) {
                    whole = true;
                } else if (strcmp(argv[i + 1], "lazy") == 0) {
                    whole = false;
                } else {
                    fprintf(stderr, "Error: --decode takes lazy or whole, not %s\n", argv[i + 1]);
                    return 1;
                }
                i += 2;
            } else if (strcmp(a, "-v") == 0 || strcmp(a, "--verbose") == 0) {
                verbose = true;
                i++;
            } else if (strcmp(a, "--profile") == 0) {
                profile = true;
                i++;
            } else if (a[0] != '-' && !ir_path) {
                ir_path = a;
                i++;
            } else {
                fprintf(stderr, "Error: Unknown option: %s\n", a);
                print_usage(argv[0]);
                return 1;
            }
        }

        if (!ir_path) {
            fprintf(stderr, "Error: Missing IR file argument\n");
            print_usage(argv[0]);
            return 1;
        }

        return cmd_run(ir_path, packages, num_packages, input_files, num_inputs, output_file, whole,
                       verbose, profile);

    } else if (strcmp(command, "exec") == 0) {
        const char *unit_path = NULL;
        for (int i = 2; i < argc; i++) {
            if (strcmp(argv[i], "-v") == 0 || strcmp(argv[i], "--verbose") == 0) {
                verbose = true;
            } else if (strcmp(argv[i], "--profile") == 0) {
                profile = true;
            } else if (argv[i][0] != '-' && !unit_path) {
                unit_path = argv[i];
            } else {
                fprintf(stderr, "Error: Unknown option: %s\n", argv[i]);
                print_usage(argv[0]);
                return 2;
            }
        }
        if (!unit_path) {
            fprintf(stderr, "Error: exec requires <unit>\n");
            print_usage(argv[0]);
            return 2;
        }
        return cmd_exec(unit_path, verbose, profile);

    } else if (strcmp(command, "convert") == 0) {
        const char *in_path = NULL;
        const char *type_text = NULL;
        int i = 2;
        while (i < argc) {
            if ((strcmp(argv[i], "-o") == 0 || strcmp(argv[i], "--output") == 0) && i + 1 < argc) {
                output_file = argv[i + 1];
                i += 2;
            } else if (strcmp(argv[i], "--type") == 0 && i + 1 < argc) {
                type_text = argv[i + 1];
                i += 2;
            } else if (strcmp(argv[i], "-v") == 0 || strcmp(argv[i], "--verbose") == 0) {
                verbose = true;
                i++;
            } else if (argv[i][0] != '-' && !in_path) {
                in_path = argv[i];
                i++;
            } else {
                fprintf(stderr, "Error: Unknown option: %s\n", argv[i]);
                print_usage(argv[0]);
                return 1;
            }
        }
        if (!in_path) {
            fprintf(stderr, "Error: convert requires <in_file>\n");
            print_usage(argv[0]);
            return 1;
        }
        return cmd_convert(in_path, output_file, type_text, verbose);

    } else if (strcmp(command, "ir") == 0) {
        return cmd_ir(argc, argv);

    } else if (strcmp(command, "version") == 0) {
        /* Parse version arguments */
        for (int i = 2; i < argc; i++) {
            if ((strcmp(argv[i], "-p") == 0 || strcmp(argv[i], "--package") == 0) && i + 1 < argc) {
                if (num_packages >= MAX_PACKAGES) {
                    fprintf(stderr, "Error: Too many packages (max %d)\n", MAX_PACKAGES);
                    return 1;
                }
                packages[num_packages++] = argv[i + 1];
                i++;
            } else {
                fprintf(stderr, "Error: Unknown option: %s\n", argv[i]);
                print_usage(argv[0]);
                return 1;
            }
        }

        return cmd_version(packages, num_packages);

    } else if (strcmp(command, "-h") == 0 || strcmp(command, "--help") == 0) {
        print_usage(argv[0]);
        return 0;
    } else {
        fprintf(stderr, "Error: Unknown command: %s\n", command);
        print_usage(argv[0]);
        return 1;
    }
}

int main(int argc, char **argv)
{
    east_init_crash_handling();
#ifdef _WIN32
    /* What a program prints is its own bytes, as on every other system and
     * from east-node: a text stream would end each line with "\r\n". */
    (void)_setmode(_fileno(stdout), _O_BINARY);
    (void)_setmode(_fileno(stderr), _O_BINARY);
#endif
    /* A parent that gave the runner a stdin lifeline takes it down with it:
     * the flag is taken off the command line here, before any work starts,
     * so every command accepts it wherever the parent splices it. */
    int kept = 0;
    bool lifeline = false;
    for (int i = 0; i < argc; i++) {
        if (i > 0 && strcmp(argv[i], "--exit-with-parent") == 0) {
            lifeline = true;
            continue;
        }
        argv[kept++] = argv[i];
    }
    argv[kept] = NULL;
    if (lifeline) east_exit_with_parent();
    cli_args args = {kept, argv};
    return east_run_on_large_stack(cli_main, &args);
}
