#ifndef EAST_STD_TZFILE_H
#define EAST_STD_TZFILE_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

/*
 * IANA TZif (zoneinfo) reader: the UTC offset of a zone at an instant, read
 * from the compiled tz database itself on every platform. No C library is
 * asked: each reads a zone through the process's TZ variable, which any other
 * thread may be reading, and Windows' knows no IANA name.
 *
 * The database is the one under $TZDIR, or /usr/share/zoneinfo; on Windows,
 * the one built into the library (tzdata.blob).
 */

/* Whether `name` (`len` bytes) can name a zone in the tz tree: not empty, no
 * NUL inside, not an absolute path, not starting with ':', no "..", and none
 * of the files the tree holds beside its zones (posix/, right/, posixrules,
 * localtime, Factory). No IANA name is any of these. */
bool east_tzfile_name_ok(const char *name, size_t len);

/* Resolve the UTC offset, in minutes east of UTC, for `zone_name` (e.g.
 * "America/New_York", in letters of any case, or an older name such as
 * "US/Eastern", whether or not the database keeps it) at `epoch_sec` (Unix seconds).
 * On success returns 0 and writes the offset to *out_minutes. Otherwise
 * leaves *out_minutes untouched and returns EAST_TZFILE_NO_DATABASE when the
 * base directory is not there at all, EAST_TZFILE_NO_MEMORY, or -1 when the
 * database has no zone of that name, or its file is not TZif. */
#define EAST_TZFILE_NO_DATABASE (-2)
#define EAST_TZFILE_NO_MEMORY (-3)
int east_tzfile_offset_minutes(const char *zone_name, int64_t epoch_sec, int64_t *out_minutes);

#endif /* EAST_STD_TZFILE_H */
