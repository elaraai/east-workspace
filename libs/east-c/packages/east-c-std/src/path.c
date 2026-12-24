/*
 * Path manipulation platform functions for East: what Node's `path.posix`
 * gives, on every platform, as the Node platform (east-node-std's path.ts)
 * does. A path is read by its length, so a NUL in one is a character like any
 * other. `path_resolve` alone is the host's: it starts from the working
 * directory.
 */

#include "east_std/east_std.h"
#include "std_internal.h"
#include <east/arena.h>
#include <east/checked.h>
#include <east/values.h>
#include <east/eval_result.h>
#include <east/types.h>
#include <errno.h>
#include <limits.h>
#include <stdlib.h>
#include <string.h>
#ifndef _WIN32
#include <unistd.h>
#endif

/* Writes `path` normalized at `out`, which holds len + 2 bytes, and returns
 * the length written: empty and `.` segments left out, and each `..` taking
 * the segment before it with it. One with none to take is dropped from an
 * absolute path and kept in a relative one. A slash at the end stays, and a
 * path of nothing is `.`. `out` may not be `path`. */
static size_t normalize(const char *path, size_t len, char *out)
{
    if (len == 0) {
        out[0] = '.';
        return 1;
    }
    bool absolute = path[0] == '/';
    size_t root = absolute ? 1 : 0;
    size_t at = 0; /* what is written, the root's slash first */
    if (absolute) out[at++] = '/';
    size_t kept = root; /* below here are only `..` segments nothing can take */
    for (size_t i = 0; i < len;) {
        size_t start = i;
        while (i < len && path[i] != '/')
            i++;
        size_t n = i - start;
        i++; /* past the slash */
        if (n == 0 || (n == 1 && path[start] == '.')) continue;
        bool up = n == 2 && path[start] == '.' && path[start + 1] == '.';
        if (up && at > kept) {
            while (at > kept && out[at - 1] != '/')
                at--;
            if (at > kept) at--; /* and the slash before it */
            continue;
        }
        if (up && absolute) continue;
        if (at > root) out[at++] = '/';
        memcpy(out + at, path + start, n);
        at += n;
        if (up) kept = at;
    }
    if (at == 0) out[at++] = '.';
    if (path[len - 1] == '/' && out[at - 1] != '/') out[at++] = '/';
    return at;
}

static EvalResult path_join(EastValue **args, size_t num_args, EastType **input_types,
                            size_t num_input_types, EastType *output_type)
{
    (void)num_args;
    /* The segments that hold anything, a slash between them, normalized. */
    EastValue *segments = args[0];
    size_t count = east_array_len(segments);
    size_t total = 0;
    bool fits = true;
    for (size_t i = 0; fits && i < count; i++) {
        fits = east_size_add(total, east_array_get(segments, i)->data.string.len, &total) &&
               east_size_add(total, 1, &total);
    }
    size_t bytes;
    if (!fits || !east_size_add(total, 2, &bytes))
        return eval_error("Failed to join path segments: Invalid string length");
    char *joined = east_alloc(bytes);
    char *out = east_alloc(bytes);
    EastValue *result = NULL;
    if (joined && out) {
        size_t at = 0;
        for (size_t i = 0; i < count; i++) {
            const EastValue *segment = east_array_get(segments, i);
            size_t n = segment->data.string.len;
            if (n == 0) continue;
            if (at > 0) joined[at++] = '/';
            memcpy(joined + at, segment->data.string.data, n);
            at += n;
        }
        result = east_string_len(out, normalize(joined, at, out));
    }
    east_free(joined);
    east_free(out);
    return east_std_ok(result);
}

#ifndef _WIN32
/* The working directory, malloc'd however long it is; NULL with errno set. */
static char *working_directory(void)
{
    for (size_t size = 256; size <= (size_t)INT_MAX; size *= 2) {
        char *cwd = malloc(size);
        if (!cwd) {
            errno = ENOMEM;
            return NULL;
        }
        if (getcwd(cwd, size)) return cwd;
        int why = errno;
        free(cwd);
        errno = why;
        if (why != ERANGE) return NULL;
    }
    errno = ENAMETOOLONG;
    return NULL;
}
#endif

/* The path from the root: itself when it is absolute, else what it names from
 * the working directory; normalized, with no slash at its end. */
static EvalResult path_resolve(EastValue **args, size_t num_args, EastType **input_types,
                               size_t num_input_types, EastType *output_type)
{
    (void)num_args;
    const char *path = args[0]->data.string.data;
    size_t len = args[0]->data.string.len;
#ifndef _WIN32
    bool absolute = len > 0 && path[0] == '/';
    char *cwd = absolute ? NULL : working_directory();
    if (!absolute && !cwd) return east_std_errorf("Failed to resolve path: %s", strerror(errno));
    size_t cwd_len = cwd ? strlen(cwd) : 0;
    size_t bytes;
    char *whole = NULL;
    char *out = NULL;
    if (east_size_add(cwd_len, len, &bytes) && east_size_add(bytes, 3, &bytes)) {
        whole = east_alloc(bytes);
        out = east_alloc(bytes);
    }
    EastValue *result = NULL;
    if (whole && out) {
        size_t at = 0;
        if (cwd) {
            memcpy(whole, cwd, cwd_len);
            at = cwd_len;
            whole[at++] = '/';
        }
        memcpy(whole + at, path, len);
        size_t n = normalize(whole, at + len, out);
        if (n > 1 && out[n - 1] == '/') n--;
        result = east_std_text(out, n, false); /* the directory's name may be no UTF-8 */
    }
    free(cwd);
    east_free(whole);
    east_free(out);
    return east_std_ok(result);
#else
    /* The host's own resolution, which knows its drives; it keeps a slash at
     * the end, which Node's drops everywhere but at a root (`C:\`). */
    if (strlen(path) != len) return eval_error("Failed to resolve path: it holds a NUL");
    char *full = _fullpath(NULL, len > 0 ? path : ".", 0);
    if (!full) return east_std_errorf("Failed to resolve path: %s", strerror(errno));
    size_t n = strlen(full);
    if (n > 3 && (full[n - 1] == '\\' || full[n - 1] == '/')) n--;
    EastValue *result = east_std_text(full, n, false);
    free(full);
    return east_std_ok(result);
#endif
}

/* Where a path's last segment is: [*start, *end), the slashes after it left
 * out. False when it has none. */
static bool last_segment(const char *path, size_t len, size_t *start, size_t *end)
{
    size_t e = len;
    while (e > 0 && path[e - 1] == '/')
        e--;
    size_t s = e;
    while (s > 0 && path[s - 1] != '/')
        s--;
    *start = s;
    *end = e;
    return e > 0;
}

static EvalResult path_dirname(EastValue **args, size_t num_args, EastType **input_types,
                               size_t num_input_types, EastType *output_type)
{
    (void)num_args;
    const char *path = args[0]->data.string.data;
    size_t len = args[0]->data.string.len;
    size_t start, end;
    bool rooted = len > 0 && path[0] == '/';
    if (!last_segment(path, len, &start, &end) || start == 0)
        return east_std_ok(east_string(rooted ? "/" : "."));
    /* What comes before the slash the segment follows: only the root's when
     * there is nothing else, and `//` of a path that starts with two. */
    size_t slash = start - 1;
    if (slash == 0) return east_std_ok(east_string("/"));
    if (rooted && slash == 1) return east_std_ok(east_string("//"));
    return east_std_ok(east_string_len(path, slash));
}

static EvalResult path_basename(EastValue **args, size_t num_args, EastType **input_types,
                                size_t num_input_types, EastType *output_type)
{
    (void)num_args;
    const char *path = args[0]->data.string.data;
    size_t start, end;
    if (!last_segment(path, args[0]->data.string.len, &start, &end))
        return east_std_ok(east_string(""));
    return east_std_ok(east_string_len(path + start, end - start));
}

static EvalResult path_extname(EastValue **args, size_t num_args, EastType **input_types,
                               size_t num_input_types, EastType *output_type)
{
    (void)num_args;
    const char *path = args[0]->data.string.data;
    size_t start, end;
    if (!last_segment(path, args[0]->data.string.len, &start, &end))
        return east_std_ok(east_string(""));
    size_t dot = end;
    while (dot > start && path[dot - 1] != '.')
        dot--;
    /* None, or the name's first character (a hidden file), or `..` whole. */
    bool none =
        dot <= start + 1 || (end - start == 2 && path[start] == '.' && path[start + 1] == '.');
    if (none) return east_std_ok(east_string(""));
    return east_std_ok(east_string_len(path + dot - 1, end - dot + 1));
}

void east_std_register_path(PlatformRegistry *reg)
{
    EastType *segments[] = {east_array_type(&east_string_type)};
    EastType *str[] = {&east_string_type};
    east_std_add(reg, "path_join", path_join, false, segments, 1, &east_string_type);
    east_std_add(reg, "path_resolve", path_resolve, false, str, 1, &east_string_type);
    east_std_add(reg, "path_dirname", path_dirname, false, str, 1, &east_string_type);
    east_std_add(reg, "path_basename", path_basename, false, str, 1, &east_string_type);
    east_std_add(reg, "path_extname", path_extname, false, str, 1, &east_string_type);
}
