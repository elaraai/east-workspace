#ifndef EAST_STD_TZFILE_H
#define EAST_STD_TZFILE_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

/*
 * Minimal IANA TZif (zoneinfo) reader — used on platforms whose C runtime can't
 * resolve IANA timezone names (Windows). Looks up the UTC offset for a zone at a
 * given instant by reading the compiled tz database directly.
 *
 * The base directory is $TZDIR, falling back to /usr/share/zoneinfo. The data is
 * vendored onto the build/runner (CI ships it as an artifact; see test-east-c.yml).
 */

/* Whether `name` (`len` bytes) can name a zone in the tz tree: not empty, no
 * NUL inside, not an absolute path, not starting with ':' (which a C library
 * reads as a path of its own), and no "..". No IANA name is any of these. */
bool east_tzfile_name_ok(const char *name, size_t len);

/* Resolve the UTC offset, in minutes east of UTC, for `zone_name` (e.g.
 * "America/New_York") at `epoch_sec` (Unix seconds). On success returns 0 and
 * writes the offset to *out_minutes. Otherwise leaves *out_minutes untouched
 * and returns EAST_TZFILE_NO_DATABASE when the base directory is not there at
 * all, or -1 when the database has no zone of that name, or its file is not
 * TZif. */
#define EAST_TZFILE_NO_DATABASE (-2)
int east_tzfile_offset_minutes(const char *zone_name, int64_t epoch_sec, int64_t *out_minutes);

#endif /* EAST_STD_TZFILE_H */
