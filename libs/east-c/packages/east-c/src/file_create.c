/*
 * The files east-c writes — see east_fopen_write in include/east/compat.h.
 */

#include <east/compat.h>

#include <errno.h>
#include <stdbool.h>
#include <stdio.h>

#ifndef _WIN32
#include <fcntl.h>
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
