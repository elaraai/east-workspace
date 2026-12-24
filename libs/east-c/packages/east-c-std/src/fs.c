/*
 * Filesystem platform functions for East.
 *
 * Provides filesystem operations for East programs running in C.
 * Uses POSIX APIs for directory and file operations.
 */

#include "east_std/east_std.h"
#include "std_internal.h"
#include <east/arena.h>
#include <east/checked.h>
#include <east/values.h>
#include <east/types.h>
#include <east/eval_result.h>
#include <east/compat.h>
#include <east/builtins.h>
#include <east/serialization.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/types.h>
#ifndef _WIN32
#include <unistd.h>
#include <dirent.h>
#include <fcntl.h>
#include <sys/mman.h>
#endif
#include <errno.h>

/*
 * OS failures must be LOUD (#64): a missing/unreadable file previously
 * returned an empty value and a failed write was a silent no-op, so the
 * real failure surfaced far downstream (or as data loss). Every failure
 * path now returns an eval error carrying the action, path and errno
 * detail — message shape matches the east-node-std runtime
 * ("Failed to read file <path>: <detail>") so runners agree.
 */
static EvalResult fs_error(const char *action, const char *path, const char *detail)
{
    return east_std_errorf("Failed to %s %s: %s", action, path, detail);
}

/* The failure of `action` on a path that holds a NUL, which no file's name
 * does: the message says the whole of it. */
static EvalResult fs_nul_path(const char *action, const EastValue *path)
{
    char *shown = east_error_message(path->data.string.data, path->data.string.len);
    EvalResult r = fs_error(action, shown ? shown : "", "the path holds a NUL");
    free(shown);
    return r;
}

/* The whole file at `path`, read until it ends: the size the system gives is
 * where the buffer starts, no more, for a file under /proc or a device gives
 * none. The bytes, *len of them, are freed with east_free; NULL with the
 * reason in *detail. */
static char *fs_read_whole(const char *path, size_t *len, const char **detail)
{
    FILE *f = fopen(path, "rb");
    if (!f) {
        *detail = strerror(errno);
        return NULL;
    }
    struct stat st;
    size_t guess = 4096;
    if (stat(path, &st) == 0 && st.st_size > 0 && (uint64_t)st.st_size < SIZE_MAX)
        guess = (size_t)st.st_size + 1; /* and one more, to find the end there */
    void *buf = NULL;
    size_t cap = 0;
    size_t at = 0;
    bool grown = east_grow(&buf, &cap, guess, 1);
    while (grown) {
        at += fread((char *)buf + at, 1, cap - at, f);
        if (at < cap) break; /* its end, or a failure */
        size_t more;
        grown = east_size_add(cap, 1, &more) && east_grow(&buf, &cap, more, 1);
    }
    bool failed = grown && ferror(f);
    if (failed) *detail = strerror(errno);
    if (!grown) *detail = "out of memory";
    fclose(f);
    if (failed || !grown) {
        east_free(buf);
        return NULL;
    }
    *len = at;
    return buf;
}

static EvalResult fs_read_file(EastValue **args, size_t num_args, EastType **input_types,
                               size_t num_input_types, EastType *output_type)
{
    (void)num_args;
    const char *path = east_std_c_text(args[0]);
    if (!path) return fs_nul_path("read file", args[0]);
    size_t len = 0;
    const char *detail = NULL;
    char *bytes = fs_read_whole(path, &len, &detail);
    if (!bytes) return fs_error("read file", path, detail);
    /* Decoded as readFileSync(path, 'utf-8') decodes: bytes that are not
     * UTF-8 read as U+FFFD. */
    EastValue *result = east_std_text(bytes, len, false);
    east_free(bytes);
    return east_std_ok(result);
}

static EvalResult fs_write_file(EastValue **args, size_t num_args, EastType **input_types,
                                size_t num_input_types, EastType *output_type)
{
    (void)num_args;
    const char *path = east_std_c_text(args[0]);
    if (!path) return fs_nul_path("write file", args[0]);
    const char *content = args[1]->data.string.data;
    size_t len = args[1]->data.string.len;

    /* Binary mode: East strings are byte-exact, so no \n -> \r\n translation
     * (Windows text mode would corrupt the round-trip against the "rb" read).
     * A new file is created with mode 0644 before the umask, where Node's
     * writeFileSync and appendFileSync create one with 0666 — on purpose, so
     * no file a program writes is writable by others (east_fopen_write); the
     * append and the byte write below create theirs the same way. */
    FILE *f = east_fopen_write(path, "wb");
    if (!f) {
        return fs_error("write file", path, strerror(errno));
    }
    size_t written = fwrite(content, 1, len, f);
    if (fclose(f) != 0 || written != len) {
        return fs_error("write file", path, written != len ? "short write" : strerror(errno));
    }
    return eval_ok(east_null());
}

static EvalResult fs_append_file(EastValue **args, size_t num_args, EastType **input_types,
                                 size_t num_input_types, EastType *output_type)
{
    (void)num_args;
    const char *path = east_std_c_text(args[0]);
    if (!path) return fs_nul_path("append to file", args[0]);
    const char *content = args[1]->data.string.data;
    size_t len = args[1]->data.string.len;

    FILE *f = east_fopen_write(path, "ab");
    if (!f) {
        return fs_error("append to file", path, strerror(errno));
    }
    size_t written = fwrite(content, 1, len, f);
    if (fclose(f) != 0 || written != len) {
        return fs_error("append to file", path, written != len ? "short write" : strerror(errno));
    }
    return eval_ok(east_null());
}

static EvalResult fs_delete_file(EastValue **args, size_t num_args, EastType **input_types,
                                 size_t num_input_types, EastType *output_type)
{
    (void)num_args;
    const char *path = east_std_c_text(args[0]);
    if (!path) return fs_nul_path("delete file", args[0]);
    if (unlink(path) != 0) return fs_error("delete file", path, strerror(errno));
    return eval_ok(east_null());
}

static EvalResult fs_exists(EastValue **args, size_t num_args, EastType **input_types,
                            size_t num_input_types, EastType *output_type)
{
    (void)num_args;
    const char *path = east_std_c_text(args[0]);
    struct stat st;
    return east_std_ok(east_boolean(path && stat(path, &st) == 0));
}

static EvalResult fs_is_file(EastValue **args, size_t num_args, EastType **input_types,
                             size_t num_input_types, EastType *output_type)
{
    (void)num_args;
    const char *path = east_std_c_text(args[0]);
    struct stat st;
    if (!path || stat(path, &st) != 0) {
        return east_std_ok(east_boolean(false));
    }
    return east_std_ok(east_boolean(S_ISREG(st.st_mode)));
}

static EvalResult fs_is_directory(EastValue **args, size_t num_args, EastType **input_types,
                                  size_t num_input_types, EastType *output_type)
{
    (void)num_args;
    const char *path = east_std_c_text(args[0]);
    struct stat st;
    if (!path || stat(path, &st) != 0) {
        return east_std_ok(east_boolean(false));
    }
    return east_std_ok(east_boolean(S_ISDIR(st.st_mode)));
}

static EvalResult fs_create_directory(EastValue **args, size_t num_args, EastType **input_types,
                                      size_t num_input_types, EastType *output_type)
{
    (void)num_args;
    const char *path = east_std_c_text(args[0]);
    if (!path) return fs_nul_path("create directory", args[0]);

    /* Create directory with parents, as mkdirSync(path, {recursive: true}):
     * a directory already there is no failure, anything else that stops the
     * last one being made is. */
    size_t len = strlen(path);
    if (len == 0) return fs_error("create directory", path, strerror(ENOENT));
    char *tmp = strdup(path);
    if (!tmp) return fs_error("create directory", path, "out of memory");

    /* Remove trailing slash */
    if (len > 1 && tmp[len - 1] == '/') {
        tmp[len - 1] = '\0';
    }

    /* The parents: one that is there already, or cannot be made, is left to
     * the last mkdir, which then fails with the reason. */
    for (char *p = tmp + 1; *p; p++) {
        if (*p == '/') {
            *p = '\0';
            east_mkdir(tmp);
            *p = '/';
        }
    }
    int made = east_mkdir(tmp);
    int mkdir_errno = errno;
    struct stat st;
    bool is_dir = made != 0 && mkdir_errno == EEXIST && stat(tmp, &st) == 0 && S_ISDIR(st.st_mode);
    free(tmp);
    if (made != 0 && !is_dir) return fs_error("create directory", path, strerror(mkdir_errno));
    return eval_ok(east_null());
}

#ifndef _WIN32
/* Two entry names in the order libuv's scandir gives them: by their bytes. */
static int name_order(const void *a, const void *b)
{
    return strcmp(*(char *const *)a, *(char *const *)b);
}
#endif

static EvalResult fs_read_directory(EastValue **args, size_t num_args, EastType **input_types,
                                    size_t num_input_types, EastType *output_type)
{
    (void)num_args;
    const char *path = east_std_c_text(args[0]);
    if (!path) return fs_nul_path("read directory", args[0]);

    DIR *dir = opendir(path);
    if (!dir) {
        return fs_error("read directory", path, strerror(errno));
    }

    /* The names, without . and .., in the order Node's readdirSync gives
     * them: on POSIX libuv's scandir sorts them by their bytes (strcmp), and
     * on Windows it lists them in the file system's order, as readdir does. */
    char **names = NULL;
    size_t count = 0, cap = 0;
    bool failed = false;
    struct dirent *entry;
    while (!failed && (entry = readdir(dir)) != NULL) {
        if (strcmp(entry->d_name, ".") == 0 || strcmp(entry->d_name, "..") == 0) continue;
        void *grown = names;
        char *copy = strdup(entry->d_name);
        failed = !copy || !east_grow(&grown, &cap, count + 1, sizeof(char *));
        if (failed) {
            free(copy);
        } else {
            names = grown;
            names[count++] = copy;
        }
    }
    closedir(dir);
#ifndef _WIN32
    if (!failed && count > 1) qsort(names, count, sizeof(char *), name_order);
#endif

    /* Each name as Node decodes it, held by the array alone once pushed. */
    EastValue *arr = failed ? NULL : east_array_new(&east_string_type);
    for (size_t i = 0; i < count; i++) {
        EastValue *name = arr ? east_std_text(names[i], strlen(names[i]), false) : NULL;
        if (name) {
            east_array_push(arr, name);
            east_value_release(name);
        } else if (arr) {
            east_value_release(arr);
            arr = NULL;
        }
        free(names[i]);
    }
    east_free(names);
    if (!arr) return fs_error("read directory", path, "out of memory");
    return eval_ok(arr);
}

static EvalResult fs_read_file_bytes(EastValue **args, size_t num_args, EastType **input_types,
                                     size_t num_input_types, EastType *output_type)
{
    (void)num_args;
    const char *path = east_std_c_text(args[0]);
    if (!path) return fs_nul_path("read file bytes", args[0]);
    size_t len = 0;
    const char *detail = NULL;
    char *bytes = fs_read_whole(path, &len, &detail);
    if (!bytes) return fs_error("read file bytes", path, detail);
    EastValue *result = east_blob((const uint8_t *)bytes, len);
    east_free(bytes);
    return east_std_ok(result);
}

static EvalResult fs_write_file_bytes(EastValue **args, size_t num_args, EastType **input_types,
                                      size_t num_input_types, EastType *output_type)
{
    (void)num_args;
    const char *path = east_std_c_text(args[0]);
    if (!path) return fs_nul_path("write file bytes", args[0]);
    const uint8_t *data = args[1]->data.blob.data;
    size_t len = args[1]->data.blob.len;

    FILE *f = east_fopen_write(path, "wb");
    if (!f) {
        return fs_error("write file bytes", path, strerror(errno));
    }
    size_t written = fwrite(data, 1, len, f);
    if (fclose(f) != 0 || written != len) {
        return fs_error("write file bytes", path, written != len ? "short write" : strerror(errno));
    }
    return eval_ok(east_null());
}

/*
 * FileSystem.openBeast (fs_open_beast<T>): the file-backed twin of the
 * blob.openBeast builtin. The file is mapped read-only and handed to the
 * host-released lazy open, so the paged value reads its segments straight
 * from the page cache and the mapping lives exactly as long as the value
 * does — the release hook below unmaps it when the value dies. A file that
 * cannot page (no index, or a Ref- or function-bearing element shape)
 * decodes whole, frozen, and its mapping is dropped at once. Windows has no
 * mmap here: the file is read into a heap buffer the same hook frees. The
 * file must stay as it is while the value is alive: a mapping of a file
 * truncated underneath it faults on the next read.
 */
static void fs_release_mapping(void *ctx, uint8_t *data, size_t len)
{
    (void)ctx;
#ifndef _WIN32
    munmap(data, len);
#else
    (void)len;
    free(data);
#endif
}

/* Maps (POSIX) or reads (Windows) the whole file. NULL on failure, with the
 * detail text in *detail. */
static uint8_t *fs_map_file(const char *path, size_t *len_out, const char **detail)
{
#ifndef _WIN32
    int fd = open(path, O_RDONLY);
    if (fd < 0) {
        *detail = strerror(errno);
        return NULL;
    }
    struct stat st;
    if (fstat(fd, &st) != 0) {
        *detail = strerror(errno);
        close(fd);
        return NULL;
    }
    if (S_ISDIR(st.st_mode)) {
        *detail = strerror(EISDIR);
        close(fd);
        return NULL;
    }
    if (st.st_size <= 0) {
        *detail = "Data too short for Beast2 format: 0 bytes";
        close(fd);
        return NULL;
    }
    size_t len = (size_t)st.st_size;
    void *map = mmap(NULL, len, PROT_READ, MAP_PRIVATE, fd, 0);
    int map_errno = errno;
    close(fd);
    if (map == MAP_FAILED) {
        *detail = strerror(map_errno);
        return NULL;
    }
    *len_out = len;
    return (uint8_t *)map;
#else
    FILE *f = fopen(path, "rb");
    if (!f) {
        *detail = strerror(errno);
        return NULL;
    }
    /* 64-bit positions: `ftell` is 32-bit on Windows, and these files are
     * the ones too big to read whole. */
    _fseeki64(f, 0, SEEK_END);
    long long size = _ftelli64(f);
    _fseeki64(f, 0, SEEK_SET);
    if (size <= 0) {
        fclose(f);
        *detail = size < 0 ? strerror(errno) : "Data too short for Beast2 format: 0 bytes";
        return NULL;
    }
    uint8_t *buf = malloc((size_t)size);
    if (!buf) {
        fclose(f);
        *detail = "out of memory";
        return NULL;
    }
    size_t read_bytes = fread(buf, 1, (size_t)size, f);
    fclose(f);
    if (read_bytes != (size_t)size) {
        free(buf);
        *detail = "short read";
        return NULL;
    }
    *len_out = read_bytes;
    return buf;
#endif
}

static EvalResult fs_open_beast(EastValue **args, size_t num_args, EastType **input_types,
                                size_t num_input_types, EastType *output_type)
{
    (void)input_types;
    (void)num_input_types;
    if (!east_std_strings(args, num_args, 1))
        return eval_error("fs_open_beast: takes one argument, a path (a String)");
    const char *path = east_std_c_text(args[0]);
    if (!path) return fs_nul_path("open beast file", args[0]);
    /* The evaluator passes the call's resolved output type: T itself. */
    EastType *type = output_type;
    if (!type) return fs_error("open beast file", path, "the collection type is unknown");

    size_t len = 0;
    const char *detail = NULL;
    uint8_t *data = fs_map_file(path, &len, &detail);
    if (!data) return fs_error("open beast file", path, detail ? detail : "cannot map file");

    /* Not a beast2 container at all: the diagnostics the other runtimes
     * give, under the same prefix. */
    char magic_msg[128];
    const char *magic_problem = east_beast2_magic_problem(data, len, magic_msg, sizeof magic_msg);
    if (magic_problem) {
        fs_release_mapping(NULL, data, len);
        return fs_error("open beast file", path, magic_problem);
    }

    /* The header must carry exactly the requested type — both container
     * versions name it; a type the header cannot be read for is left to the
     * decode, which reports its own failure. */
    EastType *wire = east_beast2_extract_type(data, len);
    if (wire) {
        if (!east_type_equal(wire, type)) {
            char *wire_s = east_print_type(wire);
            char *want_s = east_print_type(type);
            EvalResult r = east_std_errorf(
                "Failed to open beast file %s: beast2: cannot open a blob of type %s as %s", path,
                wire_s ? wire_s : "?", want_s ? want_s : "?");
            free(wire_s);
            free(want_s);
            east_type_release(wire);
            fs_release_mapping(NULL, data, len);
            return r;
        }
        east_type_release(wire);
    } else {
        free(east_builtin_get_error());
    }

    EastValue *paged =
        east_beast2_open_paged_external(data, len, type, true, fs_release_mapping, NULL);
    if (paged) return eval_ok(paged);
    /* Not pageable: the callback never fired, the mapping is still ours.
     * Keep the pager's reason in case the decode fails without one. */
    char *open_err = east_builtin_get_error();

    EastValue *whole = east_beast2_decode_full_frozen(data, len, type);
    fs_release_mapping(NULL, data, len);
    if (!whole) {
        char *err = east_builtin_get_error();
        const char *detail = err ? err : (open_err ? open_err : "beast2 decode failed");
        EvalResult r = fs_error("open beast file", path, detail);
        free(err);
        free(open_err);
        return r;
    }
    free(open_err);
    return eval_ok(whole);
}

/* The generic's one type argument is the output type itself, and the
 * evaluator hands every call its resolved output type, so there is nothing
 * to specialise per instantiation: one implementation serves every T. (A
 * per-T closure would need a thread-local stash of `type_params`, which is
 * unsafe here because arguments are evaluated after the registry lookup.) */
static PlatformFn fs_open_beast_factory(EastType **type_params, size_t num_type_params)
{
    (void)type_params;
    (void)num_type_params;
    return fs_open_beast;
}

void east_std_register_fs(PlatformRegistry *reg)
{
    EastType *path[] = {&east_string_type};
    EastType *path_text[] = {&east_string_type, &east_string_type};
    EastType *path_bytes[] = {&east_string_type, &east_blob_type};
    EastType *null = &east_null_type, *boolean = &east_boolean_type;
    east_std_add(reg, "fs_read_file", fs_read_file, false, path, 1, &east_string_type);
    east_std_add(reg, "fs_write_file", fs_write_file, false, path_text, 2, null);
    east_std_add(reg, "fs_append_file", fs_append_file, false, path_text, 2, null);
    east_std_add(reg, "fs_delete_file", fs_delete_file, false, path, 1, null);
    east_std_add(reg, "fs_exists", fs_exists, false, path, 1, boolean);
    east_std_add(reg, "fs_is_file", fs_is_file, false, path, 1, boolean);
    east_std_add(reg, "fs_is_directory", fs_is_directory, false, path, 1, boolean);
    east_std_add(reg, "fs_create_directory", fs_create_directory, false, path, 1, null);
    east_std_add(reg, "fs_read_directory", fs_read_directory, false, path, 1,
                 east_array_type(&east_string_type));
    east_std_add(reg, "fs_read_file_bytes", fs_read_file_bytes, false, path, 1, &east_blob_type);
    east_std_add(reg, "fs_write_file_bytes", fs_write_file_bytes, false, path_bytes, 2, null);
    /* Generic over T, its output: the registry holds no signature for a
     * generic, so the compile check cannot see its calls, and it checks its
     * own arguments (east_std_strings). */
    platform_registry_add_generic(reg, "fs_open_beast", fs_open_beast_factory, false);
}
