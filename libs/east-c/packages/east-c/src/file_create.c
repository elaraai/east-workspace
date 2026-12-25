/*
 * The files east-c writes, and those a host places for it to read — see
 * east_fopen_write and east_fopen_read in include/east/compat.h.
 */

#include <east/compat.h>

#include <errno.h>
#include <fcntl.h>
#include <stdbool.h>
#include <stdio.h>

#ifndef _WIN32
#include <sys/stat.h>
#include <unistd.h>
#endif

/* Whether `mode` is one east_fopen_write takes — "w" or "a", then at most a
 * "b" — and in *append whether it appends. */
static bool write_mode(const char *mode, bool *append)
{
    if (!mode || (mode[0] != 'w' && mode[0] != 'a')) return false;
    if (mode[1] != '\0' && (mode[1] != 'b' || mode[2] != '\0')) return false;
    *append = mode[0] == 'a';
    return true;
}

FILE *east_fopen_write(const char *path, const char *mode)
{
    bool append = false;
    if (!write_mode(mode, &append)) {
        errno = EINVAL;
        return NULL;
    }
#ifdef _WIN32
    return fopen(path, mode);
#else
    /* 0644: read and write for the owner, read for group and others. */
    int fd = open(path, O_WRONLY | O_CREAT | (append ? O_APPEND : O_TRUNC),
                  S_IRUSR | S_IWUSR | S_IRGRP | S_IROTH);
    if (fd < 0) return NULL;
    FILE *f = fdopen(fd, mode);
    if (!f) {
        int saved = errno;
        close(fd);
        errno = saved;
    }
    return f;
#endif
}

#ifdef _WIN32

/* The errno fopen gives for what CreateFile says of a file it cannot open. */
static int errno_of(DWORD error)
{
    switch (error) {
    case ERROR_FILE_NOT_FOUND:
    case ERROR_PATH_NOT_FOUND:
        return ENOENT;
    case ERROR_ACCESS_DENIED:
    case ERROR_SHARING_VIOLATION:
    case ERROR_LOCK_VIOLATION:
        return EACCES;
    case ERROR_TOO_MANY_OPEN_FILES:
        return EMFILE;
    case ERROR_NOT_ENOUGH_MEMORY:
        return ENOMEM;
    default:
        return EINVAL;
    }
}

FILE *east_fopen_read(const char *path)
{
    HANDLE file =
        CreateFileA(path, GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
                    NULL, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, NULL);
    if (file == INVALID_HANDLE_VALUE) {
        errno = errno_of(GetLastError());
        return NULL;
    }
    /* The descriptor owns the handle, and the stream the descriptor. */
    int fd = _open_osfhandle((intptr_t)file, _O_RDONLY | _O_BINARY);
    if (fd < 0) {
        CloseHandle(file);
        return NULL;
    }
    FILE *f = _fdopen(fd, "rb");
    if (!f) {
        int saved = errno;
        _close(fd);
        errno = saved;
    }
    return f;
}

#else /* !_WIN32 */

FILE *east_fopen_read(const char *path)
{
    return fopen(path, "rb");
}

#endif /* _WIN32 */
