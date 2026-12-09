/*
 * Time platform functions for East.
 *
 * Provides time-related operations for East programs running in C.
 */

#include "east_std/east_std.h"
#include "std_internal.h"
#include <east/values.h>
#include <east/eval_result.h>
#include <east/compat.h>
#include <errno.h>
#include <time.h>
#ifndef _WIN32
#include <unistd.h>
#endif
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <stdio.h>

#include "tzfile.h"

static EvalResult time_now(EastValue **args, size_t num_args, EastType **input_types,
                           size_t num_input_types, EastType *output_type)
{
    (void)args;
    (void)num_args;

    return east_std_ok(east_integer(east_realtime_millis()));
}

/* Sleeps `millis` milliseconds, however many: nothing is multiplied past
 * what it fits, and the sleep is made in pieces each call can take. */
static void sleep_millis(int64_t millis)
{
#ifdef _WIN32
    while (millis > 0) {
        DWORD piece = millis > 0x7FFFFFFF ? 0x7FFFFFFF : (DWORD)millis;
        Sleep(piece);
        millis -= piece;
    }
#else
    struct timespec left = {(time_t)(millis / 1000), (long)(millis % 1000) * 1000000L};
    while (nanosleep(&left, &left) != 0 && errno == EINTR) {}
#endif
}

static EvalResult time_sleep(EastValue **args, size_t num_args, EastType **input_types,
                             size_t num_input_types, EastType *output_type)
{
    (void)num_args;
    int64_t millis = args[0]->data.integer;

    if (millis > 0) sleep_millis(millis);
    return eval_ok(east_null());
}

/* The refusal the Node platform gives for a name Intl does not know. */
static EvalResult invalid_zone(const char *zone)
{
    return east_std_errorf(
        "Invalid IANA timezone: \"%s\". Use a valid IANA timezone name such as "
        "\"Australia/Sydney\", \"America/New_York\", or \"Europe/London\". See "
        "https://en.wikipedia.org/wiki/List_of_tz_database_time_zones for the full list.",
        zone);
}

static EvalResult time_get_timezone_offset(EastValue **args, size_t num_args,
                                           EastType **input_types, size_t num_input_types,
                                           EastType *output_type)
{
    (void)num_args;
    int64_t epoch_ms = args[0]->data.datetime;
    const char *zone_name = args[1]->data.string.data;
    time_t epoch_sec = (time_t)(epoch_ms / 1000);

    /* A name no IANA zone has — a path, one the C library reads as a path of
     * its own (":..."), or one that climbs out of the tz tree — never reaches
     * the lookup. */
    if (!east_tzfile_name_ok(zone_name, args[1]->data.string.len)) return invalid_zone(zone_name);

    /* A name the tz database has no zone for is refused as Intl refuses it,
     * where the C library would answer UTC for it. The database is the
     * vendored one on Windows, and $TZDIR or /usr/share/zoneinfo — the one the
     * C library reads — elsewhere. */
    int64_t offset_minutes = 0;
    int found = east_tzfile_offset_minutes(zone_name, (int64_t)epoch_sec, &offset_minutes);
    if (found == EAST_TZFILE_NO_DATABASE) {
        const char *base = getenv("TZDIR");
        return east_std_errorf("Failed to get timezone offset for \"%s\": no time zone database "
                               "at %s",
                               zone_name, base && *base ? base : "/usr/share/zoneinfo");
    }
    if (found != 0) return invalid_zone(zone_name);

#ifdef _WIN32
    /* Windows' CRT can't resolve IANA zone names: the vendored database's
     * answer is the answer. */
    return east_std_ok(east_integer(offset_minutes));
#else
    /* POSIX: resolve via TZ + the system tz database and read tm_gmtoff,
     * saving/restoring TZ so the process environment is left untouched. */
    const char *old_tz = getenv("TZ");
    char *saved_tz = NULL;
    if (old_tz) {
        saved_tz = strdup(old_tz);
        if (!saved_tz) return eval_error("out of memory");
    }
    if (setenv("TZ", zone_name, 1) != 0) {
        EvalResult r = east_std_errorf("Failed to get timezone offset for \"%s\": %s", zone_name,
                                       strerror(errno));
        free(saved_tz);
        return r;
    }
    tzset();

    struct tm local_tm;
    memset(&local_tm, 0, sizeof local_tm);
    bool converted = localtime_r(&epoch_sec, &local_tm) != NULL;
    int converted_errno = errno;

    bool restored = saved_tz ? setenv("TZ", saved_tz, 1) == 0 : unsetenv("TZ") == 0;
    int restore_errno = errno;
    free(saved_tz);
    tzset();

    if (!converted)
        return east_std_errorf("Failed to get timezone offset for \"%s\": %s", zone_name,
                               strerror(converted_errno));
    if (!restored)
        return east_std_errorf("Failed to get timezone offset for \"%s\": %s", zone_name,
                               strerror(restore_errno));
    return east_std_ok(east_integer((int64_t)local_tm.tm_gmtoff / 60));
#endif
}

void east_std_register_time(PlatformRegistry *reg)
{
    EastType *integer[] = {&east_integer_type};
    EastType *instant_zone[] = {&east_datetime_type, &east_string_type};
    east_std_add(reg, "time_now", time_now, false, NULL, 0, &east_integer_type);
    east_std_add(reg, "time_sleep", time_sleep, true, integer, 1, &east_null_type);
    east_std_add(reg, "time_get_timezone_offset", time_get_timezone_offset, false, instant_zone, 2,
                 &east_integer_type);
}
