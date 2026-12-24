/*
 * Files east-c creates go through east_fopen_write (include/east/compat.h),
 * which opens them as fopen opens a file for writing: "w" truncates, "a"
 * appends, either creates the file when it is not there, "b" is taken, and
 * any other mode is refused with EINVAL, creating nothing. A path in a
 * directory that is not there is refused with ENOENT. On POSIX the file is
 * created with mode 0644 whatever the umask lets through — under umask(0)
 * exactly 0644, never writable by group or others — a file already there
 * keeps its own mode, and no refusal leaves a descriptor open.
 *
 * Files a host places while east-c runs are read through east_fopen_read, which
 * opens one as fopen does, and on Windows also while another process holds it
 * open to be deleted or renamed, where fopen is refused.
 */
#include <east/compat.h>

#include <errno.h>
#include <stdbool.h>
#include <stdio.h>
#include <string.h>
#include <sys/stat.h>
#ifndef _WIN32
#include <fcntl.h>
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

/* ctest runs in the build tree; a relative path keeps this portable. */
#define SCRATCH "fopen_write_gate.txt"
#define MISSING "fopen_write_gate_no_such_dir/file.txt"

/* Writes `text` to `path` opened with `mode`; false when it cannot. */
static bool write_text(const char *path, const char *mode, const char *text)
{
    FILE *f = east_fopen_write(path, mode);
    if (!f) return false;
    bool ok = fputs(text, f) != EOF;
    return fclose(f) == 0 && ok;
}

/* Whether the file at `path` holds exactly `text`. */
static bool holds(const char *path, const char *text)
{
    char buf[64];
    FILE *f = fopen(path, "rb");
    if (!f) return false;
    size_t n = fread(buf, 1, sizeof buf - 1, f);
    fclose(f);
    buf[n] = '\0';
    return strcmp(buf, text) == 0;
}

static bool exists(const char *path)
{
    struct stat st;
    return stat(path, &st) == 0;
}

static void test_truncate_and_append(void)
{
    remove(SCRATCH);
    CHECK(write_text(SCRATCH, "wb", "first"), "\"wb\" does not create a file");
    CHECK(write_text(SCRATCH, "ab", " second"), "\"ab\" does not open a file");
    CHECK(holds(SCRATCH, "first second"), "\"ab\" does not append");
    CHECK(write_text(SCRATCH, "w", "x"), "\"w\" does not open a file");
    CHECK(holds(SCRATCH, "x"), "\"w\" does not truncate");
    CHECK(write_text(SCRATCH, "a", "y"), "\"a\" does not open a file");
    CHECK(holds(SCRATCH, "xy"), "\"a\" does not append");
    remove(SCRATCH);
    CHECK(write_text(SCRATCH, "a", "z") && holds(SCRATCH, "z"), "\"a\" does not create a file");
    remove(SCRATCH);
}

#ifndef _WIN32
/* The lowest descriptor free now — the one the next open takes, so a
 * descriptor left open by a call in between moves it. */
static int lowest_free_descriptor(void)
{
    int fd = open("/dev/null", O_RDONLY);
    if (fd >= 0) close(fd);
    return fd;
}
#endif

static void test_refusals(void)
{
#ifndef _WIN32
    int free_before = lowest_free_descriptor();
#endif
    static const char *const modes[] = {"r", "rb", "r+", "w+", "a+", "wx", "wbb", "bw", "x", ""};
    remove(SCRATCH);
    for (size_t i = 0; i < sizeof modes / sizeof modes[0]; i++) {
        errno = 0;
        FILE *f = east_fopen_write(SCRATCH, modes[i]);
        CHECK(f == NULL && errno == EINVAL, "mode \"%s\" is not refused with EINVAL (errno %d)",
              modes[i], errno);
        if (f) fclose(f);
        CHECK(!exists(SCRATCH), "mode \"%s\" creates the file", modes[i]);
        remove(SCRATCH);
    }
    errno = 0;
    FILE *f = east_fopen_write(SCRATCH, NULL);
    CHECK(f == NULL && errno == EINVAL, "no mode is not refused with EINVAL (errno %d)", errno);
    if (f) fclose(f);

    static const char *const writes[] = {"w", "wb", "a", "ab"};
    for (size_t i = 0; i < sizeof writes / sizeof writes[0]; i++) {
        errno = 0;
        f = east_fopen_write(MISSING, writes[i]);
        CHECK(f == NULL && errno == ENOENT,
              "\"%s\" in a missing directory is not refused with ENOENT (errno %d)", writes[i],
              errno);
        if (f) fclose(f);
    }
#ifndef _WIN32
    int free_after = lowest_free_descriptor();
    CHECK(free_before >= 0 && free_after == free_before,
          "a refusal left a descriptor open (the lowest free was %d, is %d)", free_before,
          free_after);
#endif
}

#ifndef _WIN32
/* The permission bits of the file at `path`, or -1. */
static int mode_of(const char *path)
{
    struct stat st;
    return stat(path, &st) == 0 ? (int)(st.st_mode & 07777) : -1;
}

static void test_mode_under_any_umask(void)
{
    mode_t old = umask(0);
    static const char *const writes[] = {"w", "wb", "a", "ab"};
    for (size_t i = 0; i < sizeof writes / sizeof writes[0]; i++) {
        remove(SCRATCH);
        CHECK(write_text(SCRATCH, writes[i], "x"), "\"%s\" does not create a file", writes[i]);
        int mode = mode_of(SCRATCH);
        CHECK(mode == 0644, "\"%s\" creates a file of mode %o under umask 0, not 644", writes[i],
              (unsigned)mode);
    }
    /* A file already there keeps its own mode, as fopen leaves it. */
    CHECK(chmod(SCRATCH, 0600) == 0, "chmod failed");
    CHECK(write_text(SCRATCH, "w", "y") && mode_of(SCRATCH) == 0600,
          "\"w\" changes the mode of a file already there to %o", (unsigned)mode_of(SCRATCH));
    CHECK(write_text(SCRATCH, "a", "z") && mode_of(SCRATCH) == 0600,
          "\"a\" changes the mode of a file already there to %o", (unsigned)mode_of(SCRATCH));
    remove(SCRATCH);

    /* The umask still takes what it takes. */
    umask(077);
    CHECK(write_text(SCRATCH, "wb", "x") && mode_of(SCRATCH) == 0600,
          "a file created under umask 077 has mode %o, not 600", (unsigned)mode_of(SCRATCH));
    remove(SCRATCH);
    umask(old);
}
#endif

/* Whether the file at `path` opens to read, and holds exactly `text`. */
static bool reads(const char *path, const char *text)
{
    char buf[64];
    FILE *f = east_fopen_read(path);
    if (!f) return false;
    size_t n = fread(buf, 1, sizeof buf - 1, f);
    fclose(f);
    buf[n] = '\0';
    return strcmp(buf, text) == 0;
}

static void test_read(void)
{
    /* Its bytes as they are: no line ending is changed, and no byte ends it. */
    const char *text = "one\r\ntwo\x1a\n";
    CHECK(write_text(SCRATCH, "wb", text), "cannot write the file to read");
    CHECK(reads(SCRATCH, text), "a file is not read as it is");

    errno = 0;
    FILE *f = east_fopen_read(MISSING);
    CHECK(f == NULL && errno == ENOENT, "a missing file is not refused with ENOENT (errno %d)",
          errno);
    if (f) fclose(f);

#ifdef _WIN32
    /* As the rename that placed it holds it. */
    HANDLE holder =
        CreateFileA(SCRATCH, DELETE, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, NULL,
                    OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, NULL);
    CHECK(holder != INVALID_HANDLE_VALUE, "cannot hold the file as a rename does");
    f = fopen(SCRATCH, "rb");
    CHECK(f == NULL, "fopen shares a file with a rename: east_fopen_read has no reason to be");
    if (f) fclose(f);
    CHECK(reads(SCRATCH, text), "a file a rename still holds is not read (errno %d)", errno);
    CloseHandle(holder);
#endif
    remove(SCRATCH);
}

int main(void)
{
    test_truncate_and_append();
    test_refusals();
    test_read();
#ifndef _WIN32
    test_mode_under_any_umask();
#endif
    if (failures > 0) {
        fprintf(stderr, "%d failure(s)\n", failures);
        return 1;
    }
    printf("fopen_write gate: all checks passed\n");
    return 0;
}
