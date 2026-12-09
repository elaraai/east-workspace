/*
 * Reading CSV files that do not fit in memory, one typed row at a time.
 *
 * Files are mapped read-only (POSIX mmap / Win32 CreateFileMappingA), except
 * 0-byte files which skip mapping and pass (NULL, 0) so hasHeader=false yields
 * 0 rows while hasHeader=true reports "CSV error: empty input (no header row)".
 */

#include "east_std/east_std.h"
#include <east/eval_result.h>
#include <east/hashmap.h>
#include <east/platform.h>
#include <east/serialization.h>
#include <east/types.h>
#include <east/values.h>
#include <errno.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#else
#include <fcntl.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <unistd.h>
#endif

typedef struct {
    char *data;
    size_t len;
    bool mapped;
#ifdef _WIN32
    HANDLE mapping;
#endif
} CsvBytes;

typedef struct {
    EastCsvReader *reader;
    CsvBytes bytes;
} CsvHandle;

static Hashmap *csv_handles = NULL;
static unsigned long csv_next_handle = 1;

static EvalResult csv_error(const char *fn, const char *detail)
{
    size_t need = strlen(fn) + 2 + strlen(detail) + 1;
    char *msg = malloc(need);
    if (!msg) return eval_error(fn);
    snprintf(msg, need, "%s: %s", fn, detail);
    EvalResult r = eval_error(msg);
    free(msg);
    return r;
}

static void csv_bytes_release(CsvBytes *b)
{
    if (!b->data) {
        b->len = 0;
        b->mapped = false;
        return;
    }
    if (b->mapped) {
#ifdef _WIN32
        UnmapViewOfFile(b->data);
        CloseHandle(b->mapping);
#else
        munmap(b->data, b->len);
#endif
    } else {
        free(b->data);
    }
    b->data = NULL;
    b->len = 0;
    b->mapped = false;
}

static void csv_handle_free(void *v)
{
    CsvHandle *h = (CsvHandle *)v;
    if (!h) return;
    /* The reader borrows the bytes, so free the reader first. */
    east_csv_reader_free(h->reader);
    csv_bytes_release(&h->bytes);
    free(h);
}

#ifdef _WIN32
static const char *csv_win_error(DWORD code)
{
    static char text[256];
    DWORD n = FormatMessageA(FORMAT_MESSAGE_FROM_SYSTEM | FORMAT_MESSAGE_IGNORE_INSERTS, NULL, code,
                             MAKELANGID(LANG_NEUTRAL, SUBLANG_DEFAULT), text, sizeof text, NULL);
    if (n == 0) {
        snprintf(text, sizeof text, "error %lu", (unsigned long)code);
        return text;
    }
    while (n > 0 && (text[n - 1] == '\n' || text[n - 1] == '\r' || text[n - 1] == ' '))
        text[--n] = '\0';
    return text;
}
#endif

/* Maps a CSV file read-only. Rejects directories; handles 0-byte files without
 * calling mmap/CreateFileMappingA by returning data=NULL, len=0, mapped=false. */
static bool csv_map_file(const char *path, CsvBytes *out, const char **detail)
{
    out->data = NULL;
    out->len = 0;
    out->mapped = false;
#ifdef _WIN32
    out->mapping = NULL;
    DWORD attrs = GetFileAttributesA(path);
    if (attrs != INVALID_FILE_ATTRIBUTES && (attrs & FILE_ATTRIBUTE_DIRECTORY)) {
        *detail = strerror(EISDIR);
        return false;
    }
    HANDLE file = CreateFileA(path, GENERIC_READ, FILE_SHARE_READ, NULL, OPEN_EXISTING,
                              FILE_ATTRIBUTE_NORMAL, NULL);
    if (file == INVALID_HANDLE_VALUE) {
        *detail = csv_win_error(GetLastError());
        return false;
    }
    LARGE_INTEGER size;
    if (!GetFileSizeEx(file, &size)) {
        *detail = csv_win_error(GetLastError());
        CloseHandle(file);
        return false;
    }
    if (size.QuadPart < 0) {
        CloseHandle(file);
        *detail = "invalid file size";
        return false;
    }
    if (size.QuadPart == 0) {
        CloseHandle(file);
        return true;
    }
    if ((unsigned long long)size.QuadPart > (unsigned long long)SIZE_MAX) {
        CloseHandle(file);
        *detail = "the file is too large to map";
        return false;
    }
    HANDLE mapping = CreateFileMappingA(file, NULL, PAGE_READONLY, 0, 0, NULL);
    DWORD map_error = GetLastError();
    CloseHandle(file);
    if (!mapping) {
        *detail = csv_win_error(map_error);
        return false;
    }
    void *view = MapViewOfFile(mapping, FILE_MAP_READ, 0, 0, 0);
    if (!view) {
        *detail = csv_win_error(GetLastError());
        CloseHandle(mapping);
        return false;
    }
    out->data = (char *)view;
    out->len = (size_t)size.QuadPart;
    out->mapped = true;
    out->mapping = mapping;
    return true;
#else
    int fd = open(path, O_RDONLY);
    if (fd < 0) {
        *detail = strerror(errno);
        return false;
    }
    struct stat st;
    if (fstat(fd, &st) != 0) {
        *detail = strerror(errno);
        close(fd);
        return false;
    }
    if (S_ISDIR(st.st_mode)) {
        *detail = strerror(EISDIR);
        close(fd);
        return false;
    }
    if (st.st_size < 0) {
        *detail = strerror(EINVAL);
        close(fd);
        return false;
    }
    if (S_ISREG(st.st_mode) && st.st_size == 0) {
        close(fd);
        return true;
    }
    if (!S_ISREG(st.st_mode) && st.st_size == 0) {
        *detail = strerror(EINVAL);
        close(fd);
        return false;
    }
    size_t len = (size_t)st.st_size;
    void *map = mmap(NULL, len, PROT_READ, MAP_PRIVATE, fd, 0);
    int map_errno = errno;
    close(fd);
    if (map == MAP_FAILED) {
        *detail = strerror(map_errno);
        return false;
    }
    out->data = (char *)map;
    out->len = len;
    out->mapped = true;
    return true;
#endif
}

static bool csv_str_has_nul(const EastValue *v)
{
    return v && v->kind == EAST_VAL_STRING && v->data.string.len > 0 &&
           memchr(v->data.string.data, '\0', v->data.string.len) != NULL;
}

static EvalResult csv_hold(const char *fn, EastCsvReader *reader, CsvBytes *bytes)
{
    if (!csv_handles) {
        csv_handles = hashmap_new();
        if (!csv_handles) {
            east_csv_reader_free(reader);
            csv_bytes_release(bytes);
            return csv_error(fn, "out of memory");
        }
    }
    CsvHandle *h = calloc(1, sizeof(CsvHandle));
    if (!h) {
        east_csv_reader_free(reader);
        csv_bytes_release(bytes);
        return csv_error(fn, "out of memory");
    }
    char key[32];
    snprintf(key, sizeof key, "%lu", csv_next_handle++);
    EastValue *key_val = east_string(key);
    if (!key_val) {
        free(h);
        east_csv_reader_free(reader);
        csv_bytes_release(bytes);
        return csv_error(fn, "out of memory");
    }
    h->reader = reader;
    h->bytes = *bytes;

    hashmap_set(csv_handles, key, h);
    return eval_ok(key_val);
}

static CsvHandle *csv_get(const EastValue *handle_val)
{
    if (!csv_handles || !handle_val || csv_str_has_nul(handle_val)) return NULL;
    return (CsvHandle *)hashmap_get(csv_handles, handle_val->data.string.data);
}

static EvalResult csv_open_impl(EastValue **args, size_t num_args, EastType **input_types,
                                size_t num_input_types, EastType *output_type)
{
    (void)input_types;
    (void)num_input_types;
    (void)output_type;

    size_t ntp = 0;
    EastType **tp = east_platform_current_type_params(&ntp);
    if (!tp || ntp < 1 || !tp[0]) return csv_error("csv_open", "the row type is unknown");
    EastType *row_type = tp[0];

    if (csv_str_has_nul(args[0])) return csv_error("csv_open", "path contains NUL byte");
    const char *path = args[0]->data.string.data;
    EastValue *config = (num_args > 1) ? args[1] : NULL;

    CsvBytes bytes;
    const char *detail = NULL;
    if (!csv_map_file(path, &bytes, &detail)) {
        return csv_error("csv_open", detail ? detail : "cannot open the file");
    }

    char *err = NULL;
    EastCsvReader *reader = east_csv_reader_open(bytes.data, bytes.len, row_type, config, &err);
    if (!reader) {
        EvalResult r = csv_error("csv_open", err ? err : "cannot read the file");
        free(err);
        csv_bytes_release(&bytes);
        return r;
    }
    free(err);
    return csv_hold("csv_open", reader, &bytes);
}

static EvalResult csv_open_text_impl(EastValue **args, size_t num_args, EastType **input_types,
                                     size_t num_input_types, EastType *output_type)
{
    (void)input_types;
    (void)num_input_types;
    (void)output_type;

    size_t ntp = 0;
    EastType **tp = east_platform_current_type_params(&ntp);
    if (!tp || ntp < 1 || !tp[0]) return csv_error("csv_open_text", "the row type is unknown");
    EastType *row_type = tp[0];

    const char *text = args[0]->data.string.data;
    size_t len = args[0]->data.string.len;
    EastValue *config = (num_args > 1) ? args[1] : NULL;

    CsvBytes bytes = {.data = NULL, .len = len, .mapped = false};
    if (len > 0) {
        bytes.data = malloc(len);
        if (!bytes.data) return csv_error("csv_open_text", "out of memory");
        memcpy(bytes.data, text, len);
    }

    char *err = NULL;
    EastCsvReader *reader = east_csv_reader_open(bytes.data, bytes.len, row_type, config, &err);
    if (!reader) {
        EvalResult r = csv_error("csv_open_text", err ? err : "cannot read the CSV text");
        free(err);
        csv_bytes_release(&bytes);
        return r;
    }
    free(err);
    return csv_hold("csv_open_text", reader, &bytes);
}

static EvalResult csv_more_impl(EastValue **args, size_t num_args, EastType **input_types,
                                size_t num_input_types, EastType *output_type)
{
    (void)num_args;
    (void)input_types;
    (void)num_input_types;
    (void)output_type;
    CsvHandle *h = csv_get(args[0]);
    if (!h) return csv_error("csv_more", "no open CSV reader for this handle");
    return eval_ok(east_boolean(east_csv_reader_more(h->reader)));
}

static EvalResult csv_next_impl(EastValue **args, size_t num_args, EastType **input_types,
                                size_t num_input_types, EastType *output_type)
{
    (void)num_args;
    (void)input_types;
    (void)num_input_types;
    CsvHandle *h = csv_get(args[0]);
    if (!h) return csv_error("csv_next", "no open CSV reader for this handle");
    if (!output_type) return csv_error("csv_next", "the row type is unknown");

    /* Validate row type BEFORE consuming any pending row or pending error. */
    EastType *opened_type = east_csv_reader_row_type(h->reader);
    if (!east_type_equal(opened_type, output_type)) {
        char *want = east_print_type(opened_type);
        char *got = east_print_type(output_type);
        size_t need = strlen("expected row type , got ") + (want ? strlen(want) : 1) +
                      (got ? strlen(got) : 1) + 1;
        char *detail = malloc(need);
        EvalResult r;
        if (detail) {
            snprintf(detail, need, "expected row type %s, got %s", want ? want : "?",
                     got ? got : "?");
            r = csv_error("csv_next", detail);
            free(detail);
        } else {
            r = csv_error("csv_next", "row type mismatch");
        }
        free(want);
        free(got);
        return r;
    }

    char *err = NULL;
    EastValue *row = east_csv_reader_next(h->reader, &err);
    if (!row) {
        EvalResult r = csv_error("csv_next", err ? err : "failed to read row");
        free(err);
        return r;
    }
    free(err);
    return eval_ok(row);
}

static EvalResult csv_close_impl(EastValue **args, size_t num_args, EastType **input_types,
                                 size_t num_input_types, EastType *output_type)
{
    (void)num_args;
    (void)input_types;
    (void)num_input_types;
    (void)output_type;
    CsvHandle *h = csv_get(args[0]);
    if (!h) return csv_error("csv_close", "no open CSV reader for this handle");
    hashmap_delete(csv_handles, args[0]->data.string.data, csv_handle_free);
    return eval_ok(east_null());
}

static PlatformFn csv_open_factory(EastType **type_params, size_t num_type_params)
{
    (void)type_params;
    (void)num_type_params;
    return csv_open_impl;
}

static PlatformFn csv_open_text_factory(EastType **type_params, size_t num_type_params)
{
    (void)type_params;
    (void)num_type_params;
    return csv_open_text_impl;
}

static PlatformFn csv_next_factory(EastType **type_params, size_t num_type_params)
{
    (void)type_params;
    (void)num_type_params;
    return csv_next_impl;
}

void east_std_register_csv(PlatformRegistry *reg)
{
    platform_registry_add_generic(reg, "csv_open", csv_open_factory, false);
    platform_registry_add_generic(reg, "csv_open_text", csv_open_text_factory, false);
    platform_registry_add(reg, "csv_more", csv_more_impl, false);
    platform_registry_add_generic(reg, "csv_next", csv_next_factory, false);
    platform_registry_add(reg, "csv_close", csv_close_impl, false);
}
